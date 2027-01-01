import { createHash } from "node:crypto";
import type { Pool } from "pg";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExplorersAuthConfig } from "../../auth/betterAuth";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { hostedSeedMcpPath } from "../../routes/hostedSeedMcpRoute";

const origin = "https://explorers.example.test";
const config: ExplorersAuthConfig = {
  baseURL: origin,
  googleCallbackURL: `${origin}/api/auth/callback/google`,
  trustedOrigins: [origin],
  secret: "canonical-mcp-contract-fixture-secret-0000000000000000000000",
  googleClientId: "contract-fixture-client-id",
  googleClientSecret: "contract-fixture-client-secret",
};
const requestBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_profile_schema", arguments: {} } });
const token = "canonical-hosted-seed-fixture";
const headers = {
  Host: "explorers.example.test", "X-Forwarded-Proto": "https", "Content-Type": "application/json",
  Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`,
};

function fixture() {
  const query = vi.fn(), connect = vi.fn();
  const pool = { query, connect } as unknown as Pool;
  const lookup = vi.fn(async () => ({ clientId: "synthetic-client", scopes: ["seed:read"], expiresAt: Date.now() + 10_000, revoked: false }));
  const reserve = vi.fn(async () => ["seed:read"]);
  const execute = vi.fn(async (clientId: string) => ({ clientId }));
  const hostedSeedMcp = { enabled: true as const, access: { lookup, reserve, audit: vi.fn(async () => {}), limitPerMinute: 1 }, execute };
  return { query, connect, pool, lookup, reserve, execute, hostedSeedMcp };
}

afterEach(() => vi.unstubAllEnvs());

describe("canonical hosted seed MCP composition", () => {
  it("preserves ordinary application routing with the hosted option missing or disabled", async () => {
    vi.stubEnv("EXPLORERS_TRUSTED_PROXY_IP", "127.0.0.1");
    const { pool, query, connect } = fixture();
    for (const options of [{}, { hostedSeedMcp: { enabled: false as const } }]) {
      const { app } = createCanonicalApp(pool, config, options);
      const response = await request(app).post(hostedSeedMcpPath).set(headers).send(requestBody).expect(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
      await request(app).get("/health/live").expect(200, { status: "live" });
    }
    expect(query).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("hands an opted-in raw request to the hosted executor before the canonical JSON parser", async () => {
    vi.stubEnv("EXPLORERS_TRUSTED_PROXY_IP", "127.0.0.1");
    const { pool, query, connect, lookup, reserve, execute, hostedSeedMcp } = fixture();
    const { app } = createCanonicalApp(pool, config, { hostedSeedMcp });
    await request(app).post(hostedSeedMcpPath).set({ ...headers, Cookie: "founder=fixture" }).send(requestBody).expect(403);
    expect(lookup).not.toHaveBeenCalled();
    const body = requestBody + " ".repeat(80 * 1024);
    const response = await request(app).post(hostedSeedMcpPath).set(headers).send(body).expect(200).expect("Cache-Control", "no-store");
    expect(response.body.result.content[0].text).toBe(JSON.stringify({ clientId: "synthetic-client" }));
    expect(lookup).toHaveBeenCalledWith(createHash("sha256").update(token).digest("hex"));
    expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ clientId: "synthetic-client", scope: "seed:read" }));
    expect(execute).toHaveBeenCalledWith("synthetic-client", "get_profile_schema", {});
    expect(query).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("takes the authority and proxy boundary from canonical configuration even with extra injection fields", async () => {
    const { pool, lookup, hostedSeedMcp } = fixture();
    const injected = { ...hostedSeedMcp, origin: "https://other.example.test", isTrustedProxy: () => true };
    vi.stubEnv("EXPLORERS_TRUSTED_PROXY_IP", "203.0.113.10");
    const untrusted = createCanonicalApp(pool, config, { hostedSeedMcp: injected });
    await request(untrusted.app).post(hostedSeedMcpPath).set(headers).send(requestBody).expect(404);
    vi.stubEnv("EXPLORERS_TRUSTED_PROXY_IP", "127.0.0.1");
    const trusted = createCanonicalApp(pool, config, { hostedSeedMcp: injected });
    await request(trusted.app).post(hostedSeedMcpPath).set({ ...headers, Host: "other.example.test" }).send(requestBody).expect(404);
    await request(trusted.app).post(`${hostedSeedMcpPath}?test=1`).set(headers).send(requestBody).expect(404);
    expect(lookup).not.toHaveBeenCalled();
  });
});
