import { createHash, randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import supertest from "supertest";
import { describe, expect, it, vi } from "vitest";
import { seedMcpMaxRequestBytes } from "../../mcp/seedTransport";
import { hostedSeedMcpPath as path, setupHostedSeedMcpRoute, type HostedSeedMcpOptions } from "../../routes/hostedSeedMcpRoute";

const origin = "https://seed.example.test";
const host = "seed.example.test";
const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_profile_schema", arguments: {} } });
const rpcHeaders = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
type Access = Extract<HostedSeedMcpOptions, { enabled: true }>["access"];

function fixture() {
  const bearer = randomUUID();
  const digest = createHash("sha256").update(bearer).digest("hex");
  const clientId = randomUUID(), scopes = ["seed:read"];
  let used = 0;
  const lookup = vi.fn<Access["lookup"]>(async key => key === digest
    ? { clientId, scopes, expiresAt: Date.now() + 60_000, revoked: false } : null);
  const reserve = vi.fn<Access["reserve"]>(async request => {
    if (request.digest !== digest || request.clientId !== clientId || request.scope !== "seed:read") return "denied";
    return ++used > request.limit ? "limited" : scopes;
  });
  const audit = vi.fn<Access["audit"]>(async () => {});
  const execute = vi.fn(async (id: string, tool: string) => ({ id, tool }));
  const options = {
    enabled: true as const, origin, isTrustedProxy: (ip: string) => ["127.0.0.1", "::ffff:127.0.0.1"].includes(ip),
    access: { lookup, reserve, audit, limitPerMinute: 1 }, execute,
  };
  function app(config: HostedSeedMcpOptions = options) {
    const application = express();
    setupHostedSeedMcpRoute(application, config);
    application.use(express.json({ limit: "1kb" }));
    application.post("/ordinary", (_req, res) => res.status(200).end());
    application.use((_req, res) => res.status(404).end());
    return application;
  }
  const headers = { ...rpcHeaders, Host: host, "X-Forwarded-Proto": "https", Authorization: `Bearer ${bearer}` };
  return { app, options, headers, lookup, reserve, audit, execute, clientId };
}

describe("hosted MCP Express entry point", () => {
  it("requires explicit activation, one configured HTTPS authority and the raw exact request target", async () => {
    const { app, headers, options, lookup } = fixture();
    for (const config of [{ enabled: false } as const, { ...options, origin: `${origin}/` },
      { ...options, origin: origin.replace("https", "http") }, { ...options, isTrustedProxy: undefined }]) {
      await supertest(app(config)).post(path).set(headers).send(body).expect(404).expect("Cache-Control", "no-store");
    }
    const service = supertest(app());
    for (const target of [`${path}/`, `${path}?client=test`, path.toUpperCase()]) {
      await service.post(target).set(headers).send("{").expect(404).expect("Cache-Control", "no-store");
    }
    for (const patch of [{ Host: "other.example.test" }, { "X-Forwarded-Proto": "http" }, { "X-Forwarded-Proto": "https,http" }]) {
      await service.post(path).set({ ...headers, ...patch }).send(body).expect(404).expect("Cache-Control", "no-store");
    }
    await service.post(path).set({ ...headers, Host: "other.example.test", "X-Forwarded-Host": host,
      Forwarded: `host=${host};proto=https` }).send(body).expect(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects browser headers, non-POST requests, compressed bodies and missing bearer credentials", async () => {
    const { app, headers, lookup, reserve } = fixture();
    const service = supertest(app());
    await service.get(path).set(headers).expect(405).expect("Allow", "POST").expect("Cache-Control", "no-store");
    await service.options(path).set(headers).expect(405);
    for (const patch of [{ Origin: "null" }, { Origin: "" }, { Cookie: "founder=test" }, { Cookie: "" }]) {
      await service.post(path).set({ ...headers, ...patch }).send(body).expect(403).expect("Cache-Control", "no-store");
    }
    await service.post(path).set({ ...headers, "Content-Encoding": "gzip" }).send(body).expect(415);
    expect(lookup).not.toHaveBeenCalled();
    await service.post(path).set({ ...headers, Authorization: "" }).send(body).expect(401)
      .expect("WWW-Authenticate", "Bearer").expect("Cache-Control", "no-store");
    await service.post(path).set({ ...headers, Authorization: [headers.Authorization, headers.Authorization] }).send(body).expect(401);
    expect(lookup).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it("runs before the normal JSON parser and delegates calls and quota to the hosted transport", async () => {
    const { app, headers, clientId, execute, reserve, audit } = fixture();
    const service = supertest(app());
    const padded = body + " ".repeat(64 * 1024);
    const response = await service.post(path).set(headers).send(padded).expect(200).expect("Cache-Control", "no-store");
    expect(response.body.result?.content?.[0]?.text).toBe(JSON.stringify({ id: clientId, tool: "get_profile_schema" }));
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.headers["mcp-session-id"]).toBeUndefined();
    expect(execute).toHaveBeenCalledWith(clientId, "get_profile_schema", {});
    expect(audit).toHaveBeenCalledWith({ clientId, tool: "get_profile_schema", outcome: "success" });
    const limited = await service.post(path).set(headers).send(body).expect(200);
    expect(limited.body.result?.isError).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledTimes(2);
    await service.post("/ordinary").set(rpcHeaders).send("{}").expect(200);
  });

  it("bounds both declared and chunked request bytes before reserving a tool call", async () => {
    const { app, headers, lookup, reserve, execute } = fixture();
    const server = createServer(app());
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    function send(chunks: string[], declaredLength?: number, target = path) {
      return new Promise<{ status?: number; cacheControl?: string }>((resolve, reject) => {
        const request = httpRequest({ hostname: "127.0.0.1", port, path: target, method: "POST", headers: {
          ...headers, ...(declaredLength ? { "Content-Length": declaredLength } : { "Transfer-Encoding": "chunked" }),
        } }, response => {
          response.resume();
          response.once("end", () => resolve({ status: response.statusCode, cacheControl: response.headers["cache-control"] }));
        });
        request.once("error", reject);
        for (const chunk of chunks) request.write(chunk);
        request.end();
      });
    }
    try {
      await expect(send([], seedMcpMaxRequestBytes + 1)).resolves.toEqual({ status: 413, cacheControl: "no-store" });
      await expect(send([body], undefined, `${origin}${path}`)).resolves.toMatchObject({ status: 404 });
      expect(lookup).not.toHaveBeenCalled();
      const prefix = " ".repeat(seedMcpMaxRequestBytes - 16);
      await expect(send([prefix, " ".repeat(17)])).resolves.toEqual({ status: 413, cacheControl: "no-store" });
      expect(reserve).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
      await expect(send([body, " ".repeat(seedMcpMaxRequestBytes - Buffer.byteLength(body))]))
        .resolves.toEqual({ status: 200, cacheControl: "no-store" });
      expect(reserve).toHaveBeenCalledTimes(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
