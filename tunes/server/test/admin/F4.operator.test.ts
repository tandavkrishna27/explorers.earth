import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { receiveCallback } from "../../../scripts/admin-operator/enrollment";
import { prepareOperation } from "../../../scripts/provision-admin";
import type { GoogleIdentity, GoogleProvider } from "../../admin/auth/google";

const identity = { issuer: "https://accounts.google.com", subject: "synthetic-sub", email: "Case@workspace.invalid" };
const database = { environment: "test", databaseUrl: "postgresql://owner:synthetic@127.0.0.1:1234/test" };
const keys = {
  environment: "test", encryptionVersion: 1, pinVersion: 2,
  encryption: { "1": "ab".repeat(32) }, pins: { "2": "cd".repeat(32) },
};
const google = {
  clientId: "operator", clientSecret: "synthetic", redirectUri: "http://127.0.0.1:12345/operator/enrollment/google",
};
const config = { ...database, google, keys };

function approval() {
  return {
    operation: "bootstrap", environment: "test", reference: randomUUID(), identity,
    issuedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 295000).toISOString(),
  };
}

function simulate(result: GoogleIdentity = identity, beforeReturn = () => {}) {
  const provider: GoogleProvider = {
    async authorization({ state, nonce, verifier }) {
      expect(new Set([state, nonce, verifier]).size).toBe(3);
      for (const secret of [state, nonce, verifier]) expect(secret).toMatch(/^[a-zA-Z0-9_-]{43,128}$/);
      return new URL("https://provider.invalid/?state=" + state);
    },
    async verify({ callback, state }) {
      expect(callback.searchParams.get("state")).toBe(state);
      beforeReturn();
      return result;
    },
  };
  return {
    provider,
    async receive({ authorization, redirectUri }: Parameters<typeof receiveCallback>[0]) {
      return new URL(redirectUri + "?code=synthetic&" + authorization.search.slice(1));
    },
  };
}

describe("F4 private operator approval", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it.each(["bootstrap", "revoke"])("rejects remote plaintext and downgraded TLS before %s", async operation => {
    const { identity: _, ...base } = approval();
    const record = operation === "bootstrap" ? approval()
      : { ...base, operation, predecessor: { id: randomUUID(), version: "1", revoked: false } };
    const input = operation === "bootstrap" ? config : database;
    for (const target of ["db.invalid/app", "localhost/app", "192.0.2.10/app", "db.invalid/app?sslmode=require",
      "db.invalid/app?sslmode=verify-full&ssl=false", "127.0.0.1.example.invalid/app"]) {
      const databaseUrl = "postgresql://owner:synthetic@" + target;
      await expect(prepareOperation([operation], { ...input, databaseUrl }, record, simulate())).rejects.toThrow();
    }
  });

  it.each(["bootstrap", "revoke"])("pins the TLS policy and database endpoint for %s regardless of ambient settings", async operation => {
    vi.stubEnv("PGSSLMODE", "no-verify");
    vi.stubEnv("PGPORT", "8765");
    const { identity: _, ...base } = approval();
    const record = operation === "bootstrap" ? approval()
      : { ...base, operation, predecessor: { id: randomUUID(), version: "1", revoked: false } };
    const input = operation === "bootstrap" ? config : database;
    const prepare = async (target: string) => {
      const databaseUrl = "postgresql://owner:syn%40thetic@" + target;
      const prepared = await prepareOperation([operation], { ...input, databaseUrl }, record, simulate());
      return new pg.Client(prepared.connection);
    };
    const remote = await prepare("database.invalid/admin?sslmode=verify-full");
    expect(remote).toMatchObject({ host: "database.invalid", port: 5432, user: "owner", password: "syn@thetic",
      database: "admin", ssl: { rejectUnauthorized: true } });
    expect(await prepare("127.0.0.1:5544/admin")).toMatchObject({ host: "127.0.0.1", port: 5544, ssl: false });
    expect(await prepare("[::1]/admin")).toMatchObject({ host: "::1", ssl: false });
  });

  it("checks an independent record before allowing the verified identity", async () => {
    const record = approval();
    const prepared = await prepareOperation(["bootstrap"], config, record, simulate());
    expect(prepared.change).toMatchObject({ operation: "bootstrap", reference: record.reference, identity, keys });
  });

  it("keeps the reviewed predecessor and new identity together for replacement", async () => {
    const predecessor = { id: randomUUID(), version: "7", revoked: true };
    const record = { ...approval(), operation: "replace", predecessor };
    const prepared = await prepareOperation(["replace"], config, record, simulate());
    expect(prepared.change).toMatchObject({ operation: "replace", predecessor, identity, reference: record.reference });
  });

  it.each([
    { issuer: "accounts.google.com" }, { subject: "other" }, { email: "case@workspace.invalid" },
    { email: "Case+alias@workspace.invalid" },
  ])("refuses a provider mismatch in %j", async difference => {
    await expect(prepareOperation(["bootstrap"], config, approval(), simulate({ ...identity, ...difference }))).rejects.toThrow();
  });

  it("rejects mixed commands, stale records, missing approval and extra arguments before provider access", async () => {
    const bad = [
      { operation: "replace" }, { reference: null }, { environment: "production" }, { identity: undefined },
      { issuedAt: new Date(Date.now() + 10000).toISOString() }, { expiresAt: new Date().toISOString() },
      { expiresAt: new Date(Date.now() + 310000).toISOString() },
    ];
    let contacted = false;
    const exchange = simulate();
    exchange.provider.authorization = async () => { contacted = true; throw new Error(); };
    for (const change of bad) {
      await expect(prepareOperation(["bootstrap"], config, { ...approval(), ...change }, exchange)).rejects.toThrow();
    }
    await expect(prepareOperation(["bootstrap", "secret"], config, approval(), exchange)).rejects.toThrow();
    await expect(prepareOperation(["replace"], config, { ...approval(), operation: "replace" }, exchange)).rejects.toThrow();
    await expect(prepareOperation(["bootstrap"], { ...config, keys: { ...keys, environment: "production" } },
      approval(), exchange)).rejects.toThrow();
    expect(contacted).toBe(false);
  });

  it.each([
    "https://admin.invalid/api/explorers/v1/admin/auth/callback/google",
    "http://127.0.0.1:12345/operator/enrollment/google?inject",
    "http://localhost:12345/operator/enrollment/google",
    "http://127.0.0.1:12345/api/creator/callback/google",
  ])("requires a separate approved loopback redirect (%s)", async redirectUri => {
    await expect(prepareOperation(["bootstrap"], { ...config, google: { ...google, redirectUri } },
      approval(), simulate())).rejects.toThrow();
  });

  it("denies an expired callback both before and after exchanging the code", async () => {
    vi.useFakeTimers();
    for (const stage of ["receive", "verify"]) {
      const record = approval();
      const expire = () => vi.setSystemTime(new Date(record.expiresAt));
      const exchange = simulate(identity, () => { if (stage === "verify") expire(); });
      const verify = vi.spyOn(exchange.provider, "verify");
      const receive = exchange.receive;
      exchange.receive = async input => { if (stage === "receive") expire(); return receive(input); };
      await expect(prepareOperation(["bootstrap"], config, record, exchange)).rejects.toThrow();
      expect(verify).toHaveBeenCalledTimes(stage === "receive" ? 0 : 1);
    }
  });

  it("requires an exact target on emergency revocation, with no provider or keys", async () => {
    const { identity: _, ...base } = approval();
    const predecessor = { id: randomUUID(), version: "3", revoked: false };
    const record = { ...base, operation: "revoke", predecessor };
    const prepared = await prepareOperation(["revoke"], database, record);
    expect(prepared.change).toMatchObject({ operation: "revoke", predecessor });
    await expect(prepareOperation(["revoke"], database, { ...record, predecessor: null })).rejects.toThrow();
    await expect(prepareOperation(["revoke"], database, { ...record, identity })).rejects.toThrow();
  });
});

