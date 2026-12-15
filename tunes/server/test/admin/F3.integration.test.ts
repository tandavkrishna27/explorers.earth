import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeAudit } from "../../admin/audit";
import { createAdminContext } from "../../admin/context";
import { createAdminPool, withAdminTx } from "../../admin/db";
import { provisionAdminRoles, verifyAdminRoles } from "../../db/adminRoles";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin, verifyMusicRuntimeLogin } from "../../db/music-runtime-role";
import { seedAdminScenario } from "./fixtures";

const database = `f3_${process.pid}`;
const runtime = `f3_creator_${process.pid}`;
const roles = ["ops_reader", "ops_command", "ops_retention", "ops_support"] as const;
const projection = "SELECT * FROM ops.admin_session_projection($1,$2,$3,$4,$5,$6,$7)";
const append = "SELECT ops.append_admin_audit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
const denied = { code: "42501" };
let cluster: pg.Pool, owner: pg.Pool, creator: pg.Pool, db: pg.PoolClient;
let reader: pg.Pool, command: pg.Pool, retention: pg.Pool, support: pg.Pool;
let fixture: Awaited<ReturnType<typeof seedAdminScenario>>;
const createdLogins: string[] = [];

function connection(login?: string, password?: string) {
  const target = new URL(process.env.DATABASE_URL_TEST!);
  target.pathname = "/" + database;
  if (login && password) { target.username = login; target.password = password; }
  return target.href;
}

function parameters() {
  const f = fixture.founder;
  return [f.grantId, f.grantVersion, f.sessionId, f.sessionGeneration, f.tokenDigest, f.environment, randomUUID()];
}

function context() {
  return createAdminContext(reader, {
    ...fixture.founder, requestId: randomUUID(), now: new Date(), signal: new AbortController().signal,
  });
}

async function rolledBack(work: () => Promise<void>) {
  await db.query("BEGIN");
  try { await work(); } finally { await db.query("ROLLBACK"); }
}

