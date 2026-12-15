import { createDecipheriv, createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyGrant } from "../../admin/auth/grants";
import { migrateMusicDatabase } from "../../db/migrate";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
const cluster = new pg.Pool({ connectionString: target.href, max: 1 });
const database = "ops_f4_operator_" + randomUUID().replaceAll("-", "");
let pool: pg.Pool;
let created = false;

const keys = {
  environment: "test" as const, encryptionVersion: 3, pinVersion: 2,
  encryption: { "3": "ab".repeat(32) }, pins: { "2": "cd".repeat(32) },
};
const identity = { issuer: "https://accounts.google.com", subject: "synthetic-sub", email: "Case@workspace.invalid" };

function approved() {
  return {
    reference: randomUUID(), environment: "test" as const,
    issuedAt: new Date(Date.now() - 30000), expiresAt: new Date(Date.now() + 240000),
  };
}

function bootstrap() {
  return { ...approved(), operation: "bootstrap" as const, identity, keys };
}

async function current() {
  const { rows } = await pool.query(`
    SELECT id,version,revoked_at IS NOT NULL AS revoked
    FROM ops.admin_grants WHERE environment='test' ORDER BY provisioned_at DESC LIMIT 1`);
  return rows[0] as { id: string; version: string; revoked: boolean };
}

async function liveFounder() {
  await applyGrant(pool, bootstrap());
  const predecessor = await current();
  await pool.query(`INSERT INTO ops.admin_sessions
    (grant_id,grant_version,token_digest,last_activity_at,verified_at,idle_expires_at,expires_at)
    VALUES ($1,1,sha256('token'),now(),now(),now()+interval '10 minutes',now()+interval '1 hour')`, [predecessor.id]);
  await pool.query(`INSERT INTO ops.auth_attempts
    (grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,expires_at)
    VALUES ($1,1,'sign_in',sha256('state'),sha256('nonce'),sha256('binding'),'encrypted',now()+interval '5 minutes')`,
    [predecessor.id]);
  // A second callback has consumed the verifier and is still waiting on Google.
  await pool.query(`INSERT INTO ops.auth_attempts
    (grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,expires_at)
    VALUES ($1,1,'sign_in',sha256('pending'),sha256('nonce'),sha256('binding'),'encrypted',now()+interval '5 minutes')`,
    [predecessor.id]);
  await pool.query(`UPDATE ops.auth_attempts SET consumed_at=statement_timestamp(), verifier_ciphertext=NULL
    WHERE grant_id=$1 AND state_digest=sha256('pending')`, [predecessor.id]);
  return predecessor;
}

async function access(id: string) {
  const { rows } = await pool.query(`SELECT revoked_at IS NULL AS active,
    EXISTS (SELECT FROM ops.admin_sessions WHERE grant_id=$1 AND revoked_at IS NULL) AS session,
    EXISTS (SELECT FROM ops.auth_attempts WHERE grant_id=$1) AS attempt
    FROM ops.admin_grants WHERE id=$1`, [id]);
  return rows[0];
}

