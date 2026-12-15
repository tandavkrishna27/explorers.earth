import { randomBytes,randomUUID,createHash } from "node:crypto";
import pg from "pg";
import { afterAll,beforeAll,beforeEach,describe,expect,it } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { provisionAdminRoles } from "../../db/adminRoles";
import { seedAdminScenario } from "./fixtures";
import { pin,seal,type AuthKeys } from "../../admin/auth/keys";
import { createAdminAuth, type StartIntent } from "../../admin/auth/attempts";
import { createSessions } from "../../admin/auth/sessions";
import { auditEndpoint,loadSettings } from "../../admin/settings";

const origin="https://ee-session.test.invalid";
const founder={issuer:"https://accounts.google.com",subject:"87654",email:"founder@gmail.com"};
const keys:AuthKeys={environment:"test",pinVersion:1,encryptionVersion:1,
  pins:{1:"ab".repeat(32)},encryption:{1:"cd".repeat(32)}};
const name="admin_session_"+randomUUID().replaceAll("-","");
const url=validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST??"");
const cluster=new pg.Pool({connectionString:url.href,max:1});
let db:pg.Pool,command:pg.Pool,reader:pg.Pool;
const roles:string[]=[];
let fixture:Awaited<ReturnType<typeof seedAdminScenario>>;
let sessions:ReturnType<typeof createSessions>;
const digest=(b:string)=>createHash("sha256").update(b).digest();

async function login(intent:StartIntent={purpose:"sign_in",origin}) {
  const auth=createAdminAuth({keys,pool:command,origin,creatorClientId:"user",clientId:"admin",clientSecret:"synthetic"},{
    authorization:async({state})=>new URL(origin+"/?state="+state),verify:async()=>founder,
  });
  const redirect=await auth.startAdminAuth(intent);
  const callback=new URL(origin+"/api/explorers/v1/admin/auth/callback/google?code=fake&state="+redirect.location.searchParams.get("state"));
  return auth.finishAdminAuth(callback,redirect.browserBinding,intent.purpose==="sign_in"?null:intent.session);
}