describe.sequential("F3 isolated login capabilities on the attested PostgreSQL 15 cluster", () => {
  beforeAll(async () => {
    cluster = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 1 });
    await cluster.query(`CREATE DATABASE ${database}`);
    owner = new pg.Pool({ connectionString: connection(), max: 3 });
    const password = randomBytes(32).toString("base64url");
    for (let pass = 0; pass < 2; pass++) {
      await migrateMusicDatabase(owner);
      await provisionMusicRuntimeLogin(owner, { loginRole: runtime, password });
      if (pass === 0) {
        createdLogins.push(runtime);
        db = await owner.connect();
        creator = new pg.Pool({ connectionString: connection(runtime, password), max: 1 });
      }
      await provisionAdminRoles(db);
      await verifyMusicRuntimeLogin(owner, creator, { loginRole: runtime });
      await verifyAdminRoles(db);
    }

    const pools: pg.Pool[] = [];
    for (const role of roles) {
      const login = role + "_login";
      const secret = randomBytes(32).toString("base64url");
      await db.query(`CREATE ROLE ${login} LOGIN INHERIT PASSWORD '${secret}'`);
      createdLogins.push(login);
      await db.query(`GRANT ${role} TO ${login}`);
      const url = connection(login, secret);
      pools.push(role === "ops_reader" ? createAdminPool(url, "interactive") : new pg.Pool({ connectionString: url, max: 1 }));
    }
    [reader, command, retention, support] = pools;
    await verifyAdminRoles(db);
    fixture = await seedAdminScenario(db, () => new Date());
  }, 60_000);

  afterAll(async () => {
    db?.release();
    await Promise.all([reader, command, retention, support, creator, owner].map(pool => pool?.end()));
    if (cluster) {
      await cluster.query(`DROP DATABASE IF EXISTS ${database}`);
      for (const login of createdLogins) await cluster.query(`DROP ROLE ${login}`);
      await cluster.end();
    }
  });

  it("keeps linked and empty signups independent from founder, guest and unowned profiles", async () => {
    const memberships = (await db.query("SELECT account_id,user_id FROM public.account_memberships ORDER BY account_id")).rows;
    expect(memberships).toEqual([
      { account_id: fixture.linked, user_id: fixture.creator },
      { account_id: fixture.emptySignup.accountId, user_id: fixture.emptySignup.userId },
    ]);
    expect(fixture.guest.userId).toBeNull();
    expect(fixture.disconnected).not.toBe(fixture.unclaimed);
    expect((await creator.query("SELECT count(*)::int AS n FROM public.auth_user")).rows[0].n).toBe(2);
  });

  it("denies direct reads, audit mutation, grant creation, public writes and lateral role access", async () => {
    for (const pool of [creator, reader, command, retention, support]) {
      for (const sql of [
        "SELECT * FROM ops.admin_grants", "SELECT token_digest FROM ops.admin_sessions",
        "SELECT * FROM ops.ticket_messages", "INSERT INTO ops.admin_grants DEFAULT VALUES",
        "INSERT INTO ops.audit_events DEFAULT VALUES", "UPDATE ops.audit_events SET actor='system'",
        "DELETE FROM ops.audit_events", "TRUNCATE ops.audit_events",
      ]) await expect(pool.query(sql), sql).rejects.toMatchObject(denied);
    }
    for (const pool of [reader, command, retention, support]) {
      for (const sql of [
        "SELECT * FROM public.auth_user", "UPDATE public.creator_accounts SET handle=NULL WHERE false",
        "DELETE FROM public.account_memberships WHERE false", "TRUNCATE public.auth_user",
        "SELECT public.purge_explorers_account_content(NULL,NULL)", "SET ROLE music_runtime",
        "CREATE ROLE f3_unauthorized",
      ]) await expect(pool.query(sql), sql).rejects.toMatchObject(denied);
    }
    for (const pool of [creator, command, retention, support]) {
      await expect(pool.query(projection, parameters())).rejects.toMatchObject(denied);
    }
    for (const pool of [creator, reader, command, support]) {
      await expect(pool.query("SELECT ops.expire_admin_attempts()")).rejects.toMatchObject(denied);
    }
    await expect(reader.query("SET ROLE ops_command")).rejects.toMatchObject(denied);
  });

  it("requires a live grant, generation, token, environment and session before disclosing any projection", async () => {
    for (const [index, bad] of [[0, fixture.revokedFounder], [1, "2"], [2, randomUUID()], [3, "2"],
      [4, Buffer.alloc(32)], [5, "production"], [6, null]] as const) {
      const params: unknown[] = parameters();
      params[index] = bad;
      await expect(reader.query(projection, params)).rejects.toMatchObject({ code: "28000" });
    }
    const params = parameters();
    const result = await reader.query(projection, params);
    expect(Object.keys(result.rows[0])).toEqual(["verified_at", "idle_expires_at", "expires_at"]);
    expect((await db.query("SELECT actor,actor_grant_id,event_type,outcome_code FROM ops.audit_events WHERE request_id=$1", [params[6]])).rows)
      .toEqual([{ actor: "founder", actor_grant_id: fixture.founder.grantId, event_type: "session_read", outcome_code: "allowed" }]);
  });

  it("enforces idle expiry at the database clock, even with a matching digest", async () => {
    const sessionId = randomUUID();
    const digest = randomBytes(32);
    await db.query(`INSERT INTO ops.admin_sessions
        (id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
      SELECT $1,id,version,$2,provisioned_at,provisioned_at,provisioned_at,
             provisioned_at+interval '1 millisecond',provisioned_at+interval '8 hours'
      FROM ops.admin_grants WHERE id=$3`, [sessionId, digest, fixture.founder.grantId]);
    const params = parameters();
    params[2] = sessionId;
    params[4] = digest;
    await expect(reader.query(projection, params)).rejects.toMatchObject({ code: "28000" });
  });

  it("binds the command writer to its session and an exact event vocabulary", async () => {
    const args = [...parameters(), "access_denied", "scope_required", "denied"];
    for (const pool of [creator, retention, support]) await expect(pool.query(append, args)).rejects.toMatchObject(denied);
    await command.query(append, args);
    await expect(command.query(append, [...parameters(), "decision_applied", "scope_required", "denied"])).rejects.toMatchObject({ code: "22023" });
    await expect(command.query(append, [...parameters(), "access_denied", "raw@example.invalid", "denied"])).rejects.toMatchObject({ code: "22023" });
    const forged = [...args];
    forged[4] = Buffer.alloc(32);
    await expect(command.query(append, forged)).rejects.toMatchObject({ code: "28000" });
  });

  it("restricts maintenance to expired attempts", async () => {
    await db.query(`INSERT INTO ops.auth_attempts
      (grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,created_at,expires_at)
      SELECT $1,1,'sign_in',decode(repeat(i,32),'hex'),$2,$2,$2,start_at,start_at+interval '5 minutes'
      FROM (VALUES ('aa',now()-interval '6 minutes'), ('bb',now())) AS times(i,start_at)`, [fixture.founder.grantId, Buffer.alloc(32, 7)]);
    expect((await retention.query("SELECT ops.expire_admin_attempts() AS n")).rows[0].n).toBe(1);
    expect((await db.query("SELECT count(*)::int AS n FROM ops.auth_attempts")).rows[0].n).toBe(1);
  });

  it("persists the requested workspace audit after a rollback to the reader's savepoint", async () => {
    const ctx = context();
    await expect(withAdminTx(ctx, async tx => {
      await tx.query("SAVEPOINT detail");
      await writeAudit(tx, { eventType: "workspace_opened", reasonCode: "workspace_entry", outcomeCode: "allowed" });
      await tx.query("ROLLBACK TO SAVEPOINT detail");
      return "private";
    })).resolves.toBe("private");
    expect((await db.query("SELECT event_type FROM ops.audit_events WHERE request_id=$1 ORDER BY event_type",
      [ctx.requestId])).rows).toEqual([{ event_type: "session_read" }, { event_type: "workspace_opened" }]);
  });

  it("records a denial even when the callback returns early without awaiting the audit", async () => {
    const ctx = context();
    await expect(withAdminTx(ctx, async tx => {
      void writeAudit(tx, { eventType: "access_denied", reasonCode: "scope_required", outcomeCode: "denied" });
      return { status: 403 };
    })).resolves.toEqual({ status: 403 });
    expect((await db.query(`SELECT reason_code,outcome_code FROM ops.audit_events
      WHERE request_id=$1 AND event_type='access_denied'`, [ctx.requestId])).rows)
      .toEqual([{ reason_code: "scope_required", outcome_code: "denied" }]);
  });

  it.each(["ROLLBACK", "COMMIT"])("withholds data when a reader issues its own %s", async statement => {
    const ctx = context();
    await expect(withAdminTx(ctx, async tx => {
      await writeAudit(tx, { eventType: "workspace_opened", reasonCode: "workspace_entry", outcomeCode: "allowed" });
      await tx.query(statement);
      return "private";
    })).rejects.toMatchObject({ status: 503 });
    // A premature commit may have stored the initial session check only.
    expect((await db.query("SELECT event_type FROM ops.audit_events WHERE request_id=$1", [ctx.requestId])).rows)
      .toEqual(statement === "COMMIT" ? [{ event_type: "session_read" }] : []);
  });

  it("rolls back the entire transaction on audit failure and returns no data", async () => {
    const ctx = context();
    await db.query(`ALTER TABLE ops.audit_events ADD CONSTRAINT f3_break_audit CHECK (event_type <> 'access_denied') NOT VALID`);
    try {
      await expect(withAdminTx(ctx, async tx => {
        await writeAudit(tx, { eventType: "access_denied", reasonCode: "scope_required", outcomeCode: "denied" });
        return "private";
      })).rejects.toMatchObject({ status: 503 });
      expect((await db.query("SELECT 1 FROM ops.audit_events WHERE request_id=$1", [ctx.requestId])).rows).toEqual([]);
    } finally {
      await db.query("ALTER TABLE ops.audit_events DROP CONSTRAINT f3_break_audit");
    }
    await expect(withAdminTx(context(), async () => "success")).resolves.toBe("success");
  });

  it.each([
    "GRANT EXECUTE ON FUNCTION ops.expire_admin_attempts() TO PUBLIC",
    "GRANT SELECT (id) ON ops.admin_grants TO ops_reader",
    "GRANT SELECT ON ops.tickets TO music_runtime",
    "GRANT UPDATE (handle) ON public.creator_accounts TO ops_reader_login",
    "GRANT USAGE ON SCHEMA ops TO ops_reader WITH GRANT OPTION",
    "GRANT ops_command TO ops_reader_login",
    "GRANT ops_reader TO ops_reader_login WITH ADMIN OPTION",
    "GRANT ops_reader_login TO ops_support_login",
    "ALTER ROLE ops_command CREATEROLE",
    "ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA ops GRANT SELECT ON TABLES TO music_runtime",
    "ALTER FUNCTION ops.expire_admin_attempts() SET search_path = public",
    "ALTER FUNCTION ops.expire_admin_attempts() SECURITY INVOKER",
    "GRANT EXECUTE ON FUNCTION ops.require_admin_session(uuid,bigint,uuid,bigint,bytea,text,uuid) TO ops_reader",
  ])("refuses privilege drift even during repeated provisioning (%s)", async statement => {
    await rolledBack(async () => {
      await db.query(statement);
      await expect(verifyAdminRoles(db)).rejects.toThrow(/admin/i);
      await expect(provisionAdminRoles(db)).rejects.toThrow(/admin/i);
    });
  });

  it("rechecks missing privileges after restore and repairs only an approved grant", async () => {
    await rolledBack(async () => {
      await db.query("REVOKE EXECUTE ON FUNCTION ops.expire_admin_attempts() FROM ops_retention");
      await expect(verifyAdminRoles(db)).rejects.toThrow(/admin/i);
      await provisionAdminRoles(db);
      await verifyAdminRoles(db);
    });
  });

  it("denies the same request immediately after session revocation", async () => {
    const ctx = context();
    await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE id=$1", [ctx.sessionId]);
    await expect(withAdminTx(ctx, async () => "private")).rejects.toMatchObject({ status: 403 });
  });

  it("rejects the same live session when only its matching grant is revoked", async () => {
    const params = parameters();
    params[2] = randomUUID();
    params[4] = randomBytes(32);
    await db.query(`INSERT INTO ops.admin_sessions
      (id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
      VALUES ($1,$2,1,$3,now(),now(),now(),now()+interval '15 minutes',now()+interval '8 hours')`,
      [params[2], params[0], params[4]]);
    await expect(reader.query(projection, params)).resolves.toMatchObject({ rowCount: 1 });
    await db.query("UPDATE ops.admin_grants SET revoked_at=clock_timestamp() WHERE id=$1", [params[0]]);
    await expect(reader.query(projection, params)).rejects.toMatchObject({ code: "28000" });
  });
});
