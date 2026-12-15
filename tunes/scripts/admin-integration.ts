import { execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createLocalPrivateDirectory, createLocalPrivateFile, localMusicOsEnvironment } from "./music-local-state";
import { startC10StandalonePostgres, stopC10StandalonePostgres } from "./music-qualification-postgres";
import { runUatDatabaseTestChild } from "./music-uat-database";

const tunes = resolve(import.meta.dirname, "..");
const defaults = {
  head: () => execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: tunes, env: localMusicOsEnvironment(process.env), encoding: "utf8",
    windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"],
  }).trim(),
  start: startC10StandalonePostgres,
  stop: stopC10StandalonePostgres,
  run: runUatDatabaseTestChild,
};

class InputError extends Error {}

function checkInputs(filters: string[], env: NodeJS.ProcessEnv) {
  // Only positional filters: Vitest options could replace the integration config or global setup.
  if (!filters.length || filters.some(value => !/^(?:\.\/)?[a-z0-9_][\w./\\-]*$/i.test(value) || value.includes(".."))) {
    throw new InputError("Provide integration file or directory filters only");
  }
  // Vitest matches case-insensitive substrings. Require the entire filename to enable
  // destructive tests, even if the caller omits some or all parent directories.
  const role = "server/test/music-runtime-role.integration.test.ts";
  const migration = "server/test/migrations/music-migration.integration.test.ts";
  const paths = filters.map(filter => {
    const path = posix.normalize(filter.replaceAll("\\", "/")).toLowerCase();
    return [role, migration].find(file => file === path || file.endsWith("/" + path)) ?? path;
  });
  if (paths.some(path => path !== role && role.includes(path))) {
    throw new InputError("Select the runtime role suite by its complete filename");
  }
  const roleRequested = paths.includes(role);
  if (roleRequested && paths.some(path => path !== role && path !== migration)) {
    throw new InputError("Run destructive role and restore checks in separate fixtures");
  }
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (/^(?:(?:\w+_)?DATABASE_|DB_|PG|POSTGRES|DOCKER_|MUSIC_|GATE_PROD|PROD(?:UCTION)?_|NODE_OPTIONS)/i.test(name)
        || (/^(?:NODE_ENV|APP_ENV|ENVIRONMENT)$/i.test(name) && /^prod(?:uction)?$/i.test(value))) {
      throw new InputError("Ambient database, Docker or production authority is forbidden");
    }
  }
  // Unlike the unit configuration, the integration Vite config can load checkout credentials.
  if ([".env", ".env.local", ".env.test", ".env.test.local"].some(name => existsSync(join(tunes, name)))) {
    throw new InputError("Use a clean worktree without local environment files");
  }
  if (!env.npm_execpath || !isAbsolute(env.npm_execpath) || basename(env.npm_execpath) !== "npm-cli.js") {
    throw new InputError("Run test:admin-db through npm");
  }
  return { npm: env.npm_execpath, roleRequested };
}

async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const port = await new Promise<number>((accept, reject) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(error => error ? reject(error) : accept(address && typeof address !== "string" ? address.port : 0));
      });
    });
    if (port >= 10_240 && port !== 55_432) return port;
  }
  throw new InputError("No disposable PostgreSQL port available");
}

// C10 names its containers by the first seven characters of HEAD. Never steal another run's lock.
async function acquireLock(path: string, signal: AbortSignal) {
  const deadline = Date.now() + 300_000;
  while (true) {
    signal.throwIfAborted();
    try { await mkdir(path, { mode: 0o700 }); return; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new InputError("Another run holds the PostgreSQL fixture lock for this commit");
      await delay(200, undefined, { signal });
    }
  }
}

async function withPassword(temp: string, run: (path: string, password: string) => Promise<number>) {
  const directory = join(temp, "explorers-admin-db-" + randomBytes(16).toString("hex"));
  const file = join(directory, "password");
  if (process.platform === "win32") await createLocalPrivateDirectory(directory);
  else await mkdir(directory, { mode: 0o700 });
  try {
    const password = randomBytes(32).toString("base64url");
    if (process.platform === "win32") await createLocalPrivateFile(file, password);
    else await writeFile(file, password, { flag: "wx", mode: 0o600 });
    return await run(file, password);
  } finally {
    await rm(file, { force: true });
    await rmdir(directory);
  }
}

