import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { GoogleIdentity } from "./google";
import { pin, seal, verifyStoredAddress, type AuthKeys } from "./keys";

type Predecessor = { id: string; version: string; revoked: boolean };
type Enrollment = { identity: GoogleIdentity; keys: AuthKeys };
export type GrantChange = {
  reference: string;
  environment: AuthKeys["environment"];
  issuedAt: Date;
  expiresAt: Date;
} & (
  | ({ operation: "bootstrap" } & Enrollment)
  | ({ operation: "replace"; predecessor: Predecessor } & Enrollment)
  | { operation: "revoke"; predecessor: Predecessor }
);

// Imported by the private runner only. No owner credentials or provisioning
// routines in the application. Never hold a database lock across Google I/O.
export async function applyGrant(pool: Pool, change: GrantChange): Promise<void> {
  const db = await pool.connect();
  let discard = false;
  try {
    await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await db.query(`SET LOCAL search_path = pg_catalog, pg_temp;
      SET LOCAL lock_timeout = '2s';
      SET LOCAL statement_timeout = '4s';
      SET LOCAL idle_in_transaction_session_timeout = '5s'`);
    const { environment, reference, issuedAt, expiresAt } = change;
    const owner = await db.query(`SELECT 1 FROM pg_catalog.pg_namespace n, pg_catalog.pg_database d
      WHERE n.nspname='ops' AND d.datname=current_database() AND n.nspowner=d.datdba
        AND n.nspowner=current_user::regrole AND session_user=current_user`);
    if (owner.rowCount !== 1) throw new Error("Deployment owner required");

    // A database belongs to one deployment, including its restore history.
    // Serialize even the first grants across environments. Take the grants
    // lock before blocking audit writers so in-flight sign-ins can finish.
    // An exact emergency revocation needs neither keys nor a clean history.
    if (change.operation !== "revoke") {
      if (change.keys.environment !== environment) throw new Error("Wrong deployment keys");
      await db.query("LOCK TABLE ops.admin_grants IN EXCLUSIVE MODE");
      await db.query("LOCK TABLE ops.audit_events, ops.job_runs IN SHARE ROW EXCLUSIVE MODE");
      const scope = await db.query(`SELECT 1
        WHERE NOT EXISTS (SELECT FROM ops.admin_grants WHERE environment <> $1)
          AND NOT EXISTS (SELECT FROM ops.audit_events WHERE environment <> $1)
          AND NOT EXISTS (SELECT FROM ops.job_runs WHERE environment <> $1)`, [environment]);
      if (scope.rowCount !== 1) throw new Error("Deployment mismatch");
    }
    const { rows: [prior] } = await db.query<Predecessor>(`SELECT id,version,revoked_at IS NOT NULL AS revoked
      FROM ops.admin_grants WHERE environment=$1
      ORDER BY (revoked_at IS NULL) DESC,provisioned_at DESC,id DESC LIMIT 1 FOR UPDATE`, [environment]);

    async function audit(target: string, event: "grant_revoked" | "grant_provisioned", id = reference) {
      // Reserve the approval UUID as the primary audit ID for all three
      // operations, including a revoke that creates no new grant.
      const result = await db.query(`INSERT INTO ops.audit_events
        (id,environment,actor,request_id,event_type,target_type,target_ref,reason_code,outcome_code,occurred_at)
        VALUES ($1,$2,'operator',$3,$4,'admin_grant',$5,$6,'applied',clock_timestamp())`,
        [id, environment, reference, event, target, change.operation]);
      if (result.rowCount !== 1) throw new Error("Missing operator audit");
    }

    if (change.operation === "bootstrap") {
      if (prior) throw new Error("Existing grant history");
    } else {
      const expected = change.predecessor;
      if (!prior || prior.id !== expected.id || prior.version !== expected.version || prior.revoked !== expected.revoked
          || (prior.revoked && change.operation === "revoke")) throw new Error("Stale approval");
      if (change.operation === "replace") {
        // The restore gate authenticates every stored address, including
        // revoked grants. Reject a lost or substituted key before retirement.
        const history = await db.query<Parameters<typeof verifyStoredAddress>[1]>(
          "SELECT id,verified_email_ciphertext,verified_email_digest,pin_key_version FROM ops.admin_grants");
        for (const row of history.rows) verifyStoredAddress(change.keys, row);
      }
      if (!prior.revoked) {
        const retired = await db.query("UPDATE ops.admin_grants SET revoked_at=clock_timestamp(),version=version+1 WHERE id=$1", [prior.id]);
        if (retired.rowCount !== 1) throw new Error("Revocation failed");
        await audit(prior.id, "grant_revoked", change.operation === "revoke" ? reference : randomUUID());
      }
      // Include consumed callbacks still waiting for Google and any residual
      // access left by a previous out-of-band revocation.
      await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE grant_id=$1 AND revoked_at IS NULL", [prior.id]);
      await db.query("DELETE FROM ops.auth_attempts WHERE grant_id=$1", [prior.id]);
    }

    if (change.operation !== "revoke") {
      const { keys, identity } = change;
      const id = randomUUID();
      const result = await db.query(`INSERT INTO ops.admin_grants
        (id,environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,
         pin_key_version,verified_at,provisioned_at,provision_ref)
        VALUES ($1,$2,$3,$4,$5,$6,$7,statement_timestamp(),statement_timestamp(),$8)`,
        [id, environment, identity.issuer, pin(keys, "google_subject", identity.subject),
          pin(keys, "verified_email", identity.email), seal(keys, "admin_grants.verified_email_ciphertext", id, identity.email),
          keys.pinVersion, reference]);
      if (result.rowCount !== 1) throw new Error("Grant unavailable");
      await audit(id, "grant_provisioned");
    }

    const live = await db.query(`SELECT 1 WHERE $1::timestamptz <= clock_timestamp() AND clock_timestamp() < $2::timestamptz
      AND $2::timestamptz <= $1::timestamptz + interval '5 minutes'`, [issuedAt, expiresAt]);
    if (live.rowCount !== 1 || Date.now() >= expiresAt.getTime()) throw new Error("Approval elapsed");
    if ((await db.query("COMMIT")).command !== "COMMIT") throw new Error("Commit failed");
  } catch {
    try { await db.query("ROLLBACK"); } catch { discard = true; }
    throw new Error("Operator change unavailable");
  } finally {
    db.release(discard);
  }
}
