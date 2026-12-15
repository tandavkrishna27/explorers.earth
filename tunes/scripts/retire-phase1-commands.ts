import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { resolveMaintenanceAdmission } from "../server/config/maintenance";
import { assertMusicMigratorAuthority } from "../server/db/music-runtime-role";
import { checkMusicDatabaseReadiness } from "../server/db/readiness";
import { assertOperatorMigratorPrincipal } from "./operator-migrator-principal";

// One operator invocation, one statement, one bounded batch. 0072 retains the replay marker.
export async function retireCommandBatch(argv: readonly string[], environment: Record<string, string | undefined>) {
  if (argv.length !== 1 || argv[0] !== "--apply") throw new Error("Usage: retire-phase1-commands --apply");
  if (resolveMaintenanceAdmission(environment).paused) throw new Error("Receipt maintenance paused for recovery");

  const { migrator, runtimeLoginRole } = await assertOperatorMigratorPrincipal(environment, "receipt maintenance");
  const pool = new pg.Pool({
    connectionString: migrator.connectionString, max: 1,
    connectionTimeoutMillis: 5_000, statement_timeout: 10_000, options: "-c lock_timeout=2000",
  });
  try {
    await assertMusicMigratorAuthority(pool, { runtimeLoginRole });
    if (!(await checkMusicDatabaseReadiness(pool)).ready) throw new Error("Database is not ready");
    // Even a superuser must be the authenticated owner of the database, table and function.
    const { rows } = await pool.query<{ retired: number }>(`
      SELECT public.retire_phase1_commands(1000) AS retired
      FROM pg_catalog.pg_database d
      JOIN pg_catalog.pg_class c ON c.relowner = d.datdba
      JOIN pg_catalog.pg_proc p ON p.proowner = d.datdba
      WHERE current_user = session_user AND current_user = $1::name
        AND d.datname = current_database() AND d.datname = $2::name
        AND pg_catalog.pg_get_userbyid(d.datdba) = current_user
        AND c.oid = 'public.command_receipts'::regclass
        AND p.oid = 'public.retire_phase1_commands(integer)'::regprocedure`, [migrator.user, migrator.database]);
    if (rows.length !== 1) throw new Error("Receipt maintenance requires the database owner");
    return { retired: rows[0].retired };
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  retireCommandBatch(process.argv.slice(2), process.env)
    .then(result => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error("Receipt retirement refused or failed. Check --apply, recovery status, owner and database readiness.");
      process.exitCode = 1;
    });
}
