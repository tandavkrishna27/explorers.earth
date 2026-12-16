import pg, { type PoolClient } from "pg";
import { bindAdminAudit } from "./audit";
import { adminAuthority, type AdminContext } from "./context";

const aggregatePools = new WeakSet<pg.Pool>();
const maxAggregateWaiters = 4;

export function createAdminPool(connectionString: string, workload: "interactive" | "aggregate") {
  const url = new URL(connectionString);
  if (!["postgresql:", "postgres:"].includes(url.protocol) || url.username !== "ops_reader_login"
    || !url.hostname || !url.pathname.slice(1) || url.search || url.hash) {
    throw new Error("Invalid admin reader database configuration");
  }
  const pool = new pg.Pool({
    connectionString, max: workload === "interactive" ? 4 : 1,
    connectionTimeoutMillis: 1_500, idleTimeoutMillis: 10_000,
    statement_timeout: 3_000, query_timeout: 4_000, idle_in_transaction_session_timeout: 4_000,
  });
  if (workload === "aggregate") aggregatePools.add(pool);
  return pool;
}

function failure(status: 403 | 503) {
  return Object.assign(new Error(status === 403 ? "Admin access denied" : "Admin database unavailable"), { status });
}

type SessionWindow = { transaction_id: string; verified_at: Date; idle_expires_at: Date; expires_at: Date };

export async function withAdminTx<T>(ctx: AdminContext, work: (tx: PoolClient) => Promise<T>): Promise<T> {
  const { pool, parameters } = adminAuthority(ctx);
  const start = performance.now();
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(6_000)]);
  let tx: PoolClient | undefined;
  let discard = false;
  let audit: ReturnType<typeof bindAdminAudit> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    // Reject overload before adding another waiter to the aggregate pool.
    if (pool instanceof pg.Pool && aggregatePools.has(pool) && pool.waitingCount >= maxAggregateWaiters) throw failure(503);
    tx = await pool.connect();
    signal.throwIfAborted();
    const client = tx;
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(failure(503));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const execute = async () => {
      await client.query("BEGIN");
      await client.query(`SET LOCAL search_path = pg_catalog, pg_temp;
        SET LOCAL statement_timeout = '3s';
        SET LOCAL lock_timeout = '500ms';
        SET LOCAL idle_in_transaction_session_timeout = '4s'`);
      const session = await client.query<SessionWindow>(
        `SELECT checked.*, pg_catalog.pg_current_xact_id()::text AS transaction_id
         FROM ops.admin_session_projection($1,$2,$3,$4,$5,$6,$7) AS checked
         WHERE current_user = 'ops_reader_login' AND session_user = current_user`,
        parameters);
      const row = session.rows[0];
      if (session.rowCount !== 1 || row?.verified_at.getTime() !== ctx.verifiedAt.getTime()) throw failure(403);
      const until = Math.min(row.idle_expires_at.getTime(), row.expires_at.getTime());
      const checkWindow = () => {
        signal.throwIfAborted();
        if (!(ctx.now.getTime() + (performance.now() - start) < until)) throw failure(403);
      };
      checkWindow();
      audit = bindAdminAudit(client, ctx);
      const data = await work(audit.tx);
      checkWindow();
      await audit.flush(row.transaction_id);
      checkWindow();
      // An inner rollback followed by COMMIT outside a transaction still
      // produces a COMMIT tag. Require the original audited transaction.
      const guard = await client.query<{ same_transaction: boolean; live: boolean }>(
        `SELECT pg_catalog.pg_current_xact_id_if_assigned()::text = $1 AS same_transaction,
                pg_catalog.clock_timestamp() < $2::timestamptz AS live`, [row.transaction_id, new Date(until)]);
      if (guard.rows[0]?.same_transaction !== true) throw failure(503);
      if (guard.rows[0].live !== true) throw failure(403);
      checkWindow();
      // COMMIT on a transaction whose SQL error was caught can return ROLLBACK.
      if ((await client.query("COMMIT")).command !== "COMMIT") throw failure(503);
      signal.throwIfAborted();
      return data;
    };
    return await Promise.race([execute(), cancelled]);
  } catch (error) {
    // An abort may interrupt an active query. Destroy the connection rather
    // than enqueueing rollback behind it or returning it to another request.
    discard = signal.aborted;
    if (tx && !discard) {
      try { await tx.query("ROLLBACK"); } catch { discard = true; }
    }
    const cause = error as { code?: unknown; status?: unknown } | null;
    throw failure(cause?.code === "28000" || cause?.status === 403 ? 403 : 503);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    audit?.close();
    tx?.release(discard);
  }
}
