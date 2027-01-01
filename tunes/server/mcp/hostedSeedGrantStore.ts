import pg from "pg";
import { z } from "zod";
import type { createSeedAccess } from "./seedAccess";
import type { HostedSeedProfileExecutor } from "./seeding";

type AccessOptions = Parameters<typeof createSeedAccess>[0];
type HostedAccess = AccessOptions & { reserve: NonNullable<AccessOptions["reserve"]> };
type GrantRow = { client_id: string; scopes: string[]; expires_at: Date };
type Reservation = { outcome: "attempt" | "denied" | "limited"; scopes: string[] | null };

function createHostedSeedStore(connectionString: string) {
  const url = URL.parse(connectionString);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || url.username !== "ops_seed_mcp_login"
    || !url.password || !url.hostname || !url.pathname.slice(1) || url.search || url.hash) {
    throw new Error("Invalid hosted seed database configuration");
  }
  const pool = new pg.Pool({
    connectionString, max: 4, connectionTimeoutMillis: 1_500, idleTimeoutMillis: 10_000,
    statement_timeout: 3_000, query_timeout: 4_000,
  });
  // pg discards idle clients that lose their connection. The next call acquires a new client.
  pool.on("error", () => {});

  const access: HostedAccess = {
    limitPerMinute: 60,
    async lookup(digest) {
      if (!/^[a-f0-9]{64}$/.test(digest)) return null;
      const { rows: [grant] } = await pool.query<GrantRow>(
        "SELECT * FROM ops.lookup_hosted_seed_mcp_grant($1)", [Buffer.from(digest, "hex")]);
      return grant ? { clientId: grant.client_id, scopes: grant.scopes, expiresAt: grant.expires_at.getTime(), revoked: false } : null;
    },
    async reserve({ digest, clientId, tool, scope }) {
      if (!/^[a-f0-9]{64}$/.test(digest)) return "denied";
      // The database grant sets the limit. One statement commits the decision and its audit event.
      const { rows: [result] } = await pool.query<Reservation>(
        "SELECT * FROM ops.reserve_hosted_seed_mcp_call($1,$2,$3,$4)", [Buffer.from(digest, "hex"), clientId, tool, scope]);
      if (result?.outcome === "attempt" && Array.isArray(result.scopes)) return result.scopes;
      return result?.outcome === "limited" ? "limited" : "denied";
    },
    async audit({ clientId, tool, outcome }) {
      await pool.query("SELECT ops.audit_hosted_seed_mcp_call($1,$2,$3)", [clientId, tool, outcome]);
    },
  };
  return { pool, access, close: () => pool.end() };
}

export function createHostedSeedGrantStore(connectionString: string) {
  const { access, close } = createHostedSeedStore(connectionString);
  return { access, close };
}

const stageResult = z.union([
  z.strictObject({ submissionId: z.string().uuid(), status: z.literal("staged") }),
  z.strictObject({ error: z.enum(["forbidden", "invalid_input", "conflict"]) }),
]);

// Opt in at composition time only after the database command has been registered.
export function createHostedSeedProfilePilot(connectionString: string) {
  const { pool, access, close } = createHostedSeedStore(connectionString);
  const stageProfile: HostedSeedProfileExecutor = async ({ clientId, credentialDigest }, { requestKey, profile }) => {
    if (!/^[a-f0-9]{64}$/.test(credentialDigest)) throw Error("forbidden");
    // The command rechecks the original bearer digest, current grant and target while applying the write.
    const { rows: [row] } = await pool.query<{ result: unknown }>(
      "SELECT ops.stage_hosted_seed_profile($1,$2,$3,$4) AS result",
      [clientId, Buffer.from(credentialDigest, "hex"), requestKey, profile],
    );
    const result = stageResult.safeParse(row?.result);
    if (!result.success) throw Error("unavailable");
    if ("error" in result.data) throw Error(result.data.error);
    return result.data;
  };
  return { access, stageProfile, close };
}
