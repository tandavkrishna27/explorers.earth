import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("capacity change competing with a join requires a fresh confirmation",async()=>{
  const {host,a,b,sql,targetId,post,decide,confirmed}=await fixture("instant",2);
  await decide(a,"join").expect(200);
  const change={action:"capacity",capacity:1};
  const {body:{token}}=await post("targets/"+targetId+"/change-preview",host).send({change}).expect(200);
  await decide(b,"join").expect(200);
  await post("targets/"+targetId+"/change",host).send({change,token}).expect(409);
  expect(await confirmed()).toEqual([a.userId,b.userId].sort());
  const {rows:[pool]}=await sql.query("SELECT capacity FROM participation_targets WHERE target_id=$1",[targetId]);
  expect(pool.capacity).toBe(2);
});

it("a preview token is bound to its patch and owner",async()=>{
  const {host,a,targetId,post}=await fixture();
  const change={action:"capacity",capacity:2};
  const {body:{token}}=await post("targets/"+targetId+"/change-preview",host).send({change}).expect(200);
  await post("targets/"+targetId+"/change",host).send({change:{...change,capacity:3},token}).expect(409);
  await post("targets/"+targetId+"/change",a).send({change,token}).expect(404);
});

it("move_then_delay_never_revives_invite and preserves confirmed participants",async()=>{
  const {host,a,b,sql,targetId,post,decide,confirmed,invite,subject}=await fixture("instant",3);
  await decide(a,"join").expect(200);
  const previous=await subject(a);
  const invitation=await invite(b);
  const at=(time:string)=>({date:"2035-01-11",time,zone:"Asia/Makassar"});
  const change={action:"move",schedule:{expectedRevision:1,start:at("07:00"),end:at("11:00")}};
  const {body:{token}}=await post("targets/"+targetId+"/change-preview",host).send({change}).expect(200);
  const before=(await sql.query("SELECT expires_at FROM invitations WHERE id=$1",[invitation.id])).rows[0].expires_at;
  const key=globalThis.crypto.randomUUID();
  const apply=()=>post("targets/"+targetId+"/change",host,key).send({change,token});
  const {body}=await apply().expect(200);
  expect((await apply().expect(200)).body).toEqual(body);
  expect(await confirmed()).toEqual([a.userId]);
  expect((await subject(a)).rosterSubjectId).toEqual(previous.rosterSubjectId);
  expect((await sql.query("SELECT expires_at FROM invitations WHERE id=$1",[invitation.id])).rows[0].expires_at).toEqual(before);
  await invitation.accept().expect(409);
});

it("cancel removes participation and invite access for only the cancelled target",async()=>{
  const {host,a,b,db,targetId,post,decide,confirmed,invite,logistics}=await fixture("instant",2);
  await decide(a,"join").expect(200);
  const invitation=await invite(b);
  const change={action:"cancel"};
  const {body:{token}}=await post("targets/"+targetId+"/change-preview",host).send({change}).expect(200);
  await post("targets/"+targetId+"/change",host).send({change,token}).expect(200);
  expect(await confirmed()).toEqual([]);
  expect((await db.owner.query("SELECT state FROM participations WHERE target_id=$1",[targetId])).rows)
    .toEqual([{state:"cancelled"}]);
  expect((await db.owner.query("SELECT FROM invitations WHERE target_id=$1 AND state='pending'",[targetId])).rowCount)
    .toBe(0);
  await invitation.accept().expect(404);
  await logistics(a).expect(404);
});

it("schedule notification stays visible when another participant joins",async()=>{
  const {host,a,b,sql,targetId,post,decide}=await fixture("instant",3);
  await decide(a,"join").expect(200);
  const at=(time:string)=>({date:"2035-01-12",time,zone:"Asia/Makassar"});
  const change={action:"move",schedule:{expectedRevision:1,start:at("07:00"),end:at("11:00")}};
  const {body:{token}}=await post("targets/"+targetId+"/change-preview",host).send({change}).expect(200);
  await post("targets/"+targetId+"/change",host).send({change,token}).expect(200);
  await decide(b,"join",{expectedScheduleRevision:2}).expect(200);
  const {rows}=await sql.query("SELECT phase1_bell($1,$2,NULL,10,NULL) AS item",[a.userId,a.sessionId]);
  expect(rows.filter(row=>row.item.targetId===targetId).map(row=>row.item.type)).toEqual(["schedule"]);
});

it("cancelling a cohort lesson preserves siblings and hides only its logistics",async()=>{
  const {host,a,sql,offeringId,post,logistics}=await fixture();
  const at=(time:string)=>({date:"2035-04-10",time,zone:"Asia/Makassar"});
  const {body:{targetId,sessionTargets}}=await post("offerings/"+offeringId+"/runs",host).send({
    mode:"cohort",start:at("06:00"),end:at("10:00"),logistics:{meeting:"Course entrance"},
    sessions:["07:00","08:00"].map((time,i)=>({id:globalThis.crypto.randomUUID(),title:"Yoga",
      start:at(time),end:at(time.replace(":00",":45")),logistics:{meeting:"Class "+i}}))
  }).expect(200);
  const targets=[targetId,...sessionTargets];
  const {rows}=await sql.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 WHERE target_id=ANY($1::uuid[]) RETURNING target_id,revision::int",[targets]);
  await sql.query("UPDATE participation_targets SET mode='instant' WHERE target_id=$1",[targetId]);
  await post("participation/"+targetId+"/decision",a).send({action:"join",
    expectedScheduleRevision:1,expectedAccessRevision:rows.find(row=>row.target_id===targetId).revision}).expect(200);
  await logistics(a,sessionTargets[0]).expect(200);
  const change={action:"cancel"};
  const path="targets/"+sessionTargets[0];
  const {body:{token}}=await post(path+"/change-preview",host).send({change}).expect(200);
  await post(path+"/change",host).send({change,token}).expect(200);
  await logistics(a,sessionTargets[0]).expect(404);
  await logistics(a,sessionTargets[1]).expect(200);
  expect((await sql.query("SELECT state FROM participations WHERE target_id=$1",[targetId])).rows)
    .toEqual([{state:"confirmed"}]);
});
