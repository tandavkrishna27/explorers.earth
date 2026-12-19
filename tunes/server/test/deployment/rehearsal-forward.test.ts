import { readdirSync, readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { planForward } from "../../../../deploy/rehearsal/forward-probe.mjs";
import { adminTables, expectedAdminFingerprint } from "../../../deployment/admin-schema.mjs";
import {
  DEPLOYABLE_MUSIC_MIGRATION_MARKERS as deployable,
  EXPECTED_MUSIC_MIGRATION_CHAIN as chain,
  EXPECTED_MUSIC_MIGRATION_ID as current,
} from "../../../shared/music-migration-contract";

const source = {
  contract: readFileSync("shared/music-migration-contract.ts", "utf8"),
  schema: readFileSync("deployment/admin-schema.mjs", "utf8"),
  compose: readFileSync("../deploy/production.compose.yml", "utf8"),
  migrations: readdirSync("migrations").filter(name => /^[0-9]{4}_.*\.sql$/.test(name)).sort(),
};
const next = String(Number(current.slice(0, 4)) + 1).padStart(4, "0") + "_rehearsal_forward_probe";

// Load the generated modules exactly as the consumers do, without writing a deployment context.
function loadModule(js: string) {
  const url = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
  return import(/* @vite-ignore */ url);
}

describe("rehearsal forward probe", () => {
  it("adds one inert journal entry and updates the rehearsal compose marker", () => {
    const plan = planForward(source);
    expect(plan).toMatchObject({ current, next, count: chain.length, sql: "SELECT 1;\n" });
    expect(plan.compose).toBe(source.compose.replace(current, next));
  });

  it("appends the probe after the current head in both marker arrays", async () => {
    const { code } = transformSync(planForward(source).contract, { loader: "ts", format: "esm", target: "node24" });
    const result = await loadModule(code);
    expect(result.EXPECTED_MUSIC_MIGRATION_ID).toBe(next);
    expect(result.EXPECTED_MUSIC_MIGRATION_CHAIN).toEqual([...chain, next]);
    expect(result.DEPLOYABLE_MUSIC_MIGRATION_MARKERS).toEqual([...deployable, next]);
    expect(result.musicMigrationMarkerRank(next)).toBe(deployable.length);
  });

  it("retains every historical schema and uses the approved current fingerprint for the no-op", async () => {
    const result = await loadModule(planForward(source).schema);
    expect(expectedAdminFingerprint(current)).toMatch(/^[0-9a-f]{64}$/);
    for (const marker of chain) {
      expect(result.adminTables(marker)).toEqual(adminTables(marker));
      expect(result.expectedAdminFingerprint(marker)).toBe(expectedAdminFingerprint(marker));
    }
    expect(result.adminTables(next)).toEqual(adminTables(current));
    expect(result.expectedAdminFingerprint(next)).toBe(expectedAdminFingerprint(current));
  });

  it("refuses a stale compose marker", () => {
    const compose = source.compose.replace(current, chain.at(-2)!);
    expect(() => planForward({ ...source, compose })).toThrow();
  });

  it.each([
    ["missing head", source.migrations.slice(0, -1)],
    ["mismatched journal entry", source.migrations.map(name => name === current + ".sql" ? current + "_drift.sql" : name)],
    ["renamed historical entry", source.migrations.map((name, index) => index === 1 ? "0002_drift.sql" : name)],
    ["duplicate number", [...source.migrations, current + "_duplicate.sql"]],
    ["duplicate journal entry", source.migrations.map((name, index) => index === 2 ? source.migrations[1] : name)],
  ] as const)("refuses a %s", (_, migrations) => {
    expect(() => planForward({ ...source, migrations })).toThrow();
  });

  it("refuses a missing current schema entry", () => {
    const schema = source.schema.split("\n").filter(line => !line.includes(current)).join("\n");
    expect(() => planForward({ ...source, schema })).toThrow();
  });

  it.each(["EXPECTED_MUSIC_MIGRATION_CHAIN", "DEPLOYABLE_MUSIC_MIGRATION_MARKERS"])("requires %s", name => {
    const contract = source.contract.replace(new RegExp("export const " + name + " = \\[[\\s\\S]*?\\] as const;"), "");
    expect(() => planForward({ ...source, contract })).toThrow();
  });

  it("refuses a second probe even when its inputs agree on the first probe", () => {
    const { contract, schema, compose } = planForward(source);
    const migrations = [...source.migrations, next + ".sql"];
    expect(() => planForward({ contract, schema, compose, migrations })).toThrow();
  });
});
