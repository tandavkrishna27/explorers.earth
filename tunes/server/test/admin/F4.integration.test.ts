import { createGoogleProvider } from "../../admin/auth/google";
import express from "express";
import request from "supertest";
import { adminAuthRouter } from "../../admin/router";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { provisionAdminRoles } from "../../db/adminRoles";
import { seedAdminScenario } from "./fixtures";
import { pin, type AuthKeys } from "../../admin/auth/keys";
import { createAdminAuth, type StartIntent } from "../../admin/auth/attempts";

const origin = "https://ee-auth.test.invalid";
const founder = { issuer: "https://accounts.google.com", subject: "123456", email: "example@gmail.com" };
const keys: AuthKeys = { environment: "test", encryptionVersion: 2, pinVersion: 3,
  encryption: { 2: "ab".repeat(32) }, pins: { 3: "cd".repeat(32) } };
const dbName = "admin_entry_" + randomUUID().replaceAll("-", "");
const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
const cluster = new pg.Pool({ connectionString: target.href, max: 1 });
let db: pg.Pool, pool: pg.Pool;
let loginCreated = false;
const runtime = "f4_creator_" + process.pid;
let creator: pg.Pool;
let fixture: Awaited<ReturnType<typeof seedAdminScenario>>;
const verify = vi.fn(async () => founder);
const provider = {
  authorization: vi.fn(async ({ state }: {state:string}) => new URL("https://accounts.google.com/o/oauth2/v2/auth?state=" + state)),
  verify,
};
function service() {
  return createAdminAuth({ pool, keys, origin, creatorClientId: "public", clientId: "private", clientSecret: "synthetic" }, provider);
}
async function entry(intent: StartIntent = { purpose: "sign_in", origin, returnPath: "/super-admin" }) {
  const auth = service();
  const start = await auth.startAdminAuth(intent);
  const state = start.location.searchParams.get("state")!;
  const url = new URL(origin + "/api/explorers/v1/admin/auth/callback/google?state=" + state + "&code=fake");
  return { auth, url, binding: start.browserBinding,
    finish: () => auth.finishAdminAuth(url, start.browserBinding, intent.purpose === "sign_in" ? null : intent.session) };
}

