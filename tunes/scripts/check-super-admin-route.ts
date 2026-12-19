import { pathToFileURL } from "node:url";
import pg, { type PoolClient } from "pg";
import { z } from "zod/v3";

// Both handle_key columns are unique. A redirect is a subset of the active holds.
const count = z.union([z.literal(0), z.literal(1)]);
const inventory = z.object({
  current: count,
  activeHolds: count,
  redirectingHolds: count,
}).strict().refine(row => row.redirectingHolds <= row.activeHolds);
type Inventory = z.infer<typeof inventory>;

/** Read at the caller's transaction timestamp, preserving PostgreSQL's full precision. */
export async function readAdminRouteSnapshot(db: PoolClient): Promise<Inventory> {
  const { rows } = await db.query(`
    SELECT (SELECT count(*)::int FROM public.creator_accounts WHERE handle_key = $1) AS current,
           count(*)::int AS "activeHolds",
           count(*) FILTER (WHERE a.id IS NOT NULL)::int AS "redirectingHolds"
    FROM public.account_handle_holds h
    -- Mirror PostgresPublicProfileGateway.resolveHandleRedirect without dropping private holds.
    LEFT JOIN public.creator_accounts a ON a.id = h.account_id
      AND a.handle IS NOT NULL AND a.handle_key <> h.handle_key
      AND a.status = 'active' AND a.onboarding_status = 'complete' AND a.public_profile
    WHERE h.handle_key = $1 AND h.held_until > now()`, ["super-admin"]);
  return z.tuple([inventory]).parse(rows)[0];
}

/** Requires an idle, dedicated client. A failed query or rollback invalidates the check. */
export async function checkAdminRoute(db: PoolClient): Promise<Inventory> {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    // Fail instead of silently counting only the rows permitted by a future RLS policy.
    await db.query("SET LOCAL row_security = off");
    return await readAdminRouteSnapshot(db);
  } finally {
    await db.query("ROLLBACK");
  }
}

function operatorConfig(raw: string): pg.PoolConfig {
  const url = new URL(raw);
  // Pass explicit fields to pg so neither URL options nor PG* defaults can supply a target.
  if (!["postgresql:", "postgres:"].includes(url.protocol) || !url.hostname || !Number(url.port)
      || !url.username || !url.password || !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error("Invalid operator target");
  }
  const host = url.hostname;
  return {
    host, port: Number(url.port), database: url.pathname.slice(1),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: host === "127.0.0.1" ? false : { rejectUnauthorized: true },
    options: "-c default_transaction_read_only=on -c search_path=pg_catalog",
    connectionTimeoutMillis: 5_000, statement_timeout: 10_000, max: 1,
  };
}

async function inspectDatabase(config: pg.PoolConfig): Promise<Inventory> {
  const pool = new pg.Pool(config);
  let disconnected = false;
  const onError = () => { disconnected = true; };
  pool.on("error", onError);
  let counts: Inventory;
  try {
    const client = await pool.connect();
    client.on("error", onError);
    try {
      counts = await checkAdminRoute(client);
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
  if (disconnected) throw new Error("Incomplete inspection");
  return counts;
}

const environments = z.enum(["local", "test", "rehearsal", "staging", "production"]);

export async function runAdminRouteCheck(
  env: NodeJS.ProcessEnv,
  inspect: (config: pg.PoolConfig) => Promise<unknown> = inspectDatabase,
) {
  const label = environments.safeParse(env.ADMIN_ROUTE_ENV);
  const environment = label.success ? label.data : null;
  const checkedAt = new Date().toISOString();
  try {
    if (!environment) throw new Error("Invalid environment");
    const counts = inventory.parse(await inspect(operatorConfig(env.ADMIN_ROUTE_DATABASE_URL ?? "")));
    const exitCode = counts.current || counts.activeHolds ? 2 : 0;
    return { exitCode, report: { environment, checkedAt, ...counts } };
  } catch {
    // Never expose a connection string, a driver error or a partial count.
    return { exitCode: 1, report: { environment, checkedAt, current: null, activeHolds: null, redirectingHolds: null } };
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { exitCode, report } = await runAdminRouteCheck(process.env);
  process.exitCode = exitCode;
  process.stdout.write(JSON.stringify(report) + "\n");
}
