import {createHmac, randomUUID} from "node:crypto";
import request from "supertest";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {phaseDatabase} from "./database";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET: "integration-secret-".repeat(4),
  GOOGLE_CLIENT_ID: "fixture-google-id", GOOGLE_CLIENT_SECRET: "fixture-google-secret",
});
const base = "/api/explorers/v1/";
let db: Awaited<ReturnType<typeof phaseDatabase>>;
let server: ReturnType<typeof createCanonicalApp>;
async function login() {
  const id = randomUUID();
  await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Person',$2)",[id,id+"@example.invalid"]);
  await db.owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$2,now())",[randomUUID(),id]);
  const auth = await server.auth.$context;
  const session = await auth.internalAdapter.createSession(id,false);
  const sig = createHmac("sha256",config.secret).update(session.token).digest("base64");
  const cookie = auth.authCookies.sessionToken.name+"="+session.token+"."+sig;
  const get = (path = "viewer") => request(server.app).get(base+path).set("Cookie",cookie);
  const preflight = await get();
  const intent = preflight.headers["x-viewer-intent"] || "missing";
  const publish = (key = randomUUID(), body: object = {intent:"publish"}) =>
    request(server.app).post(base+"publisher").set("Cookie",cookie).set("Origin",config.baseURL)
      .set("X-Viewer-Intent",intent).set("Idempotency-Key",key).send(body);
  return {id,get,publish,cookie,intent,sessionId:session.id};
}

