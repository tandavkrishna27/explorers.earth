import {createHmac,randomBytes,randomUUID} from "node:crypto";
import request from "supertest";
import {beforeAll,afterAll} from "vitest";
import {phaseDatabase} from "./database";
import {createOwnerFixture} from "../explorers/ownerFixture";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {sharingKeys} from "../../application/phase1/invitations";

export const attendanceAuthConfig=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET:"local-attendance-test-".repeat(4),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
const base="/api/explorers/v1/";
type Login=Awaited<ReturnType<typeof createOwnerFixture>>;

export function attendanceSuite(){
  let db:Awaited<ReturnType<typeof phaseDatabase>>,server:ReturnType<typeof createCanonicalApp>;
  let host:Login,a:Login,b:Login,c:Login,offeringId:string;
  const sharing=sharingKeys(randomBytes(32));
  const post=(path:string,actor:Login,key:string=randomUUID())=>request(server.app).post(base+path)
    .set("Cookie",actor.cookie).set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",key);

  const patch=(path:string,actor:Login)=>request(server.app).patch(base+path)
    .set("Cookie",actor.cookie).set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",randomUUID());
  const login=()=>createOwnerFixture(db.owner,server,attendanceAuthConfig.secret,"attendee");
  const viewerLogin=async():Promise<Login>=>{
    const userId=randomUUID();
    await db.owner.query("INSERT INTO auth_user(id,name,email,email_verified) VALUES($1,'Viewer',$2,true)",
      [userId,userId+"@example.invalid"]);
    await db.owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$2,now())",
      [randomUUID(),userId]);
    const auth=await server.auth.$context;
    const session=await auth.internalAdapter.createSession(userId,false);
    const signature=createHmac("sha256",attendanceAuthConfig.secret).update(session.token).digest("base64");
    const cookie=auth.authCookies.sessionToken.name+"="+session.token+"."+signature;
    return {userId,accountId:"",revision:0,cookie,sessionId:session.id};
  };
  beforeAll(async()=>{
    db=await phaseDatabase();
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    server=createCanonicalApp(db.runtime,attendanceAuthConfig,{accessRehearsal:true,experienceCatalog:true,hosting:true,
      participation:true,guidePlanWriter:true,trips:true,explore:true,sharing,logisticsKeys:{version:1,keys:new Map([[1,randomBytes(32)]])}});
    host=await login(); a=await login(); b=await login(); c=await login();
    await db.owner.query("UPDATE auth_user SET email_verified=true");
    await db.owner.query("UPDATE creator_accounts SET display_name='Alex' WHERE id IN ($1,$2,$3)",[a.accountId,b.accountId,c.accountId]);
    await db.owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[host.accountId]);
    // Only this disposable database rehearses the future public category activation.
    await db.owner.query("ALTER TABLE account_category_settings DROP CONSTRAINT experience_setting_hidden");
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='experiences'",[host.accountId]);
    offeringId=(await post("offerings",host).send({title:"Walk",family:"outdoor"}).expect(200)).body.offeringId;
    await db.owner.query(`UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1
      WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1 OR offering_id=$2)`,[host.accountId,offeringId]);
  },60000);
  afterAll(async()=>{await db?.close()});

  return async function fixture(mode="instant",capacity:number|null=1){
    const at=(time:string)=>({date:"2035-01-10",time,zone:"Asia/Makassar"});
    const {body:{targetId,revision}}=await post("offerings/"+offeringId+"/runs",host).send({
      mode:"cohort",start:at("06:00"),end:at("10:00"),logistics:{meeting:"Secret meeting"},sessions:[]
    }).expect(200);
    const sql=db.owner;
    const {rows:[access]}=await sql.query(`UPDATE resource_access SET audience='public',published_at=now(),
      revision=revision+1 WHERE target_id=$1 RETURNING revision::int`,[targetId]);
    const setMode=(value:string)=>sql.query(`UPDATE participation_targets SET capacity=$2,mode=$3,
      invites_enabled=true WHERE target_id=$1`,[targetId,capacity,value]);
    await setMode(mode);
    const versions={expectedAccessRevision:access.revision,expectedScheduleRevision:revision};
    const path="participation/"+targetId;
    const decide=(actor:Login,action:string,extra={},key?:string)=>post(path+"/decision",actor,key)
      .send({action,...versions,...extra});
    const get=(path:string,actor?:Login)=>{
      const call=request(server.app).get(base+path);
      return actor?call.set("Cookie",actor.cookie):call;
    };
    const logistics=(actor:Login,id=targetId)=>request(server.app).get(base+"participation/"+id+"/logistics").set("Cookie",actor.cookie);
    const subject=async(actor:Login)=>(await sql.query(`SELECT roster_subject_id AS "rosterSubjectId",
      revision::int AS "expectedParticipationRevision" FROM participations WHERE target_id=$1 AND user_id=$2`,
      [targetId,actor.userId])).rows[0];
    const confirmed=async()=>(await sql.query(`SELECT user_id FROM participations
      WHERE target_id=$1 AND state='confirmed' ORDER BY user_id`,[targetId])).rows.map(row=>row.user_id);
    const invite=async(actor:Login)=>{
      const {body:{id}}=await post("targets/"+targetId+"/invitations",host).send({
        role:"participant",email:actor.userId+"@example.invalid",expectedRevision:access.revision
      }).expect(200);
      const {rows:[row]}=await sql.query("SELECT * FROM invitations WHERE id=$1",[id]);
      const {token}=sharing.open(row.address_ciphertext,row.key_version,id,row.generation);
      const accept=(key?:string)=>post("invitations/"+id+"/decision",actor,key).send({action:"accept",token,...versions});
      return {id,accept,token};
    };
    return {app:server.app,viewerLogin,offeringId,host,a,b,c,sql,targetId,decide,logistics,subject,confirmed,invite,setMode,post,patch,get,versions,sharing,db,login};
  };
}