export async function runAdminIntegration(
  filters: string[], ambient: NodeJS.ProcessEnv = process.env, deps = defaults,
): Promise<number> {
  const { npm, roleRequested } = checkInputs(filters, ambient);
  const commit = deps.head();
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new InputError("An exact source commit is required");
  const temp = realpathSync(tmpdir());
  const lock = join(temp, "explorers-admin-db-" + commit.slice(0, 7) + ".lock");
  const controller = new AbortController();
  let locked = false;
  let child: ChildProcess | undefined;
  const interrupt = () => { controller.abort(); child?.kill(); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    await acquireLock(lock, controller.signal);
    locked = true;
    return await withPassword(temp, async (passwordFile, password) => {
      const port = await freePort();
      controller.signal.throwIfAborted();
      const cleanup = { removeAnonymousVolumes: true };
      const authority = await deps.start({ commit, port, passwordFile }, cleanup);
      try {
        controller.signal.throwIfAborted();
        if (authority.commit !== commit || deps.head() !== commit || authority.port !== port || !authority.owned) {
          throw new InputError("PostgreSQL authority does not match the source commit and port");
        }
        // music-cli.ts installs process-exit handlers on import. Use its direct npm invocation
        // pattern with the redacting child runner, leaving signal handling and cleanup here.
        const result = await deps.run({
          file: process.execPath, args: [npm, "run", "test:integration", "--", ...filters],
        }, {
          ...localMusicOsEnvironment(ambient),
          NPM_CONFIG_USERCONFIG: join(dirname(passwordFile), "user.npmrc"),
          NPM_CONFIG_GLOBALCONFIG: join(dirname(passwordFile), "global.npmrc"),
          MUSIC_C10_STANDALONE_POSTGRES_ACK: "C10_LABELED_LOCAL_PG15",
          MUSIC_C10_STANDALONE_POSTGRES_PORT: String(authority.port),
          MUSIC_C10_STANDALONE_POSTGRES_CONTAINER_ID: authority.containerId,
          MUSIC_C10_STANDALONE_POSTGRES_COMMIT: authority.commit,
          MUSIC_C3_POSTGRES_TEST: "1",
          ...(roleRequested ? { MUSIC_C5_POSTGRES_TEST: "1" } : {}),
          DATABASE_URL_TEST: "postgresql://music_migrator:" + password + "@127.0.0.1:" + authority.port + "/music_fixture",
        }, { setChild: active => { child = active; } });
        if (deps.head() !== commit) throw new InputError("Source commit changed during integration");
        return controller.signal.aborted ? 130 : result.exitCode;
      } finally {
        await deps.stop(authority, cleanup);
      }
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    if (locked) await rmdir(lock);
  }
}

// These suites have different explicit opt-ins. Do not forward the flags
// to arbitrary filters or accept environment-provided database targets.
export function runGuestVisibilityTests(ambient: NodeJS.ProcessEnv=process.env, deps=defaults) {
  const files = [
    "server/test/admin/S5.integration.test.ts",
    "server/test/admin/S6.integration.test.ts",
    "server/test/explorers/personSuppression.integration.test.ts",
    "server/test/explorers-analytics-events.integration.test.ts",
    "server/test/explorers-analytics-owner-read.integration.test.ts",
    "server/test/explorers-media.integration.test.ts",
    "server/test/explorers-media-cover.integration.test.ts",
    "server/test/explorers-search.integration.test.ts",
    "server/test/explorers-public-content.integration.test.ts",
    "server/test/explorers-recommendations.integration.test.ts",
    "server/test/explorers-recommendation-api.integration.test.ts",
    "server/test/explorers/collectionCoverVisibility.integration.test.ts",
    "server/test/explorers/guideMediaVisibility.integration.test.ts",
    "server/test/explorers/recommendation-media-batch.integration.test.ts",
    "server/test/explorers/publicVisibility.integration.test.ts",
    "server/test/explorers/publicAccountIdLeak.integration.test.ts",
    "server/test/explorers/apps.integration.test.ts",
    "server/test/explorers/guides.integration.test.ts",
    "server/test/explorers/places.integration.test.ts",
    "server/test/explorers/people.integration.test.ts",
    "server/test/explorers/products.integration.test.ts",
    "server/test/explorers/listLinks.integration.test.ts",
    "server/test/explorers/publicPeopleSector.integration.test.ts",
    "server/test/explorers/samples.integration.test.ts",
    "server/test/movies-public-gateway.integration.test.ts",
    "server/test/games-public-gateway.integration.test.ts",
    "server/test/books-public-gateway.integration.test.ts",
  ];
  return runAdminIntegration(files,ambient,{
    ...deps,
    run:(command,environment,options)=>deps.run(command,{
      ...environment, MUSIC_C5_POSTGRES_TEST:"1", MUSIC_C6_POSTGRES_TEST:"1", EXPLORERS_T3_POSTGRES_TEST:"1",
    },options),
  });
}

// Keep the manual switch outside the filtered child environment. Standard
// integration and CI runs cannot open a visible browser via ambient values.
export function runFounderWalkthrough(ambient:NodeJS.ProcessEnv=process.env,deps=defaults,
  mode:"interactive"|"combined"="interactive"){
  const fixture=mode==="combined"?"server/test/uat/combined.integration.test.ts":"server/test/uat/interactive.integration.test.ts";
  return runAdminIntegration([fixture],ambient,{
    ...deps,
    run:(command,environment,options)=>deps.run(command,{...environment,EE_ADMIN_WALKTHROUGH:mode},options),
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const result = args.length===1 && args[0]==="--walkthrough" ? runFounderWalkthrough()
    : args.length===1 && args[0]==="--combined" ? runFounderWalkthrough(process.env,defaults,"combined")
    : args.length===1 && args[0]==="--visibility" ? runGuestVisibilityTests() : runAdminIntegration(args);
  result.then(code => { process.exitCode = code; }).catch(error => {
    console.error(error instanceof InputError ? error.message
      : "Admin integration failed. Check the local Docker context, postgres:15-alpine image and C10 cleanup.");
    process.exitCode = 1;
  });
}
