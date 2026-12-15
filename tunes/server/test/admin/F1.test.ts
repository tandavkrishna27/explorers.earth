import { spawnSync } from "node:child_process";
import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { checkAdminRoute, runAdminRouteCheck } from "../../../scripts/check-super-admin-route";

const env = {
  ADMIN_ROUTE_ENV: "test",
  ADMIN_ROUTE_DATABASE_URL: "postgresql://reader:fixture-secret@127.0.0.1:55432/music_fixture",
};
const free = { current: 0, activeHolds: 0, redirectingHolds: 0 };
const unknown = { current: null, activeHolds: null, redirectingHolds: null };
const checkedAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

// Simulate only the wire result. Exercise the real validation and transaction boundary.
function inspect(rows: unknown) {
  return () => checkAdminRoute({ query: async () => ({ rows }) } as unknown as pg.PoolClient);
}

describe("F01 operator preflight", () => {
  it.each([
    [free, 0],
    [{ ...free, current: 1 }, 2],
    [{ ...free, activeHolds: 1 }, 2],
    [{ ...free, activeHolds: 1, redirectingHolds: 1 }, 2],
  ] as const)("reports only complete aggregate counts for %o", async (counts, exitCode) => {
    expect(await runAdminRouteCheck(env, inspect([counts]))).toEqual({
      exitCode, report: { environment: "test", checkedAt, ...counts },
    });
  });

  it.each([
    { rows: [] },
    { rows: [free, free] },
    { rows: [{ current: 0, activeHolds: 0 }] },
    { rows: [{ ...free, current: null }] },
    { rows: [{ ...free, activeHolds: -1 }] },
    { rows: [{ ...free, current: "0" }] },
    { rows: [{ ...free, current: 0.5 }] },
    { rows: [{ ...free, redirectingHolds: 1 }] },
    { rows: [{ ...free, id: "fixture-secret" }] },
  ])("blocks incomplete or inconsistent inventory $rows", async ({ rows }) => {
    expect(await runAdminRouteCheck(env, inspect(rows))).toEqual({
      exitCode: 1, report: { environment: "test", checkedAt, ...unknown },
    });
  });

  it.each([
    { counts: { current: 0, activeHolds: 0 } },
    { counts: { ...free, id: "fixture-secret" } },
  ])("rejects unexpected inspection data at the output boundary ($counts)", async ({ counts }) => {
    const result = await runAdminRouteCheck(env, async () => counts);
    expect(result).toEqual({ exitCode: 1, report: { environment: "test", checkedAt, ...unknown } });
  });

  it("invalidates the result if the checked-out client reports a transport error", async () => {
    // No socket opens. Model a disconnect event racing an otherwise complete result.
    const client = Object.assign(new pg.Client(), { release() {}, async query() {
      client.emit("error", new Error("fixture transport diagnostics"));
      return { rows: [free] };
    } });
    client.on("error", () => {}); // contain the event in this test even if the operator drops its listener
    const connect = vi.spyOn(pg.Pool.prototype as { connect(): Promise<pg.PoolClient> }, "connect").mockResolvedValue(client);
    try {
      expect(await runAdminRouteCheck(env)).toEqual({ exitCode: 1, report: { environment: "test", checkedAt, ...unknown } });
    } finally {
      connect.mockRestore();
    }
  });

  it("blocks a failed source without emitting raw diagnostics or target details", async () => {
    const result = await runAdminRouteCheck(env, async () => { throw new Error(env.ADMIN_ROUTE_DATABASE_URL); });
    expect(result).toEqual({ exitCode: 1, report: { environment: "test", checkedAt, ...unknown } });
  });

  it.each([
    undefined, "", "postgresql:///music_fixture", "postgresql://reader@localhost:5432/music_fixture",
    "postgresql://reader:secret@localhost:5432/", "postgresql://reader:secret@localhost/music_fixture",
    "postgresql://reader:secret@localhost:5432/music_fixture?host=elsewhere",
  ])("never fills a missing operator target from ambient connection settings (%s)", async (value) => {
    const result = await runAdminRouteCheck({
      ...env, ADMIN_ROUTE_DATABASE_URL: value, DATABASE_URL: env.ADMIN_ROUTE_DATABASE_URL, PGHOST: "localhost",
    }, inspect([free]));
    expect(result).toEqual({ exitCode: 1, report: { environment: "test", checkedAt, ...unknown } });
  });

  it("rejects an arbitrary environment label without echoing it", async () => {
    const result = await runAdminRouteCheck({ ...env, ADMIN_ROUTE_ENV: "fixture@example.invalid" }, inspect([free]));
    expect(result).toEqual({ exitCode: 1, report: { environment: null, checkedAt, ...unknown } });
  });

  it("runs as a standalone command and fails closed without an operator target", () => {
    const child = spawnSync(process.execPath, ["--import", "tsx", "scripts/check-super-admin-route.ts"], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ADMIN_ROUTE_ENV: "test" },
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    expect(child.status).toBe(1);
    expect(child.stderr).toBe("");
    expect(JSON.parse(child.stdout)).toEqual({ environment: "test", checkedAt, ...unknown });
  }, 15_000);
});
