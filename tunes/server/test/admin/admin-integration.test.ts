import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { runAdminIntegration, runFounderWalkthrough, runGuestVisibilityTests } from "../../../scripts/admin-integration";
import type { OwnedC10StandalonePostgresAuthority } from "../../../scripts/music-qualification-postgres";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

const environment = {
  npm_execpath: resolve("npm with spaces", "npm-cli.js"),
  SESSION_SECRET: "unrelated-secret",
  GITHUB_TOKEN: "unrelated-token",
};
const filters = ["server/test/admin", "server/test/explorers-account-provision.integration.test.ts"];

function fixture() {
  const commit = randomBytes(20).toString("hex");
  const starts: { commit: string; port: number; passwordFile: string }[] = [];
  const stops: OwnedC10StandalonePostgresAuthority[] = [];
  const children: { file: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const dependencies = {
    head: () => commit,
    async start(input: typeof starts[number]): Promise<OwnedC10StandalonePostgresAuthority> {
      starts.push(input);
      return {
        port: input.port, commit, containerId: "b".repeat(64), owned: true,
        imageId: "sha256:" + "c".repeat(64), contextHost: "unix:///var/run/docker.sock",
      };
    },
    async stop(authority: OwnedC10StandalonePostgresAuthority) { stops.push(authority); },
    async run({ file, args }: { file: string; args: string[] }, env: NodeJS.ProcessEnv) {
      children.push({ file, args, env });
      return { exitCode: 17, signal: null };
    },
  };
  return { commit, starts, stops, children, dependencies };
}

describe("isolated admin PostgreSQL runner", () => {
  it("confines category-only fixture flags to a fixed guest visibility run",async()=>{
    const {children,dependencies,stops}=fixture();
    await runGuestVisibilityTests(environment,dependencies);
    expect(children[0].args.slice(4)).toEqual(expect.arrayContaining([
      "server/test/admin/S5.integration.test.ts","server/test/explorers/publicPeopleSector.integration.test.ts",
      "server/test/explorers/places.integration.test.ts","server/test/games-public-gateway.integration.test.ts",
    ]));
    expect(children[0].args.join(" ")).not.toMatch(/role\.integration|migration\.integration|interactive/);
    expect(children[0].env).toMatchObject({MUSIC_C5_POSTGRES_TEST:"1",MUSIC_C6_POSTGRES_TEST:"1",EXPLORERS_T3_POSTGRES_TEST:"1"});
    expect(children[0].env.EE_ADMIN_WALKTHROUGH).toBeUndefined();
    expect(stops).toHaveLength(1);
  });
  it("confines visible walkthroughs to one approved fixture and never inherits the manual switch in CI",async()=>{
    const {children,dependencies,stops}=fixture();
    const ambient={...environment,EE_ADMIN_WALKTHROUGH:"interactive"};
    await runAdminIntegration(filters,ambient,dependencies);
    expect(children[0].env.EE_ADMIN_WALKTHROUGH).toBeUndefined();
    await runFounderWalkthrough(ambient,dependencies);
    expect(children[1].env.EE_ADMIN_WALKTHROUGH).toBe("interactive");
    expect(children[1].env.SESSION_SECRET).toBeUndefined();
    expect(children[1].args.slice(1)).toEqual(["run","test:integration","--","server/test/uat/interactive.integration.test.ts"]);
    expect(stops).toHaveLength(2);
    await expect(runFounderWalkthrough({...ambient,DATABASE_URL:"not-allowed"},dependencies)).rejects.toThrow(/ambient/i);
    expect(children).toHaveLength(2);
  });
  it("confines the combined walkthrough to its own disposable fixture",async()=>{
    const {children,dependencies,stops}=fixture();
    const ambient={...environment,EE_ADMIN_WALKTHROUGH:"combined"};
    await runAdminIntegration(filters,ambient,dependencies);
    expect(children[0].env.EE_ADMIN_WALKTHROUGH).toBeUndefined();
    await runFounderWalkthrough(ambient,dependencies,"combined");
    expect(children[1].env.EE_ADMIN_WALKTHROUGH).toBe("combined");
    expect(children[1].args.slice(1)).toEqual(["run","test:integration","--","server/test/uat/combined.integration.test.ts"]);
    expect(stops).toHaveLength(2);
    await expect(runFounderWalkthrough({...ambient,DATABASE_URL:"not-allowed"},dependencies,"combined")).rejects.toThrow(/ambient/i);
    expect(children).toHaveLength(2);
  });
  it("passes file filters directly to npm with only the fresh C10 target and preserves a failing exit code", async () => {
    const { commit, starts, stops, children, dependencies } = fixture();
    const parentTarget = process.env.DATABASE_URL_TEST;
    const code = await runAdminIntegration(filters, environment, {
      ...dependencies,
      async run(command, env) {
        const { passwordFile, port } = starts[0];
        const { DATABASE_URL_TEST, ...flags } = env;
        const target = validateIntegrationDatabaseTarget(DATABASE_URL_TEST!, env);
        expect(/^[A-Za-z0-9_-]{43}$/.test(target.password)).toBe(true);
        expect(target.password === readFileSync(passwordFile, "utf8")).toBe(true);
        if (process.platform !== "win32") expect(statSync(passwordFile).mode & 0o077).toBe(0);
        expect(target.port).toBe(String(port));
        expect(flags).toMatchObject({
          MUSIC_C3_POSTGRES_TEST: "1",
          MUSIC_C10_STANDALONE_POSTGRES_ACK: "C10_LABELED_LOCAL_PG15",
          MUSIC_C10_STANDALONE_POSTGRES_COMMIT: commit,
          MUSIC_C10_STANDALONE_POSTGRES_CONTAINER_ID: "b".repeat(64),
          MUSIC_C10_STANDALONE_POSTGRES_PORT: String(port),
        });
        expect(env.MUSIC_C5_POSTGRES_TEST).toBeUndefined();
        expect(env.SESSION_SECRET).toBeUndefined();
        expect(env.GITHUB_TOKEN).toBeUndefined();
        expect(process.env.DATABASE_URL_TEST).toBe(parentTarget);
        return dependencies.run(command, env);
      },
    });
    expect(code).toBe(17);
    expect(starts[0].commit).toBe(commit);
    expect(stops).toMatchObject([{ commit, port: starts[0].port, containerId: "b".repeat(64) }]);
    expect(children[0].file).toBe(process.execPath);
    expect(children[0].args).toEqual([environment.npm_execpath, "run", "test:integration", "--", ...filters]);
    expect(existsSync(dirname(starts[0].passwordFile))).toBe(false);
  }, 120_000);

  it.each([
    "ADMIN_ROUTE_DATABASE_URL", "DATABASE_URL", "Database_Url_Test", "PGHOST", "PGPASSWORD", "MUSIC_DATABASE_HOST", "PROD_DB_PASSWORD_FILE",
    "MUSIC_C10_STANDALONE_POSTGRES_ACK", "music_uat_database_port", "MUSIC_C3_POSTGRES_TEST",
    "DOCKER_CONTEXT", "DOCKER_HOST", "GATE_PROD", "MUSIC_DEPLOY_PRODUCTION", "MUSIC_DEPLOY_PROD", "NODE_ENV",
  ])("refuses inherited %s before starting Docker", async (name) => {
    const { dependencies, starts } = fixture();
    await expect(runAdminIntegration(filters, { ...environment, [name]: "production" }, dependencies))
      .rejects.toThrow(/ambient/i);
    expect(starts).toHaveLength(0);
  });

  it("refuses mixed UAT and C10 authorities", async () => {
    const { dependencies, starts } = fixture();
    await expect(runAdminIntegration(filters, {
      ...environment, MUSIC_UAT_DATABASE_NAME: "music_fixture", MUSIC_C10_STANDALONE_POSTGRES_COMMIT: "a".repeat(40),
    }, dependencies)).rejects.toThrow(/ambient/i);
    expect(starts).toHaveLength(0);
  });

  it.each(["--config", "--no-globalSetup", "../other", "server/test/admin&echo", "server/test/admin;echo"])
  ("refuses a non-file filter %s before acquiring a database", async (filter) => {
    const { dependencies, starts } = fixture();
    await expect(runAdminIntegration([...filters, filter], environment, dependencies)).rejects.toThrow(/filter/i);
    expect(starts).toHaveLength(0);
  });

  it("rejects authority from another commit, releases only what it acquired and never launches tests", async () => {
    const { dependencies, starts, stops, children } = fixture();
    const other = "d".repeat(40);
    await expect(runAdminIntegration(filters, environment, {
      ...dependencies,
      start: async input => ({ ...await dependencies.start(input), commit: other }),
    })).rejects.toThrow(/commit/i);
    expect(children).toHaveLength(0);
    expect(stops).toMatchObject([{ commit: other }]);
    expect(existsSync(starts[0].passwordFile)).toBe(false);
  }, 120_000);

  it("rejects a successful result if HEAD changed during the run", async () => {
    const { dependencies, starts, stops } = fixture();
    let head = dependencies.head();
    await expect(runAdminIntegration(filters, environment, {
      ...dependencies,
      head: () => head,
      run: async () => {
        head = "e".repeat(40);
        return { exitCode: 0, signal: null };
      },
    })).rejects.toThrow(/commit/i);
    expect(stops).toHaveLength(1);
    expect(existsSync(starts[0].passwordFile)).toBe(false);
  }, 120_000);

  it.each([
    ["server/test/music-runtime-role.integration.test.ts"],
    ["music-runtime-role.integration.test.ts"],
    ["test/music-runtime-role.integration.test.ts", "migrations/music-migration.integration.test.ts"],
    ["test\\MUSIC-RUNTIME-ROLE.integration.test.ts", "music-migration.integration.test.ts"],
  ])("enables the role checks for the explicit file filter %s", async (...paths) => {
    const { dependencies, children } = fixture();
    await runAdminIntegration(paths, environment, dependencies);
    expect(children[0].env.MUSIC_C5_POSTGRES_TEST).toBe("1");
    expect(children[0].args.slice(4)).toEqual(paths);
  }, 120_000);

  it.each(["server/test/music-runtime-role.integration.test.ts", "music-runtime-role.integration.test.ts"])
  ("keeps role filter %s and recovery checks in separate fixtures", async role => {
    const { dependencies, starts } = fixture();
    await expect(runAdminIntegration([role, "server/test/explorers/platform-recovery.integration.test.ts"],
      environment, dependencies)).rejects.toThrow(/separate/i);
    expect(starts).toHaveLength(0);
  });

  it.each(["music-runtime-role", "server/test", "runtime-role.integration"])
  ("rejects partial role filter %s instead of silently skipping the role suite", async path => {
    const { dependencies, starts } = fixture();
    await expect(runAdminIntegration([path], environment, dependencies)).rejects.toThrow(/role/i);
    expect(starts).toHaveLength(0);
  });

  it("serializes simultaneous runs at the same HEAD and generates a new password on each run", async () => {
    const { dependencies, starts } = fixture();
    const events: string[] = [];
    const passwords = new Set<string>();
    const launch = () => runAdminIntegration(filters, environment, {
      ...dependencies,
      start: async input => {
        events.push("start");
        passwords.add(readFileSync(input.passwordFile, "utf8"));
        return dependencies.start(input);
      },
      run: async () => {
        await delay(100);
        return { exitCode: 0, signal: null };
      },
      stop: async () => { events.push("stop"); },
    });
    expect(await Promise.all([launch(), launch()])).toEqual([0, 0]);
    expect(events).toEqual(["start", "stop", "start", "stop"]);
    expect(passwords.size).toBe(2);
    expect(starts.every(({ passwordFile }) => !existsSync(passwordFile))).toBe(true);
  }, 120_000);

  it("opts into removing its anonymous volumes on startup failure and on normal stop", async () => {
    const { dependencies } = fixture();
    const requests: (boolean | undefined)[] = [];
    await runAdminIntegration(filters, environment, {
      ...dependencies,
      start: async (input, options) => {
        requests.push(options?.removeAnonymousVolumes);
        return dependencies.start(input);
      },
      stop: async (authority, options) => {
        requests.push(options?.removeAnonymousVolumes);
        await dependencies.stop(authority);
      },
    });
    expect(requests).toEqual([true, true]);
  }, 120_000);

  it.each(["start", "run", "stop"] as const)("removes the generated password even if %s throws", async (step) => {
    const { dependencies, starts, stops } = fixture();
    const fail = () => { throw new Error("controlled failure"); };
    await expect(runAdminIntegration(filters, environment, {
      ...dependencies,
      start: async input => {
        const authority = await dependencies.start(input);
        return step === "start" ? fail() : authority;
      },
      run: step === "run" ? fail : dependencies.run,
      stop: async authority => {
        await dependencies.stop(authority);
        if (step === "stop") fail();
      },
    })).rejects.toThrow("controlled failure");
    expect(stops).toHaveLength(step === "start" ? 0 : 1);
    expect(existsSync(dirname(starts[0].passwordFile))).toBe(false);
  }, 120_000);
});
