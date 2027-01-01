import { editionFixture } from "../admin/seedContentFixture";
/**
 * The first executed restore in this repository's history, as a test: a migrated
 * database through a custom-format dump and back, against real PostgreSQL 15.
 *
 * Clients run in the exact attested disposable postgres:15-alpine container.
 * No container, port or password is accepted from the restore fixture itself.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attestC10StandalonePostgresAuthority } from "../../../scripts/music-qualification-postgres";
import { attestUatDatabaseAuthority } from "../../../scripts/music-uat-database";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { encryptedFixture, recoveryKeys } from "../helpers/adminRecoveryFixture";
import { capturePrivateSchema } from "../../../deployment/platform-backup.mjs";
import { adminTables } from "../../../deployment/admin-schema.mjs";
import { EXPECTED_MUSIC_MIGRATION_ID } from "../../../shared/music-migration-contract";
import { provisionAdminRoles } from "../../db/adminRoles";
import { ensureInitialAccount } from "../../auth/initialAccount";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inspectMusicDatabase, loadMusicMigrations, migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin, verifyMusicRuntimeDatabaseConnection } from "../../db/music-runtime-role";
import {
  assertDisposableRestoreTarget, assertRestoredSchema, assertRowCounts, migrateRestoredForward, planRoleBootstrap,
  PERMITTED_RESTORE_ROLES, RESTORE_DEPARSE_REPAIRS, repairRestoreDeparseDrift,
  proveRestoredDatabase,
} from "../../../../scripts/platform-restore-drill";
import { restorePrivateRoles, quarantinePrivateRestore } from "../../../../scripts/platform-private-recovery";

// Same gate the other real-database suites use (music-migration.integration.test.ts).
const runIntegration = process.env.MUSIC_C3_POSTGRES_TEST === "1";
const describePostgres = runIntegration ? describe.sequential : describe.skip;

describePostgres("platform recovery round trip", () => {
  let admin: pg.Pool;
  const databases: string[] = [];
  const adminUrl = process.env.DATABASE_URL_TEST ?? "";
  const target = () => validateIntegrationDatabaseTarget(adminUrl);
  function attestedContainer() {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
    const authority = attestC10StandalonePostgresAuthority(process.env, commit) ?? attestUatDatabaseAuthority(process.env, commit);
    if (!authority || authority.port !== Number(target().port) || process.env.DATABASE_URL_TEST !== adminUrl) {
      throw new Error("platform recovery requires the attested disposable PostgreSQL container");
    }
    return authority.containerId;
  }
  let containerId: string;
  const url = (name: string) => { const value = target(); value.pathname = `/${name}`; return value.toString(); };

  function client(program: "pg_dump" | "pg_dumpall" | "pg_restore", args: string[], input?: Buffer) {
    if (attestedContainer() !== containerId) throw new Error("restore authority changed");
    const result = spawnSync("docker", ["exec", "-i", containerId, program, "--username", target().username,
      "--no-password", ...args], { input, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
    return { status: result.status, stdout: result.stdout as Buffer, stderr: String(result.stderr ?? "") };
  }

  async function freshDatabase(name: string): Promise<pg.Pool> {
    await admin.query(`CREATE DATABASE ${name}`);
    databases.push(name);
    return new pg.Pool({ connectionString: url(name), max: 4 });
  }

  async function tableCounts(pool: pg.Pool): Promise<Record<string, number>> {
    const tables = (await pool.query<{ name: string }>(
      "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' ORDER BY 1")).rows;
    const counts: Record<string, number> = {};
    for (const { name } of tables) counts[name] = (await pool.query<{ rows: number }>(`SELECT count(*)::int AS rows FROM public."${name}"`)).rows[0].rows;
    return counts;
  }

  beforeAll(async () => {
    containerId = attestedContainer();
    admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
    expect((await admin.query("SHOW server_version")).rows[0].server_version).toMatch(/^15\./);
  });

  afterAll(async () => {
    if (!admin) return;
    try {
      for (const name of databases.reverse()) {
        await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]);
        await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      }
    } finally { await admin.end(); }
  }, 120_000);

  it("creates only missing private roles from the restore plan, then rolls back the probe", async (context) => {
    // The harness migrates its fixture but does not provision private roles.
    // Model an incoming archive by adding only missing declarations to that
    // cluster's globals. Never execute the globals file or alter an existing role.
    const globals = client("pg_dumpall", ["--globals-only", "--no-role-passwords"]);
    expect(globals.status, globals.stderr).toBe(0);
    const capabilities = PERMITTED_RESTORE_ROLES.filter(role => role.startsWith("ops_"));
    const manifest = {
      roles: [...PERMITTED_RESTORE_ROLES], migrationMarker: EXPECTED_MUSIC_MIGRATION_ID,
      migratorRole: target().username, runtimeLoginRole: "explorers_runtime",
    };
    const db = await admin.connect();
    const roleNames = async () => (await db.query<{ rolname: string }>(
      "SELECT rolname FROM pg_catalog.pg_roles ORDER BY rolname")).rows.map(row => row.rolname);
    try {
      const existingRoles = await roleNames();
      const missing = capabilities.filter(role => !existingRoles.includes(role));
      if (!missing.length) context.skip("Missing-role proof requires a fresh cluster. Run this suite separately.");
      const capture = [globals.stdout.toString("utf8"), ...missing.map(role =>
        `CREATE ROLE ${role};\nALTER ROLE ${role} WITH NOSUPERUSER NOINHERIT NOCREATEROLE NOCREATEDB NOLOGIN NOREPLICATION NOBYPASSRLS;`)].join("\n");
      const plan = planRoleBootstrap(capture, manifest, { existingRoles });
      expect(plan.create).toEqual(missing);
      expect(plan.statements).toHaveLength(missing.length);
      await db.query("BEGIN");
      try {
        for (const statement of plan.statements) await db.query(statement);
        const created = await db.query(`SELECT rolname FROM pg_catalog.pg_roles
          WHERE rolname=ANY($1::name[]) AND NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb
            OR rolcreaterole OR rolreplication OR rolbypassrls) ORDER BY rolname`, [missing]);
        expect(created.rows).toEqual([...missing].sort().map(rolname => ({ rolname })));
        expect(planRoleBootstrap(capture, manifest, { existingRoles: await roleNames() }))
          .toEqual({ create: [], statements: [] });
      } finally { await db.query("ROLLBACK"); }
      expect(await roleNames()).toEqual(existingRoles);
    } finally { db.release(); }
  }, 120_000);

  it("round-trips a migrated database through a custom-format dump with the fingerprint intact", async () => {
    const sourceName = `platform_recovery_src_${process.pid}`;
    const source = await freshDatabase(sourceName);
    await migrateMusicDatabase(source);
    const sourceState = await inspectMusicDatabase(source);
    expect(sourceState.ready).toBe(true);
    const keys = recoveryKeys();
    const grant = encryptedFixture(keys, "admin_grants.verified_email_ciphertext");
    const attempt = encryptedFixture(keys, "auth_attempts.verifier_ciphertext", 2);
    const preview = encryptedFixture(keys, "actions.preview_ciphertext");
    const pending = encryptedFixture(keys, "actions.preview_ciphertext", 2);
    const revision = encryptedFixture(keys, "content_revisions.before_ciphertext", 2);
    const revisionOwner = randomUUID();
    const accountNote = encryptedFixture(keys, "support_account_notes.body_ciphertext", 2);
    const seedClient = randomUUID();
    const seedRequest = { requestKey: randomUUID(), runId: randomUUID(), externalKey: "example:river", expectedRevision: 0,
      payload: { accountType: "creator", name: "River", sources: [{ field: "name", url: "https://example.org/river" }] } };
    const session = randomUUID();
    const migratorRole = decodeURIComponent(target().username);
    const db = await source.connect();
    try {
      // Set up the same PUBLIC boundary as the real deployment, without a second
      // long-lived runtime login in this shared disposable cluster.
      await db.query(`REVOKE ALL ON DATABASE ${sourceName} FROM PUBLIC`);
      await db.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
      await db.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC");
      await provisionAdminRoles(db);
      await db.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
      await db.query(`UPDATE ops.seed_pilot_source SET paused=false,username='restore-pilot',
        display_name='Restore Pilot',account_type='creator',instagram_handle='restore.pilot',attribution='Fixture'`);
      await db.query(`INSERT INTO ops.hosted_seed_mcp_grants (client_id,credential_digest,scopes,expires_at)
        VALUES ($1,$2,ARRAY['seed:read'],clock_timestamp()+interval '1 hour')`, [randomUUID(), randomBytes(32)]);
      await db.query(`INSERT INTO ops.hosted_seed_profile_target(client_id,enabled,instagram_handle)
        SELECT client_id,true,'restore.pilot' FROM ops.hosted_seed_mcp_grants`);
      await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled) VALUES($1,'test',true)", [seedClient]);
      await db.query("SELECT ops.save_seed_draft($1,$2)", [seedClient,seedRequest]);
      await db.query(`INSERT INTO ops.seed_content(client_id,draft_id,revision,document)
        SELECT client_id,draft_id,revision,$2::jsonb FROM ops.seed_receipts WHERE client_id=$1`,[seedClient,JSON.stringify(editionFixture())]);
      await db.query(`INSERT INTO ops.admin_grants
          (id,environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,pin_key_version,verified_at,provision_ref)
        VALUES ($1,'test','https://accounts.google.com',$2,$3,$4,3,now(),gen_random_uuid())`,
        [grant.id, randomBytes(32), grant.email_digest, grant.value]);
      await db.query(`INSERT INTO ops.admin_sessions
          (id,grant_id,grant_version,token_digest,last_activity_at,verified_at,idle_expires_at,expires_at)
        VALUES ($1,$2,1,$3,now(),now(),now()+interval '10 minutes',now()+interval '1 hour')`,
        [session, grant.id, randomBytes(32)]);
      await db.query(`INSERT INTO ops.auth_attempts
          (id,grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,expires_at)
        VALUES ($1,$2,1,'sign_in',$3,$4,$5,$6,now()+interval '4 minutes')`,
        [attempt.id, grant.id, randomBytes(32), randomBytes(32), randomBytes(32), attempt.value]);
      for (const action of [preview, pending]) {
        await db.query(`INSERT INTO ops.actions
            (id,actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,preview_ciphertext,request_digest,
              action_type,reason_code,preview_id,preview_expires_at,target_type,target_id,subject_uuid,expected_target_version)
          VALUES ($1,$2,1,$3,1,gen_random_uuid(),1,$4,$5,'edit_profile','fixture',gen_random_uuid(),
            now()+interval '4 minutes','account',$6::uuid::text,$6::uuid,'1')`,
          [action.id, grant.id, session, action.value, randomBytes(32), randomUUID()]);
      }
      await db.query("INSERT INTO public.creator_accounts(id) VALUES ($1)", [revisionOwner]);
      await db.query(`INSERT INTO ops.support_account_notes
        (id,account_id,author_grant_id,request_key,payload_digest,body_ciphertext,created_at,erase_after)
        VALUES ($1,$2,$3,gen_random_uuid(),$4,$5,now(),now()+interval '90 days')`,
        [accountNote.id,revisionOwner,grant.id,randomBytes(32),accountNote.value]);
      await db.query(`INSERT INTO ops.content_revisions
        (id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,captured_at,expires_at)
        VALUES ($1,$2,$3,'list',$4,'1',$5,now(),now()+interval '720 hours')`,
        [revision.id, revisionOwner, preview.id, randomUUID(), revision.value]);
      await db.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=now(),
        verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) WHERE id=$1`, [pending.id]);
    } finally { db.release(); }
    const privateSchema = (await capturePrivateSchema({
      query: async sql => {
        const value = Object.values((await source.query(sql)).rows[0])[0];
        return typeof value === "string" ? value : JSON.stringify(value);
      },
    }, sourceState.currentId!))!;
    expect(Object.keys(privateSchema.tableRowCounts)).toHaveLength(adminTables(sourceState.currentId!).length);
    expect(privateSchema.tableRowCounts["ops.hosted_seed_mcp_grants"]).toBe(1);
    expect(privateSchema.tableRowCounts["ops.creator_publication_origins"]).toBe(0);
    expect(privateSchema.tableRowCounts["ops.creator_publication_checks"]).toBe(0);
    expect(privateSchema.tableRowCounts["ops.support_conversation_tickets"]).toBe(0);
    expect(privateSchema.tableRowCounts["ops.support_conversation_message_refs"]).toBe(0);
    expect(privateSchema.tableRowCounts["ops.support_requester_positions"]).toBe(0);
    expect(privateSchema.tableRowCounts["ops.content_revisions"]).toBe(1);
    expect(privateSchema.tableRowCounts["ops.support_account_notes"]).toBe(1);
    expect(privateSchema.tableRowCounts["ops.actions"]).toBe(2);
    expect(privateSchema.tableRowCounts["ops.seed_receipts"]).toBe(1);
    const manifest = {
      privateSchema,
      migrationMarker: sourceState.currentId!,
      journalChecksum: sourceState.currentChecksum!,
      schemaChecksum: sourceState.schemaChecksum!,
    };
    const sourceCounts = await tableCounts(source);
    await source.end();

    const dump = client("pg_dump", ["--format=custom", "--compress=9", "--dbname", sourceName]);
    expect(dump.stderr).toBe("");
    expect(dump.status).toBe(0);
    expect(dump.stdout.subarray(0, 5).toString("latin1")).toBe("PGDMP");

    const globals = client("pg_dumpall", ["--globals-only", "--no-role-passwords"]);
    expect(globals.status).toBe(0);
    const globalsText = globals.stdout.toString("utf8");
    expect(globalsText).toContain("CREATE ROLE music_runtime");
    expect(globalsText).toContain("CREATE ROLE app_enrichment_worker_owner");
    expect(globalsText).not.toContain("SCRAM-SHA-256");

    const targetName = `explorers_restore_drill_${createHash("sha256").update(sourceName).digest("hex").slice(0, 8)}`;
    const restoredPool = await freshDatabase(targetName);
    const existing = (await admin.query<{ rolname: string }>("SELECT rolname FROM pg_roles")).rows.map(row => row.rolname);
    const plan = planRoleBootstrap(globalsText,
      { roles: [...PERMITTED_RESTORE_ROLES], migrationMarker: manifest.migrationMarker, migratorRole, runtimeLoginRole: "explorers_runtime" },
      { existingRoles: existing });
    // The cluster already carries every role from the source migration, so nothing to create.
    expect(plan.create).toEqual([]);

    const restore = client("pg_restore", ["--exit-on-error", "--single-transaction", "--dbname", targetName], dump.stdout);
    expect(restore.stderr).toBe("");
    expect(restore.status).toBe(0);

    // The finding this file exists for. The journal row inside the dump records the
    // fingerprint the migration produced; inspectMusicDatabase recomputes it against
    // the restored catalog. A raw restore drifts because three varchar CHECK
    // constraints deparse differently after a round trip - so a restored production
    // database would not boot. If a future migration removes them, this expectation
    // fails and RESTORE_DEPARSE_REPAIRS should shrink with it.
    await expect(inspectMusicDatabase(restoredPool)).rejects.toThrow(/schema drift after/);
    expect(await repairRestoreDeparseDrift(restoredPool)).toBe(RESTORE_DEPARSE_REPAIRS.length);

    const restoredState = await inspectMusicDatabase(restoredPool);
    expect(assertRestoredSchema(restoredState as never, manifest)).toEqual({
      rows: sourceState.appliedIds.length, currentId: manifest.migrationMarker, pending: [],
    });
    expect(assertRowCounts(await tableCounts(restoredPool), sourceCounts)).toBe(true);
    await proveRestoredDatabase(restoredPool, { ...manifest, tableRowCounts: sourceCounts });
    await expect(proveRestoredDatabase(restoredPool, { ...manifest, tableRowCounts: sourceCounts,
      privateSchema: { ...privateSchema, tableRowCounts: { ...privateSchema.tableRowCounts, "ops.actions": 1 } },
    })).rejects.toThrow(/ops.actions/);

    const folder = mkdtempSync(join(tmpdir(), "platform-recovery-test-"));
    const keyFile = join(folder, "fixture.json");
    try {
      writeFileSync(keyFile, JSON.stringify(keys), { mode: 0o600 });
      const local = { environment: "local" as const, migratorRole };
      await expect(quarantinePrivateRestore(restoredPool, { ...local, environment: "prod" }, keyFile)).rejects.toThrow(/environment/);
      await expect(quarantinePrivateRestore(restoredPool, local, keyFile)).rejects.toThrow(/reconciliation/);
      await expect(quarantinePrivateRestore(restoredPool, local)).rejects.toThrow(/key verification/);
      expect((await restoredPool.query("SELECT document FROM ops.seed_content WHERE client_id=$1",[seedClient])).rows)
        .toEqual([{document:editionFixture()}]);
      expect((await restoredPool.query(`SELECT r.request_key,e.payload->>'name' AS name,s.source_url
        FROM ops.seed_receipts r JOIN ops.seed_editions e USING(client_id,draft_id,revision)
        JOIN ops.seed_sources s USING(client_id,draft_id,revision) WHERE r.client_id=$1`,[seedClient])).rows)
        .toEqual([{request_key:seedRequest.requestKey,name:"River",source_url:"https://example.org/river"}]);
      expect((await restoredPool.query("SELECT count(*)::int AS n FROM ops.admin_sessions WHERE revoked_at IS NULL")).rows[0].n).toBe(0);
      expect((await restoredPool.query("SELECT count(*)::int AS n FROM ops.auth_attempts")).rows[0].n).toBe(0);
      expect((await restoredPool.query("SELECT receipt_state,preview_ciphertext FROM ops.actions WHERE id=$1", [preview.id])).rows)
        .toEqual([{ receipt_state: "expired", preview_ciphertext: null }]);
      expect((await restoredPool.query("SELECT receipt_state,preview_ciphertext FROM ops.actions WHERE id=$1", [pending.id])).rows)
        .toEqual([{ receipt_state: "pending", preview_ciphertext: pending.value }]);

      // The authority's simulated reconciliation occurs outside the drill.
      await restoredPool.query(`UPDATE ops.actions SET receipt_state='rejected',completed_at=now(),preview_ciphertext=NULL WHERE id=$1`, [pending.id]);
      writeFileSync(keyFile, JSON.stringify({ ...keys, encryption: { "1": keys.encryption["1"] } }), { mode: 0o600 });
      await expect(quarantinePrivateRestore(restoredPool, local, keyFile)).rejects.toThrow(/key verification/);
      writeFileSync(keyFile, JSON.stringify(keys), { mode: 0o600 });
      await restoredPool.query(`INSERT INTO ops.job_runs(environment,job_key,state,started_at) VALUES ('test','fixture','running',now())`);
      await expect(quarantinePrivateRestore(restoredPool, local, keyFile)).rejects.toThrow(/reconciliation/);
      await restoredPool.query("UPDATE ops.job_runs SET state='failed',finished_at=now() WHERE job_key='fixture'");
      await expect(quarantinePrivateRestore(restoredPool, local, keyFile)).resolves.toMatchObject({
        sessionsRemaining: 0, attemptsRemaining: 0, previewsRemaining: 0, unreconciled: 0, keysVerified: true,
      });
      expect((await restoredPool.query(`SELECT s.paused, g.revoked_at IS NOT NULL AS revoked
        FROM ops.hosted_seed_mcp_settings s CROSS JOIN ops.hosted_seed_mcp_grants g`)).rows)
        .toEqual([{ paused: true, revoked: true }]);
      expect((await restoredPool.query("SELECT paused FROM ops.seed_pilot_source")).rows).toEqual([{ paused: true }]);
      expect((await restoredPool.query("SELECT enabled FROM ops.hosted_seed_profile_target")).rows).toEqual([{ enabled: false }]);

      // Per-database ACLs are not included by pg_dump. Re-provision before
      // verification and demonstrate the actual role still cannot read a pin.
      await restoredPool.query(`REVOKE ALL ON DATABASE ${targetName} FROM PUBLIC`);
      await restoredPool.query("REVOKE EXECUTE ON FUNCTION ops.expire_admin_attempts() FROM ops_retention");
      await restorePrivateRoles(restoredPool, migratorRole);
      await restorePrivateRoles(restoredPool, migratorRole);
      const actor = await restoredPool.connect();
      try {
        for (const role of ["music_runtime", ...PERMITTED_RESTORE_ROLES.filter(name => name.startsWith("ops_"))]) {
          await actor.query(`SET ROLE ${role}`);
          await expect(actor.query("SELECT * FROM ops.admin_grants")).rejects.toMatchObject({ code: "42501" });
          await expect(actor.query("SELECT before_ciphertext FROM ops.content_revisions")).rejects.toMatchObject({ code: "42501" });
          await expect(actor.query("DELETE FROM ops.content_revisions")).rejects.toMatchObject({ code: "42501" });
          await expect(actor.query("UPDATE ops.audit_events SET actor='system'")).rejects.toMatchObject({ code: "42501" });
          if (role === "ops_retention") await actor.query("SELECT ops.expire_admin_attempts()");
          else await expect(actor.query("SELECT ops.expire_admin_attempts()")).rejects.toMatchObject({ code: "42501" });
        }
      } finally { await actor.query("RESET ROLE"); actor.release(); }
      await restoredPool.query("GRANT SELECT ON ops.admin_grants TO ops_reader");
      await expect(restorePrivateRoles(restoredPool, migratorRole)).rejects.toThrow(/admin privilege/i);
    } finally {
      rmSync(folder, { force: true, recursive: true });
      await restoredPool.end();
    }
  }, 600_000);

  it("restores the real 0071 dump without ops, then migrates in quarantine and verifies both access boundaries", async () => {
    const sourceName = `platform_recovery_0071_${process.pid}`;
    const prior = loadMusicMigrations().filter(migration => migration.id < "0072");
    const source = await freshDatabase(sourceName);
    const migratorRole = target().username;
    const roles = ["music_runtime", "app_enrichment_worker", "app_enrichment_worker_owner",
      "app_enrichment_retention", "app_enrichment_retention_owner"];
    const loginRole = `drill_prior_runtime_${process.pid}`;
    const password = randomBytes(32).toString("base64url");
    const userId = "synthetic-restore-0071", email = "restore-0071@example.invalid";
    const handle = "river-restore", displayName = "River Studio", name = "River Owner";
    const { manifest, accountId } = await (async () => {
      try {
        const original = await migrateMusicDatabase(source, { migrations: prior, testOnlyExpectedIds: prior.map(migration => migration.id) });
        expect(original.currentId).toBe("0071_explorers_samples");
        expect((await source.query("SELECT to_regnamespace('ops') AS n")).rows[0].n).toBeNull();
        expect(await capturePrivateSchema({ query: async sql => (await source.query(sql)).rows[0].row_counts },
          original.currentId!)).toBeUndefined();
        await source.query("INSERT INTO public.auth_user (id,name,email,email_verified) VALUES ($1,$2,$3,true)",
          [userId, name, email]);
        // The real signup helper creates the owner membership and initial binding.
        // The public username is the creator handle, independent of the login name.
        const { accountId } = await ensureInitialAccount(source, userId);
        await source.query(`UPDATE public.creator_accounts SET handle=$2,display_name=$3,
          account_type='Creator',onboarding_status='complete',public_profile=true WHERE id=$1`,
          [accountId, handle, displayName]);
        const tableRowCounts = await tableCounts(source);
        expect(tableRowCounts).toMatchObject({ auth_user: 1, creator_accounts: 1, account_memberships: 1, initial_account_bindings: 1 });
        return {
          accountId,
          manifest: {
            migrationMarker: original.currentId!, journalChecksum: original.currentChecksum!,
            schemaChecksum: original.schemaChecksum!, tableRowCounts, roles, migratorRole, runtimeLoginRole: loginRole,
          },
        };
      } finally { await source.end(); }
    })();
    const globals = client("pg_dumpall", ["--globals-only", "--no-role-passwords"]);
    expect(globals.status, globals.stderr).toBe(0);
    const existingRoles = (await admin.query<{ rolname: string }>("SELECT rolname FROM pg_roles")).rows.map(row => row.rolname);
    expect(planRoleBootstrap(globals.stdout.toString("utf8"), manifest, { existingRoles }).create).toEqual([]);
    const dump = client("pg_dump", ["--format=custom", "--compress=9", "--dbname", sourceName]);
    expect(dump.status, dump.stderr).toBe(0);
    const targetName = `explorers_restore_drill_${randomBytes(4).toString("hex")}`;
    const restored = await freshDatabase(targetName);
    try {
      const restore = client("pg_restore", ["--exit-on-error", "--single-transaction", "--dbname", targetName], dump.stdout);
      expect(restore.status, restore.stderr).toBe(0);
      await repairRestoreDeparseDrift(restored);
      expect((await restored.query("SELECT to_regnamespace('ops') AS n")).rows[0].n).toBeNull();
      const before = await proveRestoredDatabase(restored, manifest);
      expect(before).toEqual({ rows: 71, currentId: "0071_explorers_samples",
        pending: ["0072_super_admin_foundation", "0073_super_admin_operations", "0074_super_admin_metrics", "0075_super_admin_auth", "0076_super_admin_workspace", "0077_super_admin_visibility", "0078_super_admin_reviews", "0079_super_admin_decisions", "0080_super_admin_moderation", "0081_super_admin_seeding", "0082_super_admin_seed_identity", "0083_super_admin_seed_content", "0084_super_admin_seed_review", "0085_super_admin_content_browsing", "0086_super_admin_content_history", "0087_super_admin_content_actions", "0088_super_admin_content_publication", "0089_super_admin_activation_sources", "0090_super_admin_first_guest_publication", "0091_super_admin_daily_growth", "0092_super_admin_support_conversations", "0093_super_admin_growth_series", "0094_super_admin_live_support_associations", "0095_super_admin_support_history", "0096_super_admin_retained_activation", "0097_super_admin_support_timeline_preview", "0098_super_admin_games_rating_actions", "0099_super_admin_requester_conversation_preview", "0100_super_admin_requester_ordering_foundation", "0101_super_admin_live_requester_positions", "0102_super_admin_requester_conversation_pagination", "0103_super_admin_content_creation", "0104_super_admin_growth_breakdowns", "0105_super_admin_founder_draft_publication", "0106_super_admin_traffic_drilldown", "0107_super_admin_support_chat", "0108_super_admin_support_delivery", "0109_super_admin_activation_funnel", "0110_super_admin_inbox_operations", "0111_super_admin_profile_corrections", "0112_instagram_connections", "0113_super_admin_hosted_seed_grants", "0114_canonical_seed_publication", "0115_profile_claim_intents", "0116_founder_seed_pilot", "0117_hosted_seed_profile_pilot"] });

      await migrateRestoredForward(url(targetName), migratorRole);
      const upgraded = await inspectMusicDatabase(restored);
      expect(upgraded.ready).toBe(true);
      expect(upgraded.currentId).toBe("0117_hosted_seed_profile_pilot");
      expect(upgraded.schemaChecksum).toMatch(/^[a-f0-9]{64}$/);
      expect(upgraded.schemaChecksum).not.toBe(manifest.schemaChecksum);
      const restoredJournal = await restored.query("SELECT schema_checksum FROM music_schema_migrations WHERE id=$1",
        [manifest.migrationMarker]);
      expect(restoredJournal.rows).toEqual([{ schema_checksum: manifest.schemaChecksum }]);
      const proof = await quarantinePrivateRestore(restored, { environment: "local", migratorRole });
      expect(proof).toMatchObject({ migrationMarker: "0117_hosted_seed_profile_pilot", keysVerified: true, unreconciled: 0 });
      await provisionMusicRuntimeLogin(restored, { loginRole, password });
      await restorePrivateRoles(restored, migratorRole);
      const runtime = new URL(url(targetName)); runtime.username = loginRole; runtime.password = password;
      await expect(verifyMusicRuntimeDatabaseConnection({ connectionString: runtime.toString(), user: loginRole } as never,
        migratorRole)).resolves.toBeUndefined();
      const creator = new pg.Pool({ connectionString: runtime.toString(), max: 1 });
      try {
        const restoredOwner = await creator.query(`SELECT current_user AS runtime_login,
          u.id AS user_id,u.name,u.email,u.email_verified,m.role,a.id AS account_id,
          a.handle,a.handle_key,a.display_name,a.account_type,a.onboarding_status,a.status,a.public_profile
          FROM public.auth_user u
          JOIN public.account_memberships m ON m.user_id=u.id
          JOIN public.creator_accounts a ON a.id=m.account_id
          JOIN public.initial_account_bindings b ON b.user_id=u.id AND b.account_id=a.id`);
        expect(restoredOwner.rows).toEqual([{
          runtime_login: loginRole, user_id: userId, name, email, email_verified: true, role: "owner", account_id: accountId,
          handle, handle_key: handle, display_name: displayName, account_type: "Creator",
          onboarding_status: "complete", status: "active", public_profile: true,
        }]);
        await expect(creator.query("SELECT * FROM ops.admin_grants")).rejects.toMatchObject({ code: "42501" });
      } finally { await creator.end(); }
    } finally {
      await restored.end();
      await admin.query(`DROP DATABASE IF EXISTS ${targetName}`);
      await admin.query(`DROP ROLE IF EXISTS ${loginRole}`);
    }
  }, 600_000);

  it("refuses to restore into a populated namespace", async () => {
    const name = `explorers_restore_drill_${"b".repeat(8)}`;
    const populated = await freshDatabase(name);
    await populated.query("CREATE TABLE squatter(id int)");
    const tables = (await populated.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public'")).rows.map(row => row.table_name);
    expect(() => assertDisposableRestoreTarget(
      { connectionString: url(name).replace(/:\d+\//, ":57421/"), containerId: "a".repeat(64), owned: true, port: 57421 },
      {}, { existingTables: tables })).toThrow(/populated/);
    await populated.end();
  }, 120_000);

  it("proves that a restore stripped of owners is wrongly owned", async () => {
    // --no-owner is what the repository's earlier dump precedents use
    // (games.integration.test.ts), and it is wrong for a recovery: the restricted-role
    // attestation checks the owner of every function (music-runtime-role.ts).
    const sourceName = `platform_recovery_noowner_${process.pid}`;
    const source = await freshDatabase(sourceName);
    await migrateMusicDatabase(source);
    await source.end();
    const dump = client("pg_dump", ["--format=custom", "--no-owner", "--dbname", sourceName]);
    expect(dump.status).toBe(0);
    const targetName = `explorers_restore_drill_${"c".repeat(8)}`;
    const target = await freshDatabase(targetName);
    expect(client("pg_restore", ["--exit-on-error", "--single-transaction", "--no-owner", "--dbname", targetName], dump.stdout).status).toBe(0);
    const owners = await target.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       JOIN pg_roles r ON r.oid=p.proowner
       WHERE n.nspname='public' AND p.proname LIKE 'app_enrichment_worker_%' AND r.rolname<>'app_enrichment_worker_owner'`);
    expect(owners.rows[0].count).toBeGreaterThan(0);
    await target.end();
  }, 600_000);

  it("migrates a restore forward as the production migrator, so the runtime attestation still passes", async () => {
    // A backup taken at an older head (the nightly 0064 dump drilled from 0066 code) is
    // owned by the production migrator, not by the drill container's login. Migrating it
    // forward as the login made 0066's new table the login's, and the runtime attestation
    // (every public table owned by the migrator) refused the drill.
    const owner = `drill_prod_migrator_${process.pid}`, login = `drill_runtime_${process.pid}`;
    await admin.query(`DROP ROLE IF EXISTS ${owner}`);
    await admin.query(`CREATE ROLE ${owner} NOLOGIN SUPERUSER`);
    const name = `explorers_restore_drill_${randomBytes(4).toString("hex")}`;
    await (await freshDatabase(name)).end();
    await admin.query(`ALTER DATABASE ${name} OWNER TO ${owner}`);
    const restored = new pg.Pool({ connectionString: url(name), max: 2 });
    restored.on("connect", connection => { connection.query(`SET ROLE ${owner}`).catch(() => undefined); });
    const prior = loadMusicMigrations().filter(migration => migration.id < "0065");
    await migrateMusicDatabase(restored, { migrations: prior, testOnlyExpectedIds: prior.map(migration => migration.id) });
    await restored.end();

    await migrateRestoredForward(url(name), owner);

    const ownerPool = new pg.Pool({ connectionString: url(name), max: 2 });
    try {
      expect((await ownerPool.query("SELECT DISTINCT r.rolname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')")).rows)
        .toEqual([{ rolname: owner }]);
      const password = createHash("sha256").update(name).digest("base64url");
      await expect(quarantinePrivateRestore(ownerPool, { environment: "local", migratorRole: owner })).resolves.toMatchObject({
        migrationMarker: "0117_hosted_seed_profile_pilot", sessionsRemaining: 0, keysVerified: true,
      });
      await provisionMusicRuntimeLogin(ownerPool, { loginRole: login, password });
      await restorePrivateRoles(ownerPool, owner);
      const runtime = new URL(url(name)); runtime.username = login; runtime.password = password;
      await expect(verifyMusicRuntimeDatabaseConnection({ connectionString: runtime.toString(), user: login } as never, owner)).resolves.toBeUndefined();
    } finally {
      await ownerPool.end();
      // Roles are cluster-wide: a leftover login stays a member of music_runtime, and every
      // later suite's provisioning refuses that reverse membership. Remove both roles here.
      await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()", [name]);
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.query(`DROP ROLE IF EXISTS ${login}`);
      await admin.query(`DROP ROLE IF EXISTS ${owner}`);
    }
  }, 600_000);
});
