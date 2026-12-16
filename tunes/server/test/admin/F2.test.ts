import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { inventoryRuntimeTables, validatePrivateInventory } from "../../../scripts/inventory-runtime-tables";
import { EXPECTED_MUSIC_MIGRATION_ID } from "../../../shared/music-migration-contract";

describe("F2 private inventory", () => {
  it("only skips registered journal entries from before the private schema", async () => {
    const { requireAdminSchema } = await import("../../db/adminSchema");
    const client = { query: () => { throw new Error("unexpected catalog access"); } };
    await expect(requireAdminSchema(client, "0071_explorers_samples")).resolves.toBeUndefined();
    for (const marker of ["0075_unregistered", "0076_unregistered", "0070_unknown"]) {
      await expect(requireAdminSchema(client, marker)).rejects.toThrow(/unrecognized private schema/);
    }
  });
  it("preserves the creator inventory and discovers quoted ops names and same-named tables", () => {
    const root = mkdtempSync(resolve(tmpdir(), "ops-manifest-"));
    try {
      for (const d of ["migrations", "server"]) mkdirSync(resolve(root, "tunes", d), { recursive: true });
      writeFileSync(resolve(root, "tunes/migrations/0001_inventory.sql"),
        'CREATE TABLE public.users(id uuid); CREATE TABLE "ops"."users" (id uuid); CREATE TABLE ops."requests"(id uuid);');
      writeFileSync(resolve(root, "tunes/server/usage.ts"),
        'db.query(\'SELECT * FROM "ops"."users" JOIN public.users ON true JOIN ops.requests ON true WHERE ARRAY[1] IS DISTINCT FROM ARRAY[2]\'); db.query("SELECT * FROM ops.read_records()");');
      const data = inventoryRuntimeTables(root);
      expect(data.applicationTables).toEqual(["users"]);
      expect(data.privateMigrationTables).toEqual(["ops.requests", "ops.users"]);
      expect(data.privateSqlTables).toEqual(data.privateMigrationTables);
      expect(() => validatePrivateInventory(data, ["users", "requests"])).not.toThrow();
      expect(() => validatePrivateInventory(data, ["users"])).toThrow(/private inventory/);
      expect(() => validatePrivateInventory(data, ["users", "requests", "extra"])).toThrow(/private inventory/);
      expect(() => validatePrivateInventory({ ...data, privateSqlTables: ["ops.untracked"] }, ["users", "requests"])).toThrow(/private inventory/);
    } finally { rmSync(root, {recursive: true, force: true}); }
  });
  it("pins 41 private tables separately from 107 creator tables", async () => {
    expect(EXPECTED_MUSIC_MIGRATION_ID).toBe("0102_super_admin_requester_conversation_pagination");
    const { adminTables } = await import("../../../deployment/admin-schema.mjs");
    const data = inventoryRuntimeTables(resolve(import.meta.dirname, "../../../.."));
    expect(data.applicationTables.some(name => name === "ops" || name.startsWith("ops."))).toBe(false);
    expect(adminTables(EXPECTED_MUSIC_MIGRATION_ID)).toHaveLength(41);
    expect(adminTables("0085_super_admin_content_browsing")).toHaveLength(34);
    expect(adminTables("0071_explorers_samples")).toEqual([]);
    validatePrivateInventory(data, adminTables(EXPECTED_MUSIC_MIGRATION_ID));
  });
});
