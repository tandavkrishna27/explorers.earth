import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createSeedAccess } from "../../mcp/seedAccess";
import { connectSeedClient, hostedSeedHttpsHandler, seedHttpsHandler } from "../../mcp/seedTransport";

const url = "https://seed.example.test/mcp";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const rpcHeaders = { accept: "application/json, text/event-stream", "content-type": "application/json" };

function post(token?: string, headers?: HeadersInit, target = url) {
  const requestHeaders = new Headers(headers);
  for (const [name, value] of Object.entries(rpcHeaders)) requestHeaders.set(name, value);
  if (token) requestHeaders.set("authorization", `Bearer ${token}`);
  return new Request(target, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
}

type Access = Extract<Parameters<typeof hostedSeedHttpsHandler>[0], { enabled: true }>["access"];

function fixture() {
  const token = randomUUID();
  const grant = { clientId: randomUUID(), scopes: ["seed:read"], expiresAt: Date.now() + 60_000, revoked: false };
  const state = { digest: hash(token), paused: false, used: 0 };
  const lookup = vi.fn<Access["lookup"]>(async digest => !state.paused && digest === state.digest ? grant : null);
  const reserve = vi.fn<Access["reserve"]>(async ({ digest, clientId, scope, limit }) => {
    if (state.paused || digest !== state.digest || clientId !== grant.clientId || grant.revoked) return "denied";
    if (++state.used > limit) return "limited";
    return !scope || grant.scopes.includes(scope) ? grant.scopes : "denied";
  });
  const audit = vi.fn<Access["audit"]>(async () => {});
  const execute = vi.fn(async (clientId: string, tool: string) => ({ clientId, tool }));
  const config = { enabled: true as const, url, access: { lookup, reserve, audit, limitPerMinute: 20 }, execute };
  const handler = hostedSeedHttpsHandler(config);
  const connect = async (credential = token) => {
    const client = new Client({ name: "hosted-seed-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${credential}` } },
      fetch: async (input, init) => handler(new Request(input, init)),
    });
    await client.connect(transport);
    return client;
  };
  return { token, grant, state, lookup, reserve, audit, execute, config, handler, connect };
}

describe("hosted seed MCP transport", () => {
  it("keeps the endpoint closed without explicit activation, canonical TLS, and durable reservation", async () => {
    const { token, lookup, config, handler } = fixture();
    expect((await hostedSeedHttpsHandler({ enabled: false })(post(token))).status).toBe(404);
    for (const target of [url.replace("https", "http"), `${url}/`, `${url}?mode=test`, `https://other.example.test/mcp`]) {
      expect((await handler(post(token, { forwarded: `host=seed.example.test;proto=https` }, target))).status).toBe(404);
    }
    for (const invalidUrl of ["", url.replace("https", "http"), `${url}?`, `${url}#`, "https://seed.example.test/a/../mcp"]) {
      expect((await hostedSeedHttpsHandler({ ...config, url: invalidUrl })(post(token))).status).toBe(404);
    }
    const missingReserve = { ...config, access: { ...config.access, reserve: undefined as unknown as Access["reserve"] } };
    expect((await hostedSeedHttpsHandler(missingReserve)(post(token))).status).toBe(404);
    const method = await handler(new Request(url));
    expect(method.status).toBe(405);
    expect(method.headers.get("allow")).toBe("POST");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("keeps the endpoint closed when the quota limit is missing or invalid", async () => {
    const { token, config, lookup, reserve } = fixture();
    const missingLimit = undefined as unknown as number;
    for (const limitPerMinute of [missingLimit, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      const handler = hostedSeedHttpsHandler({ ...config, access: { ...config.access, limitPerMinute } });
      const response = await handler(post(token));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it("allows explicit hosted configuration outside tests while keeping fixture entry points closed", async () => {
    const { config, execute, token, lookup } = fixture();
    const { reserve, ...fixtureAccess } = config.access;
    const access = createSeedAccess(fixtureAccess);
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await seedHttpsHandler(access, execute, { enabled: true, url })(post(token))).status).toBe(404);
      await expect(connectSeedClient(access, token, execute)).rejects.toThrow("denied");
      expect(lookup).not.toHaveBeenCalled();
      expect((await hostedSeedHttpsHandler(config)(post(token))).status).toBe(200);
      expect(reserve).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("accepts only a bearer on server requests and forbids response caching", async () => {
    const { token, lookup, handler } = fixture();
    const browserHeaders: HeadersInit[] = [
      { cookie: "founder-session=test" }, { cookie: "ordinary-session=test" }, { origin: "null" },
    ];
    for (const headers of browserHeaders) {
      expect((await handler(post(token, headers))).status).toBe(403);
      expect((await handler(post(undefined, headers))).status).toBe(403);
    }
    expect(lookup).not.toHaveBeenCalled();
    for (const request of [post(), post("wrong-token"), post(undefined, { authorization: `Bearer ${token}, Bearer ${token}` })]) {
      const response = await handler(request);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const response = await handler(post(token));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("mcp-session-id")).toBe(false);
    expect(await response.text()).toContain("get_profile_schema");
  });

  it("enforces scopes and quota across stateless requests and binds execution to the authenticated client", async () => {
    const { grant, state, reserve, execute, connect } = fixture();
    const client = await connect();
    try {
      const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
      const keys = { requestKey: randomUUID(), runId: randomUUID(), externalKey: "ig.example", expectedRevision: 1 };
      const listTools = async () => (await client.listTools()).tools.map(tool => tool.name);
      expect(await listTools()).toContain("get_profile_schema");
      expect(await listTools()).not.toContain("create_list");
      expect((await call("create_list", { ...keys, list: {} })).isError).toBe(true);
      grant.scopes.push("seed:write");
      expect((await call("create_list", { ...keys, list: {} })).isError).toBeFalsy();
      expect(execute).toHaveBeenLastCalledWith(grant.clientId, "create_list", { ...keys, list: {} });
      expect((await call("submit_for_review", keys)).isError).toBe(true);
      grant.scopes.push("seed:submit", "seed:publish");
      expect((await call("submit_for_review", keys)).isError).toBeFalsy();
      expect(await listTools()).not.toContain("publish");
      expect((await call("publish")).isError).toBe(true);
      expect((await call("get_seed_status", { draftId: randomUUID(), clientId: randomUUID() })).isError).toBe(true);
      expect(execute).toHaveBeenCalledTimes(2);
      state.used = 19;
      expect((await call("get_profile_schema")).isError).toBeFalsy();
      expect((await call("get_profile_schema")).isError).toBe(true);
      expect(execute).toHaveBeenCalledTimes(3);
      expect(reserve).toHaveBeenCalledTimes(11);
    } finally {
      await client.close();
    }
  });

  it("checks pause at reservation and checks pause, revocation, and rotation on each HTTP request", async () => {
    const { token, grant, state, lookup, execute, handler, connect } = fixture();
    const client = await connect();
    const call = () => client.callTool({ name: "get_profile_schema", arguments: {} });
    try {
      lookup.mockImplementationOnce(async () => {
        state.paused = true;
        return grant;
      });
      expect((await call()).isError).toBe(true);
      expect(execute).not.toHaveBeenCalled();
      await expect(call()).rejects.toThrow();
      await expect(connect()).rejects.toThrow();
      state.paused = false;
      expect((await call()).isError).toBeFalsy();
      grant.revoked = true;
      await expect(call()).rejects.toThrow();
      expect((await handler(post(token))).status).toBe(401);
      grant.revoked = false;
      const replacement = randomUUID();
      state.digest = hash(replacement);
      await expect(call()).rejects.toThrow();
      expect((await handler(post(replacement))).status).toBe(200);
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });

  it("keeps the SDK body bound and rejects malformed requests before reservation", async () => {
    const { token, reserve, execute, handler } = fixture();
    const headers = { ...rpcHeaders, authorization: `Bearer ${token}` };
    const request = (body: string) => new Request(url, { method: "POST", headers, body });
    expect((await handler(request("{"))).status).toBe(400);
    expect((await handler(request(" ".repeat(2 * 1024 * 1024 + 1)))).status).toBe(413);
    expect(reserve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});
