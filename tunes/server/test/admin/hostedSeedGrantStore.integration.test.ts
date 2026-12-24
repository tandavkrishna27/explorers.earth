import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { provisionAdminRoles, verifyAdminRoles } from "../../db/adminRoles";
import { migrateMusicDatabase } from "../../db/migrate";
import { createHostedSeedGrantStore } from "../../mcp/hostedSeedGrantStore";
import { createSeedAccess } from "../../mcp/seedAccess";
import { hostedSeedMcpPath, setupHostedSeedMcpRoute } from "../../routes/hostedSeedMcpRoute";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

const digest = (token: string) => createHash("sha256").update(token).digest();

describe("hosted seed grant store on disposable PostgreSQL", () => {
  const database = "hosted_seed_mcp_" + randomUUID().replaceAll("-", "");
  const url = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
  const cluster = new pg.Pool({ connectionString: url.href, max: 1 });
  let owner: pg.Pool;
  let login: pg.Pool;
  let first: ReturnType<typeof createHostedSeedGrantStore>;
  let second: typeof first;
  let createdLogin = false;

  beforeAll(async () => {
    await cluster.query(`CREATE DATABASE ${database}`);
    url.pathname = "/" + database;
    owner = new pg.Pool({ connectionString: url.href, max: 3 });
    await migrateMusicDatabase(owner);
    // Match the PUBLIC boundary that runtime provisioning sets before the admin roles.
    await owner.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await owner.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
    await owner.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC");
    const client = await owner.connect();
    try { await provisionAdminRoles(client); } finally { client.release(); }
    const password = randomBytes(32).toString("base64url");
    await owner.query(`CREATE ROLE ops_seed_mcp_login LOGIN INHERIT PASSWORD '${password}'`);
    createdLogin = true;
    await owner.query("GRANT ops_seed_mcp TO ops_seed_mcp_login");
    url.username = "ops_seed_mcp_login";
    url.password = password;
    login = new pg.Pool({ connectionString: url.href, max: 1 });
    first = createHostedSeedGrantStore(url.href);
    second = createHostedSeedGrantStore(url.href);
  }, 120_000);

  afterAll(async () => {
    await Promise.all([first?.close(), second?.close(), login?.end(), owner?.end()]);
    try {
      await cluster.query(`DROP DATABASE IF EXISTS ${database}`);
      if (createdLogin) await cluster.query("DROP ROLE ops_seed_mcp_login");
    } finally { await cluster.end(); }
  });

  async function grant(limit = 60) {
    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    await owner.query(`INSERT INTO ops.hosted_seed_mcp_grants (client_id, credential_digest, scopes, expires_at, limit_per_minute)
      VALUES ($1,$2,ARRAY['seed:read'],clock_timestamp()+interval '1 hour',$3)`, [id, digest(token), limit]);
    return { id, token };
  }

  it("keeps the login limited to hosted lookup, reservations and audit", async () => {
    const client = await owner.connect();
    try { await verifyAdminRoles(client); } finally { client.release(); }
    for (const statement of [
      "SELECT credential_digest FROM ops.hosted_seed_mcp_grants", "UPDATE ops.hosted_seed_mcp_settings SET paused=false",
      "SELECT * FROM ops.hosted_seed_mcp_audit", "SELECT * FROM ops.seed_clients", "SELECT * FROM ops.admin_sessions",
      "SELECT * FROM public.auth_user", "SELECT ops.expire_admin_attempts()", "SET ROLE ops_command",
    ]) await expect(login.query(statement), statement).rejects.toMatchObject({ code: "42501" });
    await expect(login.query("SELECT ops.audit_hosted_seed_mcp_call(NULL,'connect','success')"))
      .rejects.toMatchObject({ code: "28000" });
  });

  it("starts paused and refuses fixture grants even after hosted intake is enabled", async () => {
    const access = createSeedAccess(first.access);
    const hosted = await grant();
    const fixture = randomBytes(32).toString("base64url");
    await owner.query(`INSERT INTO ops.seed_clients (id, environment, write_enabled, scopes, expires_at, credential_digest)
      VALUES ($1,'test',true,ARRAY['seed:read'],clock_timestamp()+interval '1 hour',$2)`, [randomUUID(), digest(fixture).toString("hex")]);
    await owner.query("UPDATE ops.seed_settings SET paused=false");
    await expect(access(hosted.token)).rejects.toThrow("denied");
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    await expect(access(fixture)).rejects.toThrow("denied");
    expect(await access(hosted.token)).toMatchObject({ clientId: hosted.id });
    const { rows } = await owner.query("SELECT client_id, operation, outcome FROM ops.hosted_seed_mcp_audit WHERE operation='connect'");
    expect(rows).toEqual(Array.from({ length: 2 }, () => ({ client_id: null, operation: "connect", outcome: "denied" })));
  });

  it("commits rolling quota and scope denials across independent pools", async () => {
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    const { id, token } = await grant(2);
    const a = await createSeedAccess(first.access)(token);
    const b = await createSeedAccess(second.access)(token);
    await owner.query(`INSERT INTO ops.hosted_seed_mcp_audit (client_id, operation, outcome, occurred_at)
      VALUES ($1,'tools/list','attempt',clock_timestamp()-interval '61 seconds')`, [id]);
    await expect(a.authorize("create_list", "seed:read")).rejects.toThrow("denied");
    const results = await Promise.allSettled([a.authorize("get_seed_status", "seed:read"), b.authorize("tools/list")]);
    expect(results.filter(result => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: ["seed:read"] }]);
    expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { message: "limited" } });
    await expect(b.authorize("tools/list")).rejects.toThrow("limited");
    if (results[0].status === "fulfilled") await a.finish("get_seed_status", true);
    else await b.finish("tools/list", true);
    const { rows } = await owner.query(`SELECT outcome, scope_denied, count(*)::int AS count FROM ops.hosted_seed_mcp_audit
      WHERE client_id=$1 GROUP BY outcome,scope_denied ORDER BY outcome`, [id]);
    expect(rows).toEqual([
      { outcome: "attempt", scope_denied: false, count: 2 },
      { outcome: "denied", scope_denied: true, count: 1 },
      { outcome: "limited", scope_denied: false, count: 2 },
      { outcome: "success", scope_denied: false, count: 1 },
    ]);
    const other = await grant(1);
    await expect((await createSeedAccess(second.access)(other.token)).authorize("tools/list")).resolves.toEqual(["seed:read"]);
  });

  it("rechecks pause, credential rotation, expiry and revocation for an open session", async () => {
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    const { id, token } = await grant();
    const access = createSeedAccess(first.access);
    const session = await access(token);
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=true");
    await expect(session.authorize("tools/list")).rejects.toThrow("denied");
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    const replacement = randomBytes(32).toString("base64url");
    await owner.query("UPDATE ops.hosted_seed_mcp_grants SET credential_digest=$2 WHERE client_id=$1", [id, digest(replacement)]);
    await expect(session.authorize("tools/list")).rejects.toThrow("denied");
    const next = await access(replacement);
    await owner.query(`UPDATE ops.hosted_seed_mcp_grants SET issued_at=clock_timestamp()-interval '1 hour',
      expires_at=clock_timestamp()-interval '1 second' WHERE client_id=$1`, [id]);
    await expect(next.authorize("tools/list")).rejects.toThrow("denied");
    await owner.query(`UPDATE ops.hosted_seed_mcp_grants SET revoked_at=clock_timestamp(),
      expires_at=clock_timestamp()+interval '1 hour' WHERE client_id=$1`, [id]);
    await expect(next.authorize("tools/list")).rejects.toThrow("denied");
    await expect(access(replacement)).rejects.toThrow("denied");
  });

  it("shares the database quota across independently mounted HTTP edges", async () => {
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    const { token, id } = await grant(1);
    function edge(store: typeof first) {
      const app = express();
      setupHostedSeedMcpRoute(app, {
        enabled: true, origin: "https://seed.example.test", access: store.access,
        isTrustedProxy: ip => ip === "127.0.0.1" || ip === "::ffff:127.0.0.1",
        execute: async (clientId, tool) => ({ clientId, tool }),
      });
      return supertest(app).post(hostedSeedMcpPath).set({
        Host: "seed.example.test", "X-Forwarded-Proto": "https", Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream", "Content-Type": "application/json",
      }).send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_profile_schema", arguments: {} } })
        .expect(200).expect("Cache-Control", "no-store");
    }
    const accepted = await edge(first);
    expect(accepted.body.result?.content?.[0]?.text).toBe(JSON.stringify({ clientId: id, tool: "get_profile_schema" }));
    const refused = await edge(second);
    expect(refused.body.result?.isError).toBe(true);
  });
});
