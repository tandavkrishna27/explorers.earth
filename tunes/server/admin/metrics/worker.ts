// Isolated scheduled entry. No listener, web credentials or timer loop.
import { constants, closeSync, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { z } from "zod";

const commit = z.string().regex(/^[a-f0-9]{40}$/).refine(value => !/^0+$/.test(value));
const configuration = z.strictObject({
  environment: z.enum(["test", "production"]),
  database: z.string().regex(/^\S+$/),
  approval: commit,
  retentionApproval: commit.optional(),
});

export function reportingPlan(raw: unknown, env: NodeJS.ProcessEnv) {
  if (env.EXPLORERS_MAINTENANCE_PAUSED === "RESTORE_IN_PROGRESS") return null;
  if (env.EXPLORERS_MAINTENANCE_PAUSED) throw new Error("Invalid recovery status");
  const { environment, database, approval, retentionApproval } = configuration.parse(raw);
  const url = new URL(database);
  if (env.NODE_ENV === "production" && environment !== "production"
    || env.EXPLORERS_API_COMMIT !== approval || retentionApproval && retentionApproval !== approval
    || !["postgres:", "postgresql:"].includes(url.protocol) || url.username !== "ops_retention_login"
    || !url.password || !url.hostname || !/^\/[\w-]+$/.test(url.pathname) || url.search || url.hash
    || environment === "production" && url.host !== "postgres:5432") {
    throw new Error("Invalid reporting authority");
  }
  return { environment, database, retention: retentionApproval === approval };
}

function readConfiguration() {
  const file = "/run/secrets/reporting.json";
  if (realpathSync(file) !== file) throw new Error("Invalid reporting configuration");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.()
      || (stat.mode & 0o077) !== 0 || stat.size > 65536) throw new Error("Invalid reporting configuration");
    return JSON.parse(readFileSync(fd,"utf8"));
  } finally { closeSync(fd); }
}

export async function captureReporting(
  pool:Pick<pg.Pool,"query">, plan:Pick<NonNullable<ReturnType<typeof reportingPlan>>,"environment"|"retention">,
  now=new Date()
) {
  const errors:unknown[]=[];
  try {
    await pool.query("SELECT ops.capture_metrics($1)",[plan.environment]);
    if (plan.retention) {
      await pool.query("SELECT ops.expire_admin_attempts()");
      await pool.query("SELECT ops.expire_metrics()");
      await pool.query("SELECT ops.expire_content_revisions($1)",[100]);
      if (plan.environment==="test") {
        await pool.query("SELECT ops.expire_support_chat($1)",[100]);
        await pool.query("SELECT ops.expire_support_account_notes($1)",[100]);
      }
    }
  } catch (error) {
    errors.push(error);
  }

  const dayMs=86_400_000;
  const today=Math.floor(now.valueOf()/dayMs)*dayMs;
  for (let offset=1;offset<=14;offset++) {
    const day=new Date(today-offset*dayMs).toISOString().slice(0,10);
    try {
      await pool.query("SELECT ops.capture_growth($1::date)",[day]);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors,"Private reporting failed");
}

async function run() {
  if (process.argv.length !== 3 || process.argv[2] !== "--once") throw new Error("Expected one-shot invocation");
  if (process.env.EXPLORERS_MAINTENANCE_PAUSED === "RESTORE_IN_PROGRESS") return;
  const plan = reportingPlan(readConfiguration(),process.env);
  if (!plan) return;
  const pool = new pg.Pool({connectionString:plan.database,max:1,connectionTimeoutMillis:2500,
    statement_timeout:20000,options:"-c lock_timeout=500ms"});
  try {
    await pool.query("SELECT ops.capture_metrics($1)",[plan.environment]);
    if (plan.retention) {
      await pool.query("SELECT ops.expire_admin_attempts()");
      await pool.query("SELECT ops.expire_metrics()");
      await pool.query("SELECT ops.expire_content_revisions($1)",[100]);
      if (plan.environment==="test") {
        await pool.query("SELECT ops.expire_support_chat($1)",[100]);
        await pool.query("SELECT ops.expire_support_account_notes($1)",[100]);
      }
    }
  } finally { await pool.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  void run().catch(() => {
    process.stderr.write("Private reporting maintenance failed. Check approvals, configuration and database readiness.\n");
    process.exitCode = 1;
  });
}