describe.sequential("M2.1 viewer and explicit publisher",()=>{
  beforeAll(async()=>{
    db=await phaseDatabase();
    server=createCanonicalApp(db.runtime,config);
  },60_000);
  afterAll(async()=>{await db?.close();});

  it("old_tab_during_signin and private_actions_need_no_publisher",async()=>{
    const {get,id,cookie,publish}=await login();
    const [view,old,again]=await Promise.all([get(),get("me"),get()]);
    expect([view.status,old.status,again.status]).toEqual([200,409,200]);
    expect(view.body).toEqual({loginId:id,publisherId:null,state:"viewer"});
    expect(view.headers["cache-control"]).toContain("no-store");
    expect(old.body.error.code).toBe("PUBLISHER_REQUIRED");
    expect(old.headers["cache-control"]).toContain("no-store");
    await request(server.app).get(base+"viewer").expect(401);
    await get().set("Cookie",cookie+"; "+cookie).expect(401);
    await get().set("x-account-id",randomUUID()).expect(401);
    await get().query({userId:id}).expect(422);
    await publish().set("Origin","https://other.invalid").expect(403);
    await publish(randomUUID(),{intent:"publish",userId:id}).expect(422);
    await publish(randomUUID(),{}).expect(422);
    const counts=await db.owner.query(`SELECT
      (SELECT count(*)::int FROM creator_accounts) publishers,
      (SELECT count(*)::int FROM sample_seeding_receipts) samples,
      (SELECT count(*)::int FROM command_receipts) commands`);
    expect(counts.rows[0]).toEqual({publishers:0,samples:0,commands:0});
  });

  it("binds publication to the same session that opened the form",async()=>{
    const first=await login(), second=await login();
    await second.publish().unset("X-Viewer-Intent").expect(403);
    await second.publish().set("X-Viewer-Intent",first.intent).expect(403);
    expect((await second.get()).body.state).toBe("viewer");
  });

  it("serializes concurrent workspaces, replays the same binding and refuses stale owners",async()=>{
    const {get,id,publish}=await login();
    const key=randomUUID();
    const results=await Promise.all([publish(key),publish(key),publish()]);
    expect(results.map(r=>r.status)).toEqual([200,200,200]);
    const account=results[0].body.account;
    expect(account).toMatchObject({accountType:"Personal",publicProfile:false,onboardingStatus:"incomplete",handle:null});
    expect(results.every(r=>r.body.account.id===account.id)).toBe(true);
    expect((await get()).body).toEqual({loginId:id,publisherId:account.id,state:"publisher"});
    expect((await get("me")).body.account).toEqual(account);
    expect((await db.owner.query(`SELECT count(*)::int AS categories,bool_or(is_public) AS visible
      FROM account_category_settings JOIN account_presentation USING(account_id) WHERE account_id=$1`,[account.id])).rows[0])
      .toEqual({categories:9,visible:false});
    expect((await db.owner.query("SELECT account_id FROM initial_account_bindings WHERE user_id=$1",[id])).rows)
      .toEqual([{account_id:account.id}]);
    await db.owner.query("UPDATE creator_accounts SET status='suspended',suspended_at=now() WHERE id=$1",[account.id]);
    expect((await get()).body.state).toBe("restricted");
    await publish(key).expect(403);
    await get("me").expect(403);
  });

  it("rechecks a competing claim under the login lock without giving runtime access to proof data",async()=>{
    const {get,id,publish,sessionId}=await login();
    const publication=randomUUID();
    const account=(await db.owner.query("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id")).rows[0].id;
    await db.owner.query("INSERT INTO profile_editions(account_id,revision,publication_id,status,source_ref) VALUES ($1,1,$2,'published',$3)",
      [account,publication,randomUUID()]);
    const client=await db.owner.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM auth_user WHERE id=$1 FOR NO KEY UPDATE",[id]);
      await client.query("INSERT INTO profile_claims(account_id,user_id,expected_revision,publication_id) VALUES ($1,$2,1,$3)",[account,id,publication]);
      const pending=publish().then(r=>r.status);
      await expect.poll(async()=> (await client.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))")).rows[0].n,
        {timeout:1600,interval:25}).toBeGreaterThan(0);
      await client.query("COMMIT");
      expect(await pending).toBe(403);
    } finally { await client.query("ROLLBACK"); client.release(); }
    expect((await get()).body).toEqual({loginId:id,publisherId:null,state:"claim-pending"});
    await expect(db.runtime.query("SELECT * FROM profile_claims")).rejects.toMatchObject({code:"42501"});
    expect((await db.runtime.query("SELECT phase1_claim_state($1,$2) AS state",[id,sessionId+"-wrong"])).rows[0].state).toBeNull();
    await db.owner.query("UPDATE profile_claims SET state='conflict' WHERE user_id=$1",[id]);
    expect((await get()).body.state).toBe("restricted");
    await publish().expect(403);
    expect((await db.owner.query("SELECT 1 FROM initial_account_bindings WHERE user_id=$1",[id])).rowCount).toBe(0);
  });

  it("refuses to publish another profile after a cookie switch at the same revision",async()=>{
    const first=await login(), second=await login();
    const a=(await first.publish().expect(200)).body.account;
    const b=(await second.publish().expect(200)).body.account;
    expect(b.revision).toBe(a.revision);
    const input={expectedRevision:a.revision,handle:"maya"+randomUUID().slice(0,8),
      displayName:"Maya",accountType:"Personal",publicProfile:true};
    const save=()=>request(server.app).patch(base+"account")
      .set("Cookie",second.cookie).set("Origin",config.baseURL);
    await save().set("X-Expected-Profile",a.id).send(input).expect(409);
    await save().send(input).expect(409);
    expect((await first.get("me")).body.account).toEqual(a);
    expect((await second.get("me")).body.account).toEqual(b);
    await save().set("X-Expected-Profile",b.id).send(input).expect(200);
  });

  it("reserves a disconnected login without exposing the former account",async()=>{
    const {id,get,publish}=await login();
    const account=(await db.owner.query("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id")).rows[0].id;
    await db.owner.query("INSERT INTO binding_history(user_id,account_id,action_id,state) VALUES ($1,$2,$3,'released')",
      [id,account,randomUUID()]);
    expect((await get()).body).toEqual({loginId:id,publisherId:null,state:"restricted"});
    await get("me").expect(403);
    await publish().expect(403);
  });

  it("preserves recovery for a pending deletion and denies publisher writes",async()=>{
    const {get,publish,id}=await login();
    const {account}= (await publish().expect(200)).body;
    await db.owner.query("UPDATE creator_accounts SET status='pending_deletion',deletion_requested_at=now() WHERE id=$1",[account.id]);
    await db.owner.query("UPDATE user_security_state SET blocked_at=now() WHERE user_id=$1",[id]);
    expect((await get()).body).toEqual({loginId:id,publisherId:account.id,state:"recovery"});
    await get("me").expect(403);
    await publish().expect(403);
  });

  it.each(["revoked","expired","unlinked"])("rejects a %s session",async(reason)=>{
    const {get,id,publish}=await login();
    if(reason==="expired") await db.owner.query("UPDATE auth_session SET expires_at=now()-interval '1 day' WHERE user_id=$1",[id]);
    if(reason==="revoked") await db.owner.query("UPDATE user_security_state SET session_version=session_version+1 WHERE user_id=$1",[id]);
    if(reason==="unlinked") await db.owner.query("DELETE FROM auth_account WHERE user_id=$1",[id]);
    await get().expect(reason==="unlinked"?403:401);
    await get("me").expect(reason==="unlinked"?403:401);
    await publish().expect(401);
  });
});
