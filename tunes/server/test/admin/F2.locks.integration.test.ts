import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateMusicDatabase } from "../../db/migrate";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
const cluster = new pg.Pool({ connectionString: target.href, max: 1 });
const database = "ops_f2_locks_" + randomUUID().replaceAll("-", "");
const grant = randomUUID();
let pool: pg.Pool;
let created = false;

async function session(idle = "10 minutes") {
  const id = randomUUID();
  const { rows } = await pool.query(`
    INSERT INTO ops.admin_sessions
      (id,grant_id,grant_version,token_digest,last_activity_at,verified_at,idle_expires_at,expires_at)
    VALUES ($1,$2,1,sha256(uuid_send($1::uuid)),now(),now(),now()+$3::interval,now()+interval '1 hour')
    RETURNING idle_expires_at::text AS deadline`, [id, grant, idle]);
  return { id, deadline: rows[0].deadline };
}

// Prove that the second backend actually reached a blocking lock while its
// authority was live. Wait on the database clock, never the test machine's.
async function waitPastDeadline(
  acquire: (client: pg.PoolClient) => Promise<void>,
  dispatch: (client: pg.PoolClient) => Promise<unknown>,
  deadline: string,
) {
  const holder = await pool.connect();
  const writer = await pool.connect();
  let outcome: Promise<unknown> | undefined;
  try {
    await holder.query("BEGIN");
    await acquire(holder);
    const { rows: [{ pid }] } = await writer.query("SELECT pg_backend_pid() AS pid");
    outcome = dispatch(writer).then(() => "accepted", (error: unknown) => error);
    for (;;) {
      const { rows: [wait] } = await holder.query(`
        SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked,
          clock_timestamp() < $2::timestamptz AS live`, [pid, deadline]);
      expect(wait.live, "dispatch did not reach the lock before expiry").toBe(true);
      if (wait.blocked) break;
      await holder.query("SELECT pg_sleep(0.01)");
    }
    await holder.query("SELECT pg_sleep_until($1::timestamptz + interval '10 milliseconds')", [deadline]);
  } finally {
    try {
      await holder.query("ROLLBACK");
      await outcome;
    } finally {
      writer.release();
      holder.release();
    }
  }
  expect(await outcome).toMatchObject({ code: "23514" });
}

