import { createHostedSeedProfilePilot } from "../mcp/hostedSeedGrantStore";
import { readSecureMusicSecretFileWithDistinctAuthorities } from "./secure-music-secret-file";

const hostedPasswordPath = "/run/secrets/ops-seed-mcp";

export function resolveHostedSeedProfileConnection(env: NodeJS.ProcessEnv, password: string): string | null {
  const database = env.MUSIC_DATABASE_NAME;
  if (env.EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED !== "true" ||
      env.EXPLORERS_MAINTENANCE_PAUSED !== undefined || env.EXPLORERS_DEPLOYMENT_TIER !== "production" ||
      env.MUSIC_MODE !== "live" || env.MUSIC_DATABASE_HOST !== "postgres" || env.MUSIC_DATABASE_PORT !== "5432" ||
      !database || !/^[a-z_][a-z0-9_]{1,62}$/.test(database) ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(password)) return null;
  const decoded = Buffer.from(password, "base64url");
  if (decoded.length < 32 || decoded.toString("base64url") !== password) return null;
  return `postgresql://ops_seed_mcp_login:${password}@postgres:5432/${database}`;
}

export async function startHostedSeedProfilePilot(env: NodeJS.ProcessEnv) {
  if (env.EXPLORERS_HOSTED_SEED_PROFILE_PILOT_ENABLED !== "true" ||
      env.EXPLORERS_MAINTENANCE_PAUSED !== undefined) return;
  try {
    if (env.MUSIC_DATABASE_PASSWORD_FILE !== "/run/secrets/db-runtime") throw Error("Hosted seed credential unavailable");
    const password = await readSecureMusicSecretFileWithDistinctAuthorities(hostedPasswordPath,
      [env.MUSIC_DATABASE_PASSWORD_FILE], { mode: "live", requireDistinctValues: true });
    const connection = resolveHostedSeedProfileConnection(env, password);
    if (!connection) throw Error("Hosted seed credential unavailable");
    return createHostedSeedProfilePilot(connection);
  } catch {
    // The hosted pilot is optional. Users can still sign in when it is unavailable.
    console.error("Hosted seed pilot disabled because its private configuration is unavailable");
    return undefined;
  }
}