describe.sequential("F4 single-use PostgreSQL founder authorization", () => {
  beforeAll(async () => {
    await cluster.query("CREATE DATABASE " + dbName);
    const url = new URL(target);
    url.pathname = "/" + dbName;
    db = new pg.Pool({ connectionString: url.href, max: 3 });
    await migrateMusicDatabase(db);
    const creatorPassword = randomBytes(32).toString("base64url");
    await provisionMusicRuntimeLogin(db, { loginRole: runtime, password: creatorPassword });
    url.username = runtime; url.password = creatorPassword;
    creator = new pg.Pool({ connectionString: url.href, max: 1 });
    const owner = await db.connect();
    try { await provisionAdminRoles(owner); } finally { owner.release(); }
    const password = randomBytes(32).toString("base64url");
    await db.query("CREATE ROLE ops_command_login LOGIN INHERIT PASSWORD '" + password + "'");
    loginCreated = true;
    await db.query("GRANT ops_command TO ops_command_login");
    url.username = "ops_command_login"; url.password = password;
    pool = new pg.Pool({ connectionString: url.href, max: 3 });
  }, 120000);

  beforeEach(async () => {
    verify.mockReset().mockResolvedValue(founder);
    provider.authorization.mockClear();
    await db.query("TRUNCATE ops.creator_milestones,ops.profile_provenance,ops.admin_grants,public.auth_user,public.creator_accounts CASCADE");
    const client = await db.connect();
    try { fixture = await seedAdminScenario(client, () => new Date(Date.now() - 1000)); } finally { client.release(); }
    await db.query(`UPDATE ops.admin_grants SET google_subject_digest=$1,verified_email_digest=$2,pin_key_version=3
      WHERE id=$3`, [pin(keys,"google_subject",founder.subject),pin(keys,"verified_email",founder.email),fixture.founder.grantId]);
  });

  afterAll(async () => {
    await creator?.end(); await pool?.end(); await db?.end();
    await cluster.query("DROP DATABASE IF EXISTS " + dbName);
    if (creator) await cluster.query('DROP ROLE ' + runtime);
    if (loginCreated) await cluster.query("DROP ROLE ops_command_login");
    await cluster.end();
  });

  it("requires an existing active grant and grants no private table access", async () => {
    await expect(creator.query("SELECT * FROM ops.take_admin_auth(null,null,null,null,null,null)")).rejects.toMatchObject({code:"42501"});
    await expect(pool.query("SELECT * FROM ops.auth_attempts")).rejects.toMatchObject({code:"42501"});
    await expect(pool.query("UPDATE ops.admin_grants SET revoked_at=now()")).rejects.toMatchObject({code:"42501"});
    await db.query("UPDATE ops.admin_grants SET revoked_at=now() WHERE revoked_at IS NULL");
    await expect(entry()).rejects.toMatchObject({status:403});
    expect((await db.query("SELECT * FROM ops.auth_attempts")).rowCount).toBe(0);
  });

  it("completes a native browser form through signed OIDC, the restricted role and a one-use handoff", async () => {
    const clientId = "admin-test.apps.googleusercontent.com";
    const prefix = "/api/explorers/v1/admin";
    const redirectUri = origin + prefix + "/auth/callback/google";
    const clientSecret = "synthetic-only";
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...publicKey.export({format:"jwk"}), kid:"fixture", alg:"RS256", use:"sig" };
    const encode = (input: object) => Buffer.from(JSON.stringify(input)).toString("base64url");
    let authorization: URLSearchParams;
    const synthetic = createGoogleProvider({ clientId, clientSecret, redirectUri }, async (url, options) => {
      const req = new Request(url, options);
      if (req.url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({keys:[jwk]});
      expect(req.url).toBe("https://oauth2.googleapis.com/token");
      const params = new URLSearchParams(await req.text());
      expect(params.get("redirect_uri")).toBe(redirectUri);
      expect(createHash("sha256").update(params.get("code_verifier")!).digest("base64url")).toBe(authorization.get("code_challenge"));
      const now = Math.floor(Date.now()/1000);
      const payload = encode({alg:"RS256",kid:"fixture"}) + "." + encode({
        iss:founder.issuer, sub:founder.subject, aud:clientId, azp:clientId, email_verified:true, email:founder.email,
        iat:now, exp:now+300, nonce:authorization.get("nonce"),
      });
      const token = payload + "." + sign("RSA-SHA256",Buffer.from(payload),privateKey).toString("base64url");
      return Response.json({access_token:"unused-token",token_type:"Bearer",id_token:token,expires_in:300});
    });
    const auth = createAdminAuth({pool,keys,origin,creatorClientId:"public",clientId,clientSecret},synthetic);
    const handoff = vi.fn(async () => {});
    const server = express().use(prefix,adminAuthRouter({ origin, auth, handoff }));
    const start = await request(server).post(prefix+"/auth/start").set("Origin",origin)
      .type("form").send({returnPath:"/super-admin/settings"}).expect(303);
    authorization = new URL(start.headers.location).searchParams;
    const binding = start.headers["set-cookie"][0].split(";")[0];
    const url = prefix + "/auth/callback/google?code=example&state=" + authorization.get("state");
    const finish = () => request(server).get(url).set("Cookie",binding+"; public_session=ordinary");
    const response = await finish().expect(303);
    expect(response.headers.location).toBe("/super-admin/settings");
    expect(JSON.stringify(response.headers)).not.toMatch(/unused-token|example@gmail|public_session/);
    await finish().expect(403);
    expect(handoff).toHaveBeenCalledTimes(1);
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({grantId:fixture.founder.grantId,purpose:"sign_in"}),expect.anything(),expect.anything());
  });

  it("consumes before exchange, returns once under concurrency and never writes creator data", async () => {
    const ticket = "/super-admin/inbox/" + randomUUID();
    const { finish, binding } = await entry({ purpose:"sign_in", origin, returnPath:ticket });
    const {rows:[pending]} = await db.query("SELECT *,expires_at-created_at AS ttl FROM ops.auth_attempts");
    expect(pending.ttl.minutes).toBe(5);
    expect(pending.verifier_ciphertext.length).toBeGreaterThan(32);
    expect(JSON.stringify(pending)).not.toContain(binding);
    verify.mockImplementationOnce(async () => {
      const {rows:[used]} = await db.query("SELECT verifier_ciphertext,consumed_at FROM ops.auth_attempts");
      expect(used.verifier_ciphertext).toBeNull();
      expect(used.consumed_at).toBeInstanceOf(Date);
      return founder;
    });
    const results = await Promise.allSettled([finish(),finish()]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.find(r=>r.status==="fulfilled")).toMatchObject({value:{
      grantId:fixture.founder.grantId,grantVersion:"1",purpose:"sign_in",returnPath:ticket }});
    expect(verify).toHaveBeenCalledOnce();
    await expect(finish()).rejects.toMatchObject({status:403});
    const audit = await db.query("SELECT outcome_code,request_key FROM ops.audit_events WHERE id=$1 AND event_type='google_verification'",[pending.id]);
    expect(audit.rows).toEqual([{outcome_code:"allowed",request_key:null}]);
    const counts = await db.query("SELECT (SELECT count(*) FROM public.auth_user)::int AS users, (SELECT count(*) FROM public.creator_accounts)::int AS accounts, (SELECT count(*) FROM public.auth_session)::int AS sessions");
    expect(counts.rows).toEqual([{users:2,accounts:4,sessions:0}]);
  });

  it.each(["cancelled","duplicate code","binding","provider failure","token from creator","wrong subject","unmanaged route"])(
    "rejects %s and burns that browser attempt", async reason => {
      const {auth,url,binding,finish} = await entry();
      const bad = new URL(url);
      if (reason==="cancelled") { bad.searchParams.delete("code");bad.searchParams.set("error","access_denied"); }
      if (reason==="duplicate code") bad.searchParams.append("code","again");
      if (reason==="unmanaged route") bad.pathname="/api/explorers/v1/auth/claim";
      if (reason==="provider failure") verify.mockRejectedValueOnce(new Error("private"));
      if (reason==="wrong subject") verify.mockResolvedValueOnce({...founder,subject:"other"});
      if (reason==="token from creator") verify.mockResolvedValueOnce({...founder,issuer:"https://unrelated.invalid"});
      await expect(auth.finishAdminAuth(bad,reason==="binding"?"Y".repeat(43):binding,null)).rejects.toMatchObject({status:403});
      await expect(finish()).rejects.toMatchObject({status:403});
      expect((await db.query("SELECT * FROM ops.admin_sessions WHERE revoked_at IS NULL")).rowCount).toBe(1);
      expect((await db.query("SELECT * FROM ops.audit_events WHERE outcome_code='denied'")).rowCount).toBeGreaterThan(0);
      expect((await db.query("SELECT id FROM public.auth_user ORDER BY id")).rows).toEqual([{id:fixture.creator},{id:fixture.emptySignup.userId}].sort((a,b)=>a.id.localeCompare(b.id)));
      expect((await db.query("SELECT * FROM public.creator_accounts")).rowCount).toBe(4);
      await expect((await entry()).finish()).resolves.toMatchObject({purpose:"sign_in"});
    });

  it("disables the affected grant on changed email and invalidates all its pending work", async () => {
    const initial = await entry();
    const other = await entry();
    verify.mockResolvedValueOnce({...founder,email:"changed@gmail.com"});
    await expect(initial.finish()).rejects.toMatchObject({status:403});
    await expect(other.finish()).rejects.toMatchObject({status:403});
    expect((await db.query("SELECT * FROM ops.admin_sessions WHERE revoked_at IS NULL")).rowCount).toBe(0);
    expect((await db.query("SELECT * FROM ops.auth_attempts")).rowCount).toBe(0);
    expect((await db.query("SELECT version,revoked_at FROM ops.admin_grants WHERE id=$1",[fixture.founder.grantId])).rows[0])
      .toMatchObject({version:"2",revoked_at:expect.any(Date)});
  });

  it.each(["missing","malformed","duplicate"])("discards the identified verifier on a %s browser cookie", async flaw => {
    const auth = service(), handoff = vi.fn(async () => {});
    const app = express().use("/api/explorers/v1/admin", adminAuthRouter({ origin, auth, handoff }));
    const result = await request(app).post("/api/explorers/v1/admin/auth/start").set("Origin",origin).send({}).expect(303);
    const state = new URL(result.headers.location).searchParams.get("state");
    const cookie = result.headers["set-cookie"][0].split(";")[0];
    const invalid = flaw === "missing" ? "ordinary=x" : flaw === "malformed" ? cookie.split("=")[0]+"=bad" : cookie+"; "+cookie;
    const url = "/api/explorers/v1/admin/auth/callback/google?code=sample&state=" + state;
    await request(app).get(url).set("Cookie",invalid).expect(403);
    await request(app).get(url).set("Cookie",cookie).expect(403);
    expect(verify).not.toHaveBeenCalled();
    expect(handoff).not.toHaveBeenCalled();
    expect((await db.query("SELECT * FROM ops.auth_attempts WHERE verifier_ciphertext IS NOT NULL")).rowCount).toBe(0);
  });

  it.each(["encryption","pins"])("audits an unavailable %s key after restarting the process", async missing => {
    const {url,binding,finish} = await entry();
    const rotated = missing === "pins" ? {...keys,pins:{4:"ae".repeat(32)},pinVersion:4}
      : {...keys,encryption:{4:"ae".repeat(32)},encryptionVersion:4};
    const auth = createAdminAuth({ pool, keys:rotated, origin, creatorClientId:"public", clientId:"private",clientSecret:"synthetic" },provider);
    await expect(auth.finishAdminAuth(url,binding,null)).rejects.toMatchObject({status:503});
    await expect(finish()).rejects.toMatchObject({status:403});
    expect(verify).not.toHaveBeenCalled();
    expect((await db.query("SELECT * FROM ops.audit_events WHERE outcome_code='denied'")).rowCount).toBe(1);
  });

  it("closes other sessions when the pinned address changes during a revoked inspection", async () => {
    const session = fixture.founder;
    await db.query(`INSERT INTO ops.admin_sessions
      (grant_id,grant_version,token_digest,last_activity_at,verified_at,idle_expires_at,expires_at)
      VALUES ($1,1,sha256('other-device'),now(),now(),now()+interval '10 minutes',now()+interval '1 hour')`,
      [session.grantId]);
    const check = await entry({ purpose:"inspection", origin, session, accountId:fixture.linked, purposeDigest:randomBytes(32) });
    verify.mockImplementationOnce(async () => {
      await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[session.sessionId]);
      return {...founder,email:"changed@gmail.com"};
    });
    await expect(check.finish()).rejects.toMatchObject({status:403});
    expect((await db.query("SELECT FROM ops.admin_sessions WHERE revoked_at IS NULL")).rowCount).toBe(0);
    expect((await db.query("SELECT FROM ops.admin_grants WHERE revoked_at IS NULL")).rowCount).toBe(0);
    expect((await db.query("SELECT FROM ops.audit_events WHERE reason_code='address_changed' AND outcome_code='denied'")).rowCount).toBe(1);
  });

  it("rejects a revoked inspection session when Google returns and checks the clock again", async () => {
    const intent = {purpose:"inspection",origin,session:fixture.founder,accountId:fixture.linked,purposeDigest:randomBytes(32)} as const;
    const check = await entry(intent);
    verify.mockImplementationOnce(async () => {
      await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[fixture.founder.sessionId]);
      return founder;
    });
    await expect(check.finish()).rejects.toMatchObject({status:403});
  });

  it("blocks a grant revoked mid-exchange", async () => {
    const {finish}=await entry();
    verify.mockImplementationOnce(async () => {
      await db.query("UPDATE ops.admin_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL");
      return founder;
    });
    await expect(finish()).rejects.toMatchObject({status:403});
  });

  it("rejects expired attempts without sending code to the provider and erases the verifier", async () => {
    const {finish} = await entry();
    // Install a historical pending fixture using the original digests.
    await db.query(`WITH old AS (DELETE FROM ops.auth_attempts RETURNING *)
      INSERT INTO ops.auth_attempts(id,grant_id,grant_version,purpose,state_digest,nonce_digest,
        browser_binding_digest,verifier_ciphertext,created_at,expires_at)
      SELECT id,grant_id,grant_version,purpose,state_digest,nonce_digest,browser_binding_digest,
        verifier_ciphertext,now()-interval '6 minutes',now()-interval '1 minute' FROM old`);
    await expect(finish()).rejects.toMatchObject({status:403});
    expect(verify).not.toHaveBeenCalled();
    expect((await db.query("SELECT * FROM ops.auth_attempts")).rowCount).toBe(0);
  });

  it("binds an inspection to its exact account, purpose and session generation", async () => {
    const session = fixture.founder;
    const input = {purpose:"inspection", origin, session, accountId:fixture.linked, purposeDigest:randomBytes(32)} as const;
    const wrong = await entry(input);
    await expect(wrong.auth.finishAdminAuth(wrong.url,wrong.binding,{...session,sessionGeneration:"2"}))
      .rejects.toMatchObject({status:403});
    const check = await entry(input);
    await expect(check.finish()).resolves.toMatchObject({purpose:input.purpose,accountId:input.accountId,
      purposeDigest:input.purposeDigest,returnPath:"/super-admin/accounts/"+fixture.linked});
    expect(verify).toHaveBeenCalledOnce();
  });

  it("returns to the bound preview without dispatching a change", async () => {
    const session = fixture.founder;
    const previewId=randomUUID(),actionId=randomUUID();
    await db.query(`INSERT INTO ops.actions
      (id,actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,request_digest,
       preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,target_type,target_id,subject_uuid,expected_target_version)
      VALUES ($1,$2,1,$3,1,gen_random_uuid(),1,sha256('request'),'fixture','edit_profile','test',$4,
        now()+interval '5 minutes','account',$5::uuid::text,$5,'r1')`,
      [actionId,session.grantId,session.sessionId,previewId,fixture.linked]);
    const intent = {purpose:"reauthenticate",origin,session,actionId,previewId} as const;
    await expect(entry({...intent,previewId:randomUUID()})).rejects.toMatchObject({status:403});
    await expect((await entry(intent)).finish()).resolves.toMatchObject({purpose:intent.purpose,actionId,previewId,
      returnPath:"/super-admin/audit/"+previewId});
    expect((await db.query("SELECT receipt_state FROM ops.actions WHERE id=$1",[actionId])).rows[0].receipt_state).toBe("previewed");
  });
});