async function freeLoopbackPort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>(resolve => server.close(() => resolve()));
  if (!address || typeof address === "string") throw new Error("No loopback address");
  return address.port;
}

it("exchanges one private launch link for one browser-bound callback, then closes the listener", async () => {
  const redirectUri = "http://127.0.0.1:" + await freeLoopbackPort() + "/operator/enrollment/google";
  const authorization = new URL("https://provider.invalid/?state=synthetic");
  const launch = Promise.withResolvers<URL>();
  const received = receiveCallback({ redirectUri, authorization, expiresAt: new Date(Date.now() + 4000) }, launch.resolve);
  const start = await launch.promise;
  const options = { redirect: "manual" } as const;
  expect((await fetch(redirectUri + "?code=early", options)).ok).toBe(false);
  const first = await fetch(start, options);
  expect(first.headers.get("location")).toBe(authorization.href);
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect((await fetch(start, options)).headers.has("location")).toBe(false);
  const callback = redirectUri + "?code=synthetic&state=synthetic";
  expect((await fetch(callback, options)).ok).toBe(false);
  const cookie = first.headers.get("set-cookie")!.split(";")[0];
  const result = await fetch(callback, { ...options, headers: { cookie } });
  expect(result.ok).toBe(true);
  expect(await result.text()).not.toContain("synthetic");
  expect((await received).href).toBe(callback);
  await expect(fetch(callback, { ...options, headers: { cookie } })).rejects.toThrow();
});

it("closes an unused listener at the approval deadline", async () => {
  const redirectUri = "http://127.0.0.1:" + await freeLoopbackPort() + "/operator/enrollment/google";
  const authorization = new URL("https://provider.invalid/");
  const launch = Promise.withResolvers<URL>();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let start: URL;
  try {
    const received = receiveCallback({ redirectUri, authorization, expiresAt: new Date(Date.now() + 1000) }, launch.resolve);
    start = await launch.promise;
    vi.advanceTimersByTime(1000);
    await expect(received).rejects.toThrow();
  } finally {
    vi.useRealTimers();
  }
  await expect(fetch(start, { redirect: "manual" })).rejects.toThrow();
});
