import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import pg from "pg";
import { expect, it, vi } from "vitest";
import { planForward } from "../../../../deploy/rehearsal/forward-probe.mjs";
import * as schema from "../../../deployment/admin-schema.mjs";
import { createMigrationDefinition, loadMusicMigrations, migrateMusicDatabase, verifyMusicDatabase } from "../../db/migrate";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

function loadModule(js: string) {
  const url = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
  return import(/* @vite-ignore */ url);
}

it("Q1 applies the rehearsal probe and the prior release refuses the future journal without changing it", async () => {
  const migrations = loadMusicMigrations();
  const plan = planForward({
    contract: readFileSync("shared/music-migration-contract.ts", "utf8"),
    schema: readFileSync("deployment/admin-schema.mjs", "utf8"),
    compose: readFileSync("../deploy/production.compose.yml", "utf8"),
    migrations: migrations.map(m => m.id + ".sql"),
  });
  const contract = await loadModule(stripTypeScriptTypes(plan.contract));
  const manifest = await loadModule(plan.schema);
  const probe = createMigrationDefinition(plan.next, plan.sql);
  const forward = {
    migrations: [...migrations, probe],
    testOnlyExpectedIds: contract.EXPECTED_MUSIC_MIGRATION_CHAIN,
  };

  const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
  const name = "ops_q1_" + randomUUID().replaceAll("-", "");
  const cluster = new pg.Client({ connectionString: target.href });
  await cluster.connect();
  try {
    await cluster.query("CREATE DATABASE " + name + " TEMPLATE template0");
    target.pathname = "/" + name;
    const pool = new pg.Pool({ connectionString: target.href, max: 1 });
    const journal = async () => (await pool.query(
      "SELECT id, checksum, schema_checksum, applied_at::text FROM public.music_schema_migrations ORDER BY id",
    )).rows;
    try {
      const prior = await migrateMusicDatabase(pool);
      expect(prior.currentId).toBe(plan.current);
      const original = await journal();
      expect(original).toHaveLength(plan.count);
      const { adminTables, expectedAdminFingerprint } = schema;
      expect(expectedAdminFingerprint(plan.next)).toBeUndefined();
      try {
        // Supply only the forward release's extra entry. The migrator still validates
        // the real PostgreSQL catalog against the reviewed fingerprint at every step.
        vi.spyOn(schema, "adminTables").mockImplementation(id =>
          id === plan.next ? manifest.adminTables(id) : adminTables(id));
        vi.spyOn(schema, "expectedAdminFingerprint").mockImplementation(id =>
          id === plan.next ? manifest.expectedAdminFingerprint(id) : expectedAdminFingerprint(id));
        expect(await migrateMusicDatabase(pool, forward)).toMatchObject({
          ready: true, appliedIds: [plan.next], currentId: plan.next, currentChecksum: probe.checksum,
          schemaChecksum: prior.schemaChecksum,
        });
        expect((await verifyMusicDatabase(pool, forward)).currentId).toBe(plan.next);
      } finally {
        vi.restoreAllMocks();
      }
      expect(schema.expectedAdminFingerprint(plan.next)).toBeUndefined();
      const advanced = await journal();
      expect(advanced).toEqual([...original, expect.objectContaining({
        id: plan.next, checksum: probe.checksum, schema_checksum: prior.schemaChecksum,
      })]);

      // Exercise both original entry points with no test overrides or extended manifest.
      for (const run of [verifyMusicDatabase, migrateMusicDatabase]) {
        await expect(run(pool)).rejects.toThrow(/^unknown future migration in journal$/);
        expect(await journal()).toEqual(advanced);
      }
    } finally {
      await pool.end();
      await cluster.query("DROP DATABASE " + name);
    }
  } finally {
    await cluster.end();
  }
}, 120_000);
