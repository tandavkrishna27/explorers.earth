import type { PoolClient } from "pg";
import { EXPECTED_MUSIC_MIGRATION_CHAIN } from "../../shared/music-migration-contract";
import { ADMIN_SCHEMA_QUERY, adminFingerprint, adminTables, expectedAdminFingerprint } from "../../deployment/admin-schema.mjs";

export type AdminSchemaInspection = { ready: boolean; drift: string[] };

export async function inspectAdminSchema(client: Pick<PoolClient, "query">, through: string): Promise<AdminSchemaInspection> {
  const expected = expectedAdminFingerprint(through);
  if (!expected) return { ready: false, drift: ["unrecognized private schema version"] };
  const { rows } = await client.query<{admin_projection: unknown[][]}>(ADMIN_SCHEMA_QUERY);
  const projection = rows[0]?.admin_projection;
  if (rows.length !== 1 || !Array.isArray(projection) || !projection.length) {
    return { ready: false, drift: ["missing private schema"] };
  }
  const actualTables = projection.filter(([tag,,kind]) => tag === "relation" && kind === "r")
    .map(([,name]) => name).sort();
  const drift: string[] = [];
  if (JSON.stringify(actualTables) !== JSON.stringify(adminTables(through))) drift.push("table inventory");
  if (adminFingerprint(projection) !== expected) drift.push("catalog fingerprint");
  return {ready: drift.length === 0, drift};
}

export async function requireAdminSchema(client: Pick<PoolClient, "query">, through: string): Promise<void> {
  // Only the known public-only prefix predates private catalog verification.
  if (through < "0072" && EXPECTED_MUSIC_MIGRATION_CHAIN.some(id => id === through)) return;
  const result = await inspectAdminSchema(client, through);
  if (!result.ready) throw new Error(`private schema drift after ${through}: ${result.drift.join(", ")}`);
}