describe.sequential("F4 deployment owner grant changes", () => {
  beforeAll(async () => {
    await cluster.query("CREATE DATABASE " + database + " TEMPLATE template0");
    created = true;
    const uri = new URL(target);
    uri.pathname = "/" + database;
    pool = new pg.Pool({ connectionString: uri.href, max: 3 });
    await migrateMusicDatabase(pool);
  }, 120000);

  beforeEach(async () => {
    await pool.query(`DELETE FROM ops.auth_attempts; DELETE FROM ops.admin_sessions;
      DELETE FROM ops.audit_events; DELETE FROM ops.admin_grants; DELETE FROM ops.job_runs`);
  });

  afterAll(async () => {
    await pool?.end();
    if (created) await cluster.query("DROP DATABASE " + database);
    await cluster.end();
  });

  it("bootstraps without a grant, attempt, creator or session, with encrypted email and keyed pins", async () => {
    const command = bootstrap();
    await applyGrant(pool, command);
    const { rows: [grant] } = await pool.query("SELECT * FROM ops.admin_grants");
    expect(grant).toMatchObject({
      environment: "test", provision_ref: command.reference, google_issuer: identity.issuer, pin_key_version: 2,
      google_subject_digest: createHmac("sha256", Buffer.alloc(32, 0xcd)).update("ops/v1:test:google_subject:synthetic-sub").digest(),
      verified_email_digest: createHmac("sha256", Buffer.alloc(32, 0xcd)).update("ops/v1:test:verified_email:Case@workspace.invalid").digest(),
    });
    const bytes: Buffer = grant.verified_email_ciphertext;
    const decipher = createDecipheriv("aes-256-gcm", Buffer.alloc(32, 0xab), bytes.subarray(4, 16));
    decipher.setAuthTag(bytes.subarray(16, 32));
    decipher.setAAD(Buffer.from("ops/v1:test:admin_grants.verified_email_ciphertext:" + grant.id + ":3"));
    expect(Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]).toString()).toBe(identity.email);
    expect(await access(grant.id)).toEqual({ active: true, session: false, attempt: false });
    expect((await pool.query("SELECT FROM public.auth_user")).rowCount).toBe(0);
    const audit = await pool.query("SELECT * FROM ops.audit_events");
    expect(audit.rows).toMatchObject([{ actor: "operator", environment: "test", target_ref: grant.id, request_id: command.reference }]);
    expect(JSON.stringify(audit.rows)).not.toContain(identity.subject);
    expect(JSON.stringify(audit.rows)).not.toContain(identity.email);
    await expect(applyGrant(pool, bootstrap())).rejects.toThrow();
  });

  it.each(["grant", "audit", "job"])("rejects a bootstrap over a different %s environment", async kind => {
    if (kind === "grant") {
      await pool.query(`INSERT INTO ops.admin_grants
        (environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,
         pin_key_version,verified_at,provision_ref,revoked_at)
        VALUES ('production','synthetic',sha256('sub'),sha256('email'),'sealed',1,now(),gen_random_uuid(),now())`);
    } else if (kind === "audit") {
      await pool.query(`INSERT INTO ops.audit_events (environment,actor,request_id,event_type,outcome_code)
        VALUES ('production','system',gen_random_uuid(),'fixture','allowed')`);
    } else {
      await pool.query(`INSERT INTO ops.job_runs (environment,job_key,state,started_at) VALUES ('production','fixture','running',clock_timestamp())`);
    }
    await expect(applyGrant(pool, bootstrap())).rejects.toThrow();
    expect((await pool.query("SELECT FROM ops.admin_grants WHERE environment='test'")).rowCount).toBe(0);
  });

  it("serializes simultaneous first grants across deployment labels", async () => {
    const other = { ...bootstrap(), environment: "production" as const, keys: { ...keys, environment: "production" as const } };
    const results = await Promise.allSettled([applyGrant(pool, bootstrap()), applyGrant(pool, other)]);
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await pool.query("SELECT FROM ops.admin_grants")).rowCount).toBe(1);
    expect((await pool.query("SELECT FROM ops.audit_events")).rowCount).toBe(1);
  });

  it("blocks replacement under mixed scopes but preserves emergency revocation of the reviewed grant", async () => {
    const predecessor = await liveFounder();
    await pool.query(`INSERT INTO ops.job_runs (environment,job_key,state,started_at) VALUES ('production','fixture','running',clock_timestamp())`);
    await expect(applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor })).rejects.toThrow();
    expect(await access(predecessor.id)).toEqual({ active: true, session: true, attempt: true });
    await applyGrant(pool, { ...approved(), operation: "revoke", predecessor });
    expect(await access(predecessor.id)).toEqual({ active: false, session: false, attempt: false });
  });

  it("requires historical address and pin keys through replacements and supports rotation", async () => {
    const predecessor = await liveFounder();
    const replacement = { ...bootstrap(), operation: "replace" as const, predecessor };
    const rotated = {
      ...keys, pinVersion: 3, encryptionVersion: 4,
      pins: { ...keys.pins, "3": "ea".repeat(32) }, encryption: { ...keys.encryption, "4": "fc".repeat(32) },
    };
    for (const substituted of [
      { ...keys, pins: { "2": "dd".repeat(32) } },
      { ...keys, encryption: { "3": "ee".repeat(32) } },
    ]) {
      await expect(applyGrant(pool, { ...replacement, keys: substituted })).rejects.toThrow();
      expect(await access(predecessor.id)).toEqual({ active: true, session: true, attempt: true });
    }
    await applyGrant(pool, { ...replacement, keys: rotated });
    const active = await current();
    expect(active.id).not.toBe(predecessor.id);
    for (const missingHistory of [
      { ...rotated, pins: { "3": rotated.pins["3"] } },
      { ...rotated, encryption: { "4": rotated.encryption["4"] } },
    ]) {
      await expect(applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor: active,
        keys: missingHistory })).rejects.toThrow();
    }
    expect(await current()).toEqual(active);
    await applyGrant(pool, { ...approved(), operation: "revoke", predecessor: active });
    expect((await current()).revoked).toBe(true);
  });

  it("serializes concurrent replacements and prevents a stale review from replacing the winner", async () => {
    const predecessor = await liveFounder();
    const replace = () => ({ ...bootstrap(), operation: "replace" as const, predecessor,
      identity: { ...identity, subject: randomUUID() } });
    const results = await Promise.allSettled([applyGrant(pool, replace()), applyGrant(pool, replace())]);
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await access(predecessor.id)).toEqual({ active: false, session: false, attempt: false });
    const winner = await current();
    expect(winner.id).not.toBe(predecessor.id);
    await expect(applyGrant(pool, replace())).rejects.toThrow();
    expect(await current()).toEqual(winner);
    expect((await pool.query("SELECT FROM ops.admin_grants")).rowCount).toBe(2);
  });

  it("requires new approval after emergency revocation and checks the reviewed predecessor version", async () => {
    const predecessor = await liveFounder();
    const revoke = { ...approved(), operation: "revoke" as const, predecessor };
    await expect(applyGrant(pool, { ...revoke, predecessor: { ...predecessor, version: "2" } })).rejects.toThrow();
    await applyGrant(pool, revoke);
    expect(await access(predecessor.id)).toEqual({ active: false, session: false, attempt: false });
    await expect(applyGrant(pool, bootstrap())).rejects.toThrow();
    await expect(applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor })).rejects.toThrow();
    const reviewed = await current();
    expect(reviewed).toEqual({ ...predecessor, revoked: true, version: "2" });
    await expect(applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor: reviewed,
      reference: revoke.reference })).rejects.toThrow();
    await applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor: reviewed });
    expect((await current()).revoked).toBe(false);
  });

  it("retires any residual sessions or callbacks on the reviewed revoked predecessor", async () => {
    const old = await liveFounder();
    await pool.query("UPDATE ops.admin_grants SET revoked_at=clock_timestamp(),version=version+1 WHERE id=$1", [old.id]);
    await applyGrant(pool, { ...bootstrap(), operation: "replace", predecessor: await current() });
    expect(await access(old.id)).toEqual({ active: false, session: false, attempt: false });
  });

  it("rolls back invalidation on audit failure, reused reference or elapsed approval", async () => {
    const predecessor = await liveFounder();
    const replacement = { ...bootstrap(), operation: "replace" as const, predecessor };
    const prior = (await pool.query("SELECT provision_ref FROM ops.admin_grants")).rows[0];
    await expect(applyGrant(pool, { ...replacement, reference: prior.provision_ref })).rejects.toThrow();
    await expect(applyGrant(pool, { ...replacement, expiresAt: new Date(Date.now() - 5000) })).rejects.toThrow();
    await pool.query("ALTER TABLE ops.audit_events ADD CONSTRAINT test_broken_audit CHECK (false) NOT VALID");
    try {
      await expect(applyGrant(pool, replacement)).rejects.toThrow();
    } finally {
      await pool.query("ALTER TABLE ops.audit_events DROP CONSTRAINT test_broken_audit");
    }
    expect(await access(predecessor.id)).toEqual({ active: true, session: true, attempt: true });
    expect((await pool.query("SELECT FROM ops.admin_grants")).rowCount).toBe(1);
  });
});
