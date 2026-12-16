import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {createDeliveryWorker,type Message} from "../../workers/phase1Delivery";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
let mail:import("pg").Pool;

it("sends the active request to the owner and approval to the participant",async()=>{
  const {host,a,decide,subject,db,sql}=await fixture("request");
  const sent:Message[]=[];
  await sql.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
  const worker=createDeliveryWorker(mail ??= await db.deliveryLogin(),{
    deduplicates:true,async send(message){sent.push(message);return "sent";}
  },{EXPLORERS_MAINTENANCE_PAUSED:"RUNNING"});
  await decide(a,"request").expect(200);
  await worker.tick();
  expect(sent.map(x=>x.to)).toEqual([host.userId+"@example.invalid"]);
  const bell=async()=> (await sql.query("SELECT phase1_bell($1,$2,NULL,10,NULL) AS notification",[host.userId,host.sessionId])).rows;
  expect(await bell()).toHaveLength(1);
  await decide(host,"approve",await subject(a)).expect(200);
  expect(await bell()).toHaveLength(0);
  await worker.tick();
  await worker.drain();
  expect(sent.map(x=>x.to)).toEqual([host.userId+"@example.invalid",a.userId+"@example.invalid"]);
});

it("only the latest participant invitation is delivered and review requires the verified recipient",async()=>{
  const {host,a,b,db,sql,post,invite,targetId,versions,sharing,confirmed}=await fixture("view");
  const {id,token}=await invite(a);
  const preview="invitations/"+id+"/preview";
  await post(preview,b).send({token}).expect(404);
  const {body}=await post(preview,a).send({token}).expect(200);
  expect(body).toMatchObject({role:"participant",title:"Walk",targetId,
    scheduleRevision:versions.expectedScheduleRevision,accessRevision:versions.expectedAccessRevision});
  expect(body).not.toHaveProperty("email");
  const email=a.userId+"@example.invalid";
  await post("targets/"+targetId+"/invitations",host).send({role:"participant",email,
    expectedRevision:versions.expectedAccessRevision,invitationId:id,generation:1}).expect(200);
  await post(preview,a).send({token}).expect(404);
  const {rows:[row]}=await sql.query("SELECT * FROM invitations WHERE id=$1",[id]);
  const next=sharing.open(row.address_ciphertext,row.key_version,id,2).token;
  const sent:Message[]=[];
  await sql.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
  const worker=createDeliveryWorker(mail ??= await db.deliveryLogin(),{
    deduplicates:true,invitation:{origin:"https://example.invalid",open:sharing.open},
    async send(message){sent.push(message);return "sent";}
  },{EXPLORERS_MAINTENANCE_PAUSED:"RUNNING"});
  await worker.tick();
  await worker.drain();
  expect(sent).toEqual([expect.objectContaining({to:email,invitationUrl:"https://example.invalid/recommendations/invite#"+next})]);
  await post("invitations/"+id+"/decision",a).send({action:"decline",token:next}).expect(200);
  await post(preview,a).send({token:next}).expect(404);
  expect(await confirmed()).toEqual([]);
});

it("revoked and expired invitations cannot allocate seats",async()=>{
  const {host,a,sql,post,invite,confirmed}=await fixture();
  const first=await invite(a);
  await post("invitations/"+first.id+"/decision",host).send({action:"revoke"}).expect(200);
  await first.accept().expect(404);
  const second=await invite(a);
  await sql.query("UPDATE invitations SET issued_at=now()-interval '1 day',expires_at=now() WHERE id=$1",[second.id]);
  await second.accept().expect(404);
  await sql.query("UPDATE experience_runs SET revision=revision+1 WHERE target_id=(SELECT target_id FROM invitations WHERE id=$1)",[second.id]);
  expect(await confirmed()).toEqual([]);
});

it("an old acceptance cannot replay after removal or a later renewal",async()=>{
  const {a,host,invite,decide,subject,sql,targetId}=await fixture();
  const key=randomUUID();
  const first=await invite(a);
  await first.accept(key).expect(200);
  await decide(host,"remove",await subject(a)).expect(200);
  await first.accept(key).expect(404);
  await (await invite(a)).accept().expect(200);
  await first.accept(key).expect(404);
  expect((await sql.query("SELECT FROM access_grants WHERE target_id=$1",[targetId])).rowCount).toBe(0);
});