describe.sequential("F5 founder session lifecycle",()=>{
  beforeAll(async()=>{
    await cluster.query("CREATE DATABASE "+name);
    const conn=new URL(url);conn.pathname="/"+name;
    db=new pg.Pool({connectionString:conn.href,max:3});
    await migrateMusicDatabase(db);
    const runtime="session_fixture_"+process.pid;
    await provisionMusicRuntimeLogin(db,{loginRole:runtime,password:randomBytes(32).toString("base64url")});
    roles.push(runtime);
    const c=await db.connect();
    try{await provisionAdminRoles(c);}finally{c.release();}
    async function loginPool(role:string) {
      const password=randomBytes(32).toString("base64url");
      await db.query("CREATE ROLE "+role+"_login LOGIN INHERIT PASSWORD '"+password+"'");
      roles.push(role+"_login");
      await db.query("GRANT "+role+" TO "+role+"_login");
      conn.username=role+"_login";conn.password=password;
      return new pg.Pool({connectionString:conn.href,max:3});
    }
    command=await loginPool("ops_command");reader=await loginPool("ops_reader");
    sessions=createSessions({keys,reader,command,capabilities:["audit"]});
  },120000);
  afterAll(async()=>{
    await reader?.end();await command?.end();await db?.end();
    await cluster.query("DROP DATABASE IF EXISTS "+name);
    for(const role of roles)await cluster.query("DROP ROLE "+role);
    await cluster.end();
  });
  beforeEach(async()=>{
    await db.query("TRUNCATE ops.admin_grants,ops.creator_milestones,ops.profile_provenance,public.auth_user,public.creator_accounts CASCADE");
    const c=await db.connect();
    try{fixture=await seedAdminScenario(c,()=>new Date(Date.now()-1200));}finally{c.release();}
    const id=fixture.founder.grantId;
    await db.query("UPDATE ops.admin_grants SET google_subject_digest=$2,verified_email_digest=$3,verified_email_ciphertext=$4 WHERE id=$1",
      [id,pin(keys,"google_subject",founder.subject),pin(keys,"verified_email",founder.email),seal(keys,"admin_grants.verified_email_ciphertext",id,founder.email)]);
  });
  it("spends one receipt under concurrent handoff and stores no raw token",async()=>{
    const receipt=await login();
    const results=await Promise.allSettled([sessions.issue(receipt,null,"Firefox/122"),sessions.issue(receipt,null,"Firefox/122")]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const token=results.find(r=>r.status==="fulfilled")!.value;
    expect((await db.query("SELECT FROM ops.admin_sessions WHERE token_digest=$1",[digest(token)])).rowCount).toBe(1);
    expect((await db.query("SELECT FROM ops.auth_attempts WHERE id=$1",[receipt.attemptId])).rowCount).toBe(0);
    const live=await sessions.resolve(token);
    expect(live!.session.generation).toBe("1");
    const settings=await loadSettings(live!.ctx,keys);
    expect(settings.email).toBe(founder.email);
    expect(settings.sessions.filter(s=>s.current)).toHaveLength(1);
    expect(JSON.stringify(settings)).not.toContain(token);
  });
  it("rejects a wrong purpose, environment or grant version and a receipt lost to revocation",async()=>{
    const receipt=await login();
    await expect(sessions.issue({...receipt,grantVersion:"2"},null,"")).rejects.toThrow();
    await expect(createSessions({keys:{...keys,environment:"production"},reader,command,capabilities:[]}).issue(receipt,null,"")).rejects.toThrow();
    await db.query("UPDATE ops.admin_grants SET revoked_at=now() WHERE id=$1",[receipt.grantId]);
    await expect(sessions.issue(receipt,null,"")).rejects.toThrow();
  });
  it("does not renew on polling, refreshes on activity, revokes only the other device and ignores stale logout",async()=>{
    const a=await sessions.issue(await login(),null,"");
    const b=await sessions.issue(await login(),null,"");
    const x=(await sessions.resolve(a))!;
    const y=(await sessions.resolve(b))!;
    expect((await sessions.resolve(a))!.session.idleExpiresAt).toBe(x.session.idleExpiresAt);
    const updated=await sessions.change(x,"activity");
    expect(Date.parse(updated!.session.idleExpiresAt)).toBeGreaterThan(Date.parse(x.session.idleExpiresAt));
    expect(updated!.session.expiresAt).toBe(x.session.expiresAt);
    await sessions.change(x,"revoke",y.ctx.sessionId);
    expect(await sessions.resolve(b)).toBeNull();
    await sessions.change(x,"logout");
    expect(await sessions.resolve(a)).toBeNull();
    expect((await db.query("SELECT * FROM public.auth_user")).rowCount).toBe(2);
  });
  it("rotates an inspection, binds purpose, preserves expiry and loses the old credential",async()=>{
    const t=await sessions.issue(await login(),null,"");
    const x=(await sessions.resolve(t))!;
    const proof=await login({purpose:"inspection",origin,session:x.binding,accountId:fixture.linked,purposeDigest:digest("support")});
    await expect(sessions.issue({...proof,purpose:"inspection",accountId:fixture.linked,purposeDigest:digest("diagnosis")},x.binding,"")).rejects.toThrow();
    const rotated=await sessions.issue(proof,x.binding,"");
    const y=(await sessions.resolve(rotated))!;
    expect(y.session).toMatchObject({sessionId:x.ctx.sessionId,generation:"2",expiresAt:x.session.expiresAt});
    expect(await sessions.resolve(t)).toBeNull();
    expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='verified_inspection' AND target_ref=$1 AND account_scope_ref=$2",[fixture.linked,digest("support")])).rowCount).toBe(1);
  });
  it.each([
    [899,1,true],[900,0,false],[28740,60,true],[28800,0,false],
  ])("honors idle and absolute limits after %i seconds",async (elapsed,remaining,live)=>{
    const token=randomBytes(32).toString("base64url");
    const grant=fixture.founder.grantId;
    await db.query("UPDATE ops.admin_grants SET verified_at=now()-interval '9 hours',provisioned_at=now()-interval '9 hours' WHERE id=$1",[grant]);
    await db.query(`WITH dates AS (
      SELECT now()-$3::int*interval '1 second' AS started,now()+$4::int*interval '1 second' AS until
    ) INSERT INTO ops.admin_sessions(grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
      SELECT $1,1,$2,started,greatest(started,until-interval '15 minutes'),started,until,started+interval '8 hours' FROM dates`,
      [grant,digest(token),elapsed,remaining]);
    expect(Boolean(await sessions.resolve(token))).toBe(live);
  });
  it("rejects consumed exchanges with no allowed verification receipt",async()=>{
    const proof=await login();
    await db.query("DELETE FROM ops.audit_events WHERE id=$1",[proof.attemptId]);
    await expect(sessions.issue(proof,null,"")).rejects.toThrow();
  });
  it("paginates audit entries without returning private identifiers in labels",async()=>{
    const token=await sessions.issue(await login(),null,"");
    const live=(await sessions.resolve(token))!;
    await db.query(`INSERT INTO ops.audit_events(environment,actor,request_id,event_type,reason_code,outcome_code)
      SELECT 'test','system',gen_random_uuid(),'auth_denied','scope_required','denied' FROM generate_series(1,33)`);
    const first:any=await auditEndpoint.handler(live.ctx,{filter:"access"},{});
    expect(first.items).toHaveLength(25);
    expect(first.next).toBeTruthy();
    const second:any=await auditEndpoint.handler(live.ctx,{filter:"access",cursor:first.next},{});
    expect(second.items.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(second)).not.toContain(first.items[24].id);
  });
  it("rotates only the reviewed preview and invalidates outstanding entries on shutdown",async()=>{
    const token=await sessions.issue(await login(),null,"");
    const session=(await sessions.resolve(token))!.binding;
    const previewId=randomUUID(),actionId=randomUUID();
    await db.query(`INSERT INTO ops.actions
      (id,actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,request_digest,
       preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,target_type,target_id,subject_uuid,expected_target_version)
      VALUES ($1,$2,1,$3,1,gen_random_uuid(),1,sha256('request'),'fixture','edit_profile','test',$4,
        now()+interval '5 minutes','account',$5::uuid::text,$5,'r1')`,
      [actionId,fixture.founder.grantId,session.sessionId,previewId,fixture.linked]);
    const receipt=await login({purpose:"reauthenticate",origin,session,actionId,previewId});
    await expect(sessions.issue({...receipt,purpose:"reauthenticate",actionId,previewId:randomUUID()},session,"")).rejects.toThrow();
    const rotated=await sessions.issue(receipt,session,"");
    expect(await sessions.resolve(token)).toBeNull();
    expect((await sessions.resolve(rotated))?.session.generation).toBe("2");
    const held=await login();
    expect((await db.query("SELECT receipt_state,session_generation FROM ops.actions WHERE id=$1",[actionId])).rows[0])
      .toEqual({receipt_state:"previewed",session_generation:"2"});
    await command.query("SELECT ops.shutdown_workspace('test')");
    expect(await sessions.resolve(rotated)).toBeNull();
    await expect(sessions.issue(held,null,"")).rejects.toThrow();
    expect((await db.query("SELECT receipt_state FROM ops.actions WHERE id=$1",[actionId])).rows[0].receipt_state).toBe("cancelled");
    expect((await command.query("SELECT ops.shutdown_workspace('test') AS count")).rows[0].count).toBe(0);
  });
  it("rejects a different tab's unfinished sign-in when the founder locks the workspace",async()=>{
    const token=await sessions.issue(await login(),null,"");
    const outstanding=await login();
    await sessions.change((await sessions.resolve(token))!,"logout");
    await expect(sessions.issue(outstanding,null,"")).rejects.toThrow();
  });
  it("denies a late verification after sign-out",async()=>{
    const t=await sessions.issue(await login(),null,"");
    const x=(await sessions.resolve(t))!;
    const proof=await login({purpose:"inspection",origin,session:x.binding,accountId:fixture.linked,purposeDigest:digest("moderation")});
    await sessions.change(x,"logout");
    await expect(sessions.issue(proof,x.binding,"")).rejects.toThrow();
  });
});