describe.sequential("F2 authority deadlines and preview retention", () => {
  beforeAll(async () => {
    await cluster.query("CREATE DATABASE " + database + " TEMPLATE template0");
    created = true;
    const uri = new URL(target);
    uri.pathname = "/" + database;
    pool = new pg.Pool({ connectionString: uri.href, max: 2 });
    await migrateMusicDatabase(pool);
    await pool.query(`
      INSERT INTO ops.admin_grants
        (id,environment,google_issuer,google_subject_digest,verified_email_digest,
         verified_email_ciphertext,pin_key_version,verified_at,provision_ref)
      VALUES ($1,'test','synthetic',sha256('subject'),sha256('email'),'fixture',1,now(),gen_random_uuid())`, [grant]);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    if (created) await cluster.query("DROP DATABASE " + database);
    await cluster.end();
  });

  async function previewConnect(id: string, account: string, user: string) {
    const { rows: [action] } = await pool.query(`
      INSERT INTO ops.actions
        (actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,
         request_digest,preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,
         target_type,target_id,subject_uuid,expected_target_version,expected_binding_version,
         prior_binding_state,proposed_binding_state,proposed_user_id,proof_ref,proof_expires_at)
      VALUES ($1,1,$2,1,gen_random_uuid(),1,sha256('request'),'fixture','connect','test',gen_random_uuid(),
         now()+interval '5 minutes','account',$3::uuid::text,$3::uuid,'r1','v1','assignable','connected',
         $4,gen_random_uuid(),clock_timestamp()+interval '2 seconds')
      RETURNING id,proof_expires_at::text AS deadline`, [grant, id, account, user]);
    return action as { id: string; deadline: string };
  }

  const dispatch = (db: pg.PoolClient, action: string) =>
    db.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=clock_timestamp(),
      verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) WHERE id=$1`, [action]);

  it("rejects a transfer that waited on the party lock past its proof deadline", async () => {
    const { id } = await session();
    const user = randomUUID();
    const action = await previewConnect(id, randomUUID(), user);
    await waitPastDeadline(
      async db => { await db.query("SELECT pg_advisory_xact_lock(hashtextextended('ops.transfer:' || $1,0))", [user]); },
      db => dispatch(db, action.id),
      action.deadline,
    );
    expect((await pool.query("SELECT receipt_state FROM ops.actions WHERE id=$1", [action.id])).rows)
      .toEqual([{ receipt_state: "previewed" }]);
  }, 15_000);

  it("rejects an expired transfer after a competing reservation for another user rolls back", async () => {
    const { id } = await session();
    const account = randomUUID();
    const first = await previewConnect(id, account, randomUUID());
    const second = await previewConnect(id, account, randomUUID());
    await waitPastDeadline(
      async db => { await dispatch(db, first.id); },
      db => dispatch(db, second.id),
      second.deadline,
    );
    const { rows } = await pool.query("SELECT receipt_state FROM ops.actions WHERE subject_uuid=$1", [account]);
    expect(rows).toEqual([{ receipt_state: "previewed" }, { receipt_state: "previewed" }]);
  }, 15_000);

  it("rejects an inspection waiting on the session row past idle expiry", async () => {
    const { id, deadline } = await session("2 seconds");
    await waitPastDeadline(
      async db => { await db.query("SELECT id FROM ops.admin_sessions WHERE id=$1 FOR UPDATE", [id]); },
      db => db.query(`INSERT INTO ops.auth_attempts
        (grant_id,grant_version,session_id,session_generation,purpose,inspection_account_id,
         inspection_purpose_digest,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,expires_at)
        VALUES ($1,1,$2,1,'inspection',gen_random_uuid(),sha256('purpose'),sha256('state'),sha256('nonce'),
          sha256('browser'),'fixture',now()+interval '4 minutes')`, [grant, id]),
      deadline,
    );
  }, 15_000);

  it("bounds expiry, clears abandoned previews and preserves live and pending payloads", async () => {
    const { id } = await session();
    const { rows } = await pool.query(`
      INSERT INTO ops.actions
        (actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,
         request_digest,preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,
         target_type,target_id,subject_uuid,expected_target_version)
      SELECT $1,1,$2,1,gen_random_uuid(),1,sha256(int4send(i)),'fixture','edit_profile','test',gen_random_uuid(),
        now()+CASE WHEN i=103 THEN interval '5 minutes' ELSE interval '2 seconds' END,
        'account',$3::uuid::text,$3::uuid,i::text FROM generate_series(1,103) AS i
      RETURNING id,expected_target_version AS version,preview_expires_at::text AS deadline`, [grant, id, randomUUID()]);
    const pending = rows.find(row => row.version === "102");
    await pool.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=now(),
      verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) WHERE id=$1`, [pending.id]);
    await pool.query(`INSERT INTO ops.auth_attempts
      (grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,
       verifier_ciphertext,created_at,expires_at)
      VALUES ($1,1,'sign_in',sha256('elapsed'),sha256('nonce'),sha256('browser'),'fixture',
        now()-interval '6 minutes',now()-interval '1 minute')`, [grant]);
    await pool.query("SELECT pg_sleep_until($1::timestamptz + interval '10 milliseconds')", [pending.deadline]);
    const sweep = async () => (await pool.query("SELECT ops.expire_admin_attempts() AS n")).rows[0].n;
    expect(await sweep()).toBe(101); // One attempt plus the first hundred previews.
    expect(await sweep()).toBe(1);
    expect(await sweep()).toBe(0);
    const counts = await pool.query(`
      SELECT count(*) FILTER (WHERE receipt_state='expired' AND preview_ciphertext IS NULL AND completed_at IS NOT NULL)::int AS expired,
        count(*) FILTER (WHERE expected_target_version='102' AND receipt_state='pending' AND preview_ciphertext='fixture')::int AS pending,
        count(*) FILTER (WHERE expected_target_version='103' AND receipt_state='previewed' AND preview_ciphertext='fixture')::int AS live
      FROM ops.actions WHERE session_id=$1`, [id]);
    expect(counts.rows).toEqual([{ expired: 101, pending: 1, live: 1 }]);
  }, 15_000);
});
