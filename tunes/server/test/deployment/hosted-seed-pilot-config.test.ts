import { describe, expect, it, vi } from "vitest";
import { resolveHostedSeedProfileConnection, startHostedSeedProfilePilot } from "../../config/hostedSeedProfilePilot";

const password = Buffer.alloc(32, 8).toString("base64url");
const env = {
  EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED: "true",
  EXPLORERS_DEPLOYMENT_TIER: "production",
  MUSIC_MODE: "live",
  MUSIC_DATABASE_HOST: "postgres",
  MUSIC_DATABASE_PORT: "5432",
  MUSIC_DATABASE_NAME: "explorers",
};

describe("canonical hosted seed pilot startup", () => {
  it("pins the production database and uses only the hosted seed login", () => {
    const connection = new URL(resolveHostedSeedProfileConnection(env, password)!);
    expect([connection.username, connection.hostname, connection.port, connection.pathname])
      .toEqual(["ops_seed_mcp_login", "postgres", "5432", "/explorers"]);
    expect(connection.password).toBe(password);
  });

  it.each([
    { EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED: undefined },
    { EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED: "false" },
    { EXPLORERS_MAINTENANCE_PAUSED: "RESTORE_IN_PROGRESS" },
    { EXPLORERS_DEPLOYMENT_TIER: "test" },
    { MUSIC_MODE: "fixture" },
    { MUSIC_DATABASE_HOST: "other-host" },
    { MUSIC_DATABASE_PORT: "9999" },
    { MUSIC_DATABASE_NAME: "other?foo=bar" },
  ])("refuses unsafe or absent configuration %j", overrides => {
    expect(resolveHostedSeedProfileConnection({ ...env, ...overrides }, password)).toBeNull();
  });

  it("keeps normal startup independent when the pilot is disabled or its private file is missing", async () => {
    await expect(startHostedSeedProfilePilot({})).resolves.toBeUndefined();
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(startHostedSeedProfilePilot(env)).resolves.toBeUndefined();
      expect(report).toHaveBeenCalledOnce();
    } finally {
      report.mockRestore();
    }
  });
});
