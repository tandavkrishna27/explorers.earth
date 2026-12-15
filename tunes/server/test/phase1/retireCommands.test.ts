import { beforeEach, expect, it, vi } from "vitest";
import { retireCommandBatch } from "../../../scripts/retire-phase1-commands";

const db = vi.hoisted(() => ({
  query: vi.fn(), end: vi.fn(), readSecret: vi.fn(), ready: vi.fn(), authority: vi.fn(),
}));
vi.mock("pg", () => ({ default: { Pool: class { query = db.query; end = db.end; } } }));
vi.mock("../../config/secure-music-secret-file", () => ({ readSecureMusicSecretFile: db.readSecret }));
vi.mock("../../db/readiness", () => ({ checkMusicDatabaseReadiness: db.ready }));
vi.mock("../../db/music-runtime-role", () => ({ assertMusicMigratorAuthority: db.authority }));

const env = {
  MUSIC_DATABASE_HOST: "localhost", MUSIC_DATABASE_NAME: "fixture", MUSIC_DATABASE_USER: "fixture_owner",
  MUSIC_DATABASE_PASSWORD_FILE: "/unused", MUSIC_RUNTIME_DATABASE_USER: "fixture_runtime",
};
beforeEach(() => {
  vi.resetAllMocks();
  db.readSecret.mockResolvedValue(Buffer.alloc(32).toString("base64url"));
  db.ready.mockResolvedValue({ ready: true });
  db.end.mockResolvedValue(undefined);
});

it("checks restore admission, explicit invocation and principal before accessing credentials", async () => {
  await expect(retireCommandBatch(["--apply"], {...env, EXPLORERS_DEPLOYMENT_TIER:"production"}))
    .rejects.toThrow(/EXPLORERS_MAINTENANCE_PAUSED/);
  for (const pause of ["RESTORE_IN_PROGRESS", "1", ""]) {
    await expect(retireCommandBatch(["--apply"], { ...env, EXPLORERS_MAINTENANCE_PAUSED: pause })).rejects.toThrow();
  }
  for (const args of [[], ["--apply", "2000"], ["--force"]]) {
    await expect(retireCommandBatch(args, env)).rejects.toThrow(/Usage/);
  }
  await expect(retireCommandBatch(["--apply"], { ...env, MUSIC_DATABASE_USER: env.MUSIC_RUNTIME_DATABASE_USER }))
    .rejects.toThrow(/runtime/);
  expect(db.readSecret).not.toHaveBeenCalled();
  expect(db.query).not.toHaveBeenCalled();
});

it("refuses failed authority or stale schema before calling the retirement function", async () => {
  db.authority.mockRejectedValueOnce(Error("wrong principal"));
  await expect(retireCommandBatch(["--apply"], env)).rejects.toThrow(/principal/);
  db.ready.mockResolvedValueOnce({ ready: false });
  await expect(retireCommandBatch(["--apply"], env)).rejects.toThrow(/ready/);
  expect(db.query).not.toHaveBeenCalled();
  expect(db.end).toHaveBeenCalledTimes(2);
});

it("requires an owner match on the mutation and closes the pool when no row matches", async () => {
  db.query.mockResolvedValue({ rows: [] });
  await expect(retireCommandBatch(["--apply"], env)).rejects.toThrow(/owner/);
  expect(db.end).toHaveBeenCalledOnce();
});

it("closes the pool after a statement failure without automatically retrying", async () => {
  db.query.mockRejectedValueOnce(Error("statement timeout"));
  await expect(retireCommandBatch(["--apply"], env)).rejects.toThrow(/timeout/);
  expect(db.query).toHaveBeenCalledOnce();
  expect(db.end).toHaveBeenCalledOnce();
});

it("retires at most one bounded batch and returns only the count even on a full batch", async () => {
  db.query.mockResolvedValue({ rows: [{ retired: 1000 }] });
  expect(await retireCommandBatch(["--apply"], env)).toEqual({ retired: 1000 });
  expect(db.authority).toHaveBeenCalledWith(expect.anything(), { runtimeLoginRole: "fixture_runtime" });
  expect(db.query).toHaveBeenCalledOnce();
  const [sql, params] = db.query.mock.calls[0];
  expect(sql).toContain("public.retire_phase1_commands(1000)");
  expect(sql).toContain("current_user = session_user");
  expect(sql).toContain("relowner");
  expect(sql).toContain("proowner");
  expect(params).toEqual(["fixture_owner", "fixture"]);
  expect(db.end).toHaveBeenCalledOnce();
});
