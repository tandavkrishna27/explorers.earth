import {ExplorersRecommendationRepository} from "../../repositories/explorersRecommendationRepository";
import {createDeliveryWorker,type Message} from "../../workers/phase1Delivery";
import {randomBytes,randomUUID} from "node:crypto";
import request from "supertest";
import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {phaseDatabase} from "./database";
import {createOwnerFixture} from "../explorers/ownerFixture";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {sharingKeys} from "../../application/phase1/invitations";

const config=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
 EXPLORERS_AUTH_SECRET:"local-sharing-test-".repeat(4),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
const base="/api/explorers/v1/";
describe.sequential("M2.5 exact sharing",()=>{
 let db:Awaited<ReturnType<typeof phaseDatabase>>,server:ReturnType<typeof createCanonicalApp>;
 let owner:Awaited<ReturnType<typeof createOwnerFixture>>,recipient:typeof owner;
 const keys=sharingKeys(randomBytes(32)),list=randomUUID();
 let targetId:string,expectedRevision:number,email:string;
 const post=(path:string,cookie=owner.cookie,key=randomUUID())=>request(server.app).post(base+path)
   .set("Cookie",cookie).set("Origin",config.baseURL).set("Idempotency-Key",key);
 const view=()=>request(server.app).get(base+"targets/"+targetId+"/view");
 const change=async(audience:string,published=true)=>{
   const r=await request(server.app).patch(base+"targets/"+targetId+"/access").set("Cookie",owner.cookie)
     .set("Origin",config.baseURL).set("Idempotency-Key",randomUUID()).send({expectedRevision,audience,published}).expect(200);
   expectedRevision=r.body.revision;
 };
 const link=(action:string)=>post("targets/"+targetId+"/links").send({action,expectedRevision});
 const invite=(role:string,extra={})=>post("targets/"+targetId+"/invitations").send({role,email,expectedRevision,...extra});
 const tokenFor=async(id:string)=>{
   const {rows:[row]}=await db.owner.query("SELECT * FROM invitations WHERE id=$1",[id]);
   return keys.open(row.address_ciphertext,row.key_version,id,row.generation).token;
 };
 beforeAll(async()=>{
   db=await phaseDatabase();
   await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
   server=createCanonicalApp(db.runtime,config,{accessRehearsal:true,sharing:keys});
   owner=await createOwnerFixture(db.owner,server,config.secret,"owner");
   recipient=await createOwnerFixture(db.owner,server,config.secret,"viewer");
   email=recipient.userId+"@example.invalid";
   await db.owner.query("UPDATE auth_user SET email_verified=true");
   await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Private reads','reads',1)",[list,owner.accountId]);
   const preview=await request(server.app).get(base+"targets/collection/"+list+"/access").set("Cookie",owner.cookie).expect(200);
   targetId=preview.body.targetId;expectedRevision=preview.body.revision;
 },60000);
 afterAll(async()=>{await db?.close()});
 it("qr_never_revives across rotation, revoke, reissue and audience changes",async()=>{
   await invite("viewer").expect(404);
   await change("link");
   const url=(await link("issue").expect(200)).body.url;
   expect((await link("issue").expect(200)).body.url).toBe(url);
   const token=new URL(url).hash.slice(1);
   const exchange=()=>post("links/exchange","").send({targetId,token});
   const {body:{proof}}=await exchange().expect(200);
   await view().expect(401);
   await view().set("X-View-Proof",proof).expect(200).expect("Cache-Control",/no-store/);
   await view().set("X-View-Proof",proof+"0").expect(404);
   await request(server.app).get(base+"targets/"+randomUUID()+"/view").set("X-View-Proof",proof).expect(404);
   await link("rotate").expect(200);
   await view().set("X-View-Proof",proof).expect(404);
   await link("revoke").expect(200);
   await link("issue").expect(200);
   await exchange().expect(404);
   await change("invited");
   await exchange().expect(404);
 });
 it("forwarded_invite, scanner_get_is_inert, wrong_verified_account and resend_rotation",async()=>{
   await invite("viewer",{email:owner.userId+"@example.invalid"}).expect(422);
   const {body:{id}}=await invite("viewer").expect(200);
   await post("grants/"+id+"/revoke").send({}).expect(409);
   const token=await tokenFor(id);
   await request(server.app).get(base+"invitations/"+id+"/preview").expect(404);
   await post("invitations/"+id+"/preview").send({token}).expect(404);
   await post("invitations/"+id+"/decision").send({action:"accept",token}).expect(404);
   await invite("viewer",{invitationId:id,generation:1}).expect(200);
   await post("invitations/"+id+"/preview",recipient.cookie).send({token}).expect(404);
   expect((await db.owner.query("SELECT * FROM access_grants")).rowCount).toBe(0);
   const next=await tokenFor(id);
   const sent:Message[]=[];
   await db.owner.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
   const worker=createDeliveryWorker(await db.deliveryLogin(),{
     deduplicates:true,invitation:{origin:"https://example.invalid",open:keys.open},
     async send(message){sent.push(message);return "sent";}
   },{EXPLORERS_MAINTENANCE_PAUSED:"RUNNING"});
   await worker.tick();
   await worker.drain();
   expect(sent).toEqual([expect.objectContaining({to:email,invitationUrl:"https://example.invalid/recommendations/invite#"+next})]);
   const exchange=await post("invitations/"+id+"/exchange","").send({token:next}).expect(200);
   const cookie=recipient.cookie+"; "+exchange.headers["set-cookie"][0].split(";")[0];
   await post("invitations/"+id+"/preview",cookie).send(exchange.body).expect(200).expect("Cache-Control",/no-store/);
   await post("invitations/"+id+"/decision",cookie).send({...exchange.body,action:"decline"}).expect(200);
 });
 it("expired_same_instant and accepted_editor_survives_deadline with independent roles",async()=>{
   const {body:{id}}=await invite("editor").expect(200);
   const other=(await invite("viewer").expect(200)).body.id;
   const token=await tokenFor(id),expired=await tokenFor(other);
   const key=randomUUID();
   const accept=()=>post("invitations/"+id+"/decision",recipient.cookie,key).send({token,action:"accept"});
   await Promise.all([accept().expect(200),accept().expect(200)]);
   await db.owner.query("UPDATE invitations SET issued_at=now()-interval '2 days',expires_at=now()");
   await post("invitations/"+other+"/decision",recipient.cookie).send({token:expired,action:"accept"}).expect(404);
   expect((await db.owner.query("SELECT * FROM access_grants")).rowCount).toBe(1);
   const access=await view().set("Cookie",recipient.cookie).expect(200);
   expect(access.body.grants).toEqual([{id,role:"editor"}]);
   await post("invitations/"+id+"/decision").send({action:"revoke"}).expect(409);
   await post("grants/"+id+"/revoke",recipient.cookie).send({}).expect(200);
   await view().set("Cookie",recipient.cookie).expect(404);
 });
 it("allows only the scoped editor to open an invited draft and the owner to revoke it",async()=>{
   await change("invited",false);
   await invite("viewer").expect(404);
   const {body:{id}}=await invite("editor").expect(200);
   const before=await post("invitations/"+id+"/preview",recipient.cookie).send({token:await tokenFor(id)}).expect(200);
   expect(before.body.title).toBe("Private draft");
   await post("invitations/"+id+"/decision",recipient.cookie).send({token:await tokenFor(id),action:"accept"}).expect(200);
   await view().set("Cookie",recipient.cookie).expect(200);
   const path=base+"targets/"+targetId+"/invitations";
   await request(server.app).get(path).set("Cookie",recipient.cookie).expect(404);
   const roster=await request(server.app).get(path).set("Cookie",owner.cookie).expect(200);
   expect(roster.body.invitations).toContainEqual(expect.objectContaining({id,email,state:"accepted"}));
   expect(JSON.stringify(roster.body)).not.toContain("ciphertext");
   await post("grants/"+id+"/revoke").send({}).expect(200);
   await view().set("Cookie",recipient.cookie).expect(404);
 });
 it("purging one list retires invitations, jobs and access without touching the recipient",async()=>{
   const {body:{id}}=await invite("editor").expect(200);
   const token=await tokenFor(id);
   const event=randomUUID();
   await db.owner.query("INSERT INTO change_events(id,target_id,action_id,event_type,subject_key,revision) VALUES($1,$2,$1,'schedule',$1,1)",[event,targetId]);
   await db.owner.query("INSERT INTO deliveries(event_id,user_id,channel) VALUES($1,$2,'email')",[event,recipient.userId]);
   const repo=new ExplorersRecommendationRepository(db.runtime);
   const counts=async()=> (await db.owner.query(`SELECT
     (SELECT count(*)::int FROM content_targets WHERE id=$1) AS targets,
     (SELECT count(*)::int FROM invitations WHERE id=$2) AS invitations,
     (SELECT count(*)::int FROM deliveries WHERE invite_id=$2) AS jobs,
     (SELECT count(*)::int FROM creator_accounts WHERE id=$3 AND status='active') AS recipients`,
     [targetId,id,recipient.accountId])).rows[0];
   expect(await counts()).toMatchObject({targets:1,invitations:1,recipients:1});
   expect((await counts()).jobs).toBeGreaterThan(0);
   const revision=Number((await db.owner.query("SELECT revision FROM collections WHERE id=$1",[list])).rows[0].revision);
   const key=randomUUID();
   await repo.purgeCollection(owner.accountId,list,revision,key);
   await expect(repo.purgeCollection(owner.accountId,list,revision,key)).resolves.toMatchObject({deleted:true});
   expect((await db.owner.query("SELECT state FROM deliveries WHERE event_id=$1",[event])).rows).toEqual([{state:"skipped"}]);
   expect(await counts()).toEqual({targets:0,invitations:0,jobs:0,recipients:1});
   await post("invitations/"+id+"/preview",recipient.cookie).send({token}).expect(404);
 });
});
