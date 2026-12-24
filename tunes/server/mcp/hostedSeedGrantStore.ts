import pg from "pg";
import type { createSeedAccess } from "./seedAccess";

type AccessOptions = Parameters<typeof createSeedAccess>[0];
type HostedAccess = AccessOptions & { reserve: NonNullable<AccessOptions["reserve"]> };
type GrantRow = { client_id: string; scopes: string[]; expires_at: Date };
type Reservation = { outcome: "attempt" | "denied" | "limited"; scopes: string[] | null };

export function createHostedSeedGrantStore(connectionString: string) {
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
  return { access, close: () => pool.end() };
}
