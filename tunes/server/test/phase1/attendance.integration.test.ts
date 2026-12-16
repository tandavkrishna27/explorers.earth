import {randomUUID} from "node:crypto";
import {it,expect} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("last_spot_replay",async()=>{
  const {a,b,targetId,decide,confirmed}=await fixture();
  const key=randomUUID();
  const join=()=>decide(a,"join",{},key);
  const {body}=await join().expect(200);
  expect(body).toMatchObject({targetId,status:"confirmed",participationRevision:1,nextActions:expect.any(Array)});
  expect(JSON.stringify(body)).not.toContain(a.userId);
  await decide(b,"join").expect(409);
  expect((await join().expect(200)).body).toEqual(body);
  await decide(a,"withdraw",{},key).expect(409);
  expect(await confirmed()).toEqual([a.userId]);
});

it("release_then_rejoin",async()=>{
  const {a,b,decide,confirmed,logistics}=await fixture();
  await logistics(a).expect(404);
  await decide(a,"join").expect(200);
  expect(JSON.stringify((await logistics(a).expect(200)).body)).toContain("Secret meeting");
  await decide(a,"withdraw").expect(200);
  await logistics(a).expect(404);
  await decide(b,"join").expect(200);
  await decide(a,"join").expect(409);
  await decide(b,"withdraw").expect(200);
  expect((await decide(a,"join").expect(200)).body.participationRevision).toBe(3);
  expect(await confirmed()).toEqual([a.userId]);
});

it("declined_requires_renewal",async()=>{
  const {a,host,decide,subject,invite,confirmed}=await fixture("request");
  await decide(a,"request").expect(200);
  const roster=await subject(a);
  await decide(host,"decline",roster).expect(200);
  await decide(a,"request").expect(403);
  expect(await confirmed()).toEqual([]);
  await (await invite(a)).accept().expect(200);
  expect(await confirmed()).toEqual([a.userId]);
  await decide(host,"remove",roster).expect(409);
  await decide(host,"remove",await subject(a)).expect(200);
  await decide(a,"request").expect(403);
  expect(await confirmed()).toEqual([]);
});

it("owner_cannot_join",async()=>{
  const {host,decide,confirmed}=await fixture();
  await decide(host,"join").expect(403);
  expect(await confirmed()).toEqual([]);
});

it("view only permits a participant invitation without open enrollment",async()=>{
  const {a,b,decide,invite,confirmed}=await fixture("view");
  await decide(a,"join").expect(403);
  await decide(a,"request").expect(403);
  await (await invite(b)).accept().expect(200);
  expect(await confirmed()).toEqual([b.userId]);
});

it("an invitation promotes a matching pending request once",async()=>{
  const {a,decide,invite,subject,confirmed}=await fixture("request");
  await decide(a,"request").expect(200);
  const before=await subject(a);
  const {accept}=await invite(a);
  const key=randomUUID();
  const {body}=await accept(key).expect(200);
  expect((await accept(key).expect(200)).body).toEqual(body);
  expect(await subject(a)).toEqual({...before,expectedParticipationRevision:2});
  expect(await confirmed()).toEqual([a.userId]);
});

it.each([2,null])("capacity %s counts distinct logins with equal names",async limit=>{
  const {a,b,c,decide,confirmed}=await fixture("instant",limit);
  for(const login of [a,b]) await decide(login,"join").expect(200);
  await decide(c,"join").expect(limit===null?200:409);
  expect(await confirmed()).toEqual((limit===null?[a,b,c]:[a,b]).map(x=>x.userId).sort());
});

it("rejects stale schedule and access revisions before admission",async()=>{
  const {a,decide,confirmed}=await fixture();
  await decide(a,"join",{expectedScheduleRevision:99}).expect(409);
  await decide(a,"join",{expectedAccessRevision:99}).expect(409);
  expect(await confirmed()).toEqual([]);
});

it("revoked_principal_replay",async()=>{
  const {login,sql,decide,confirmed}=await fixture();
  const c=await login();
  await sql.query("UPDATE auth_user SET email_verified=true WHERE id=$1",[c.userId]);
  const key=randomUUID();
  const join=()=>decide(c,"join",{},key);
  await join().expect(200);
  await sql.query("DELETE FROM auth_session WHERE id=$1",[c.sessionId]);
  await join().expect(401);
  expect(await confirmed()).toEqual([c.userId]);
});

it("registration pause preserves logistics and withdrawal while stopping new seats",async()=>{
  const {sql,targetId,a,b,decide,logistics,confirmed,invite}=await fixture("instant",2);
  await decide(a,"join").expect(200);
  const invitation=await invite(b);
  await sql.query("UPDATE participation_targets SET admissions_paused=true WHERE target_id=$1",[targetId]);
  await decide(b,"join").expect(409);
  await invitation.accept().expect(404);
  await logistics(a).expect(200);
  await decide(a,"withdraw").expect(200);
  await logistics(a).expect(404);
  expect(await confirmed()).toEqual([]);
});

it("drop-in registration grants only the chosen session",async()=>{
  const {sql,host,a,post,logistics,offeringId}=await fixture();
  const at=(time:string)=>({date:"2035-03-10",time,zone:"Asia/Makassar"});
  const {body:{targetId,sessionTargets}}=await post("offerings/"+offeringId+"/runs",host).send({
    mode:"drop_in",start:at("06:00"),end:at("10:00"),
    sessions:["07:00","08:00"].map((time,i)=>({id:randomUUID(),title:"Yoga",start:at(time),
      end:at(time.replace(":00",":45")),logistics:{meeting:"Class "+i}}))
  }).expect(200);
  const ids=[targetId,...sessionTargets];
  const {rows}=await sql.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 WHERE target_id=ANY($1::uuid[]) RETURNING target_id,revision::int",[ids]);
  await sql.query("UPDATE participation_targets SET mode='instant' WHERE target_id=ANY($1::uuid[])",[ids]);
  const join=(id:string)=>post("participation/"+id+"/decision",a).send({action:"join",
    expectedScheduleRevision:1,expectedAccessRevision:rows.find(r=>r.target_id===id).revision});
  await join(targetId).expect(404);
  await join(sessionTargets[0]).expect(200);
  await logistics(a,sessionTargets[0]).expect(200);
  await logistics(a,sessionTargets[1]).expect(404);
  await logistics(a,targetId).expect(404);
});

it("retiring the offering purges attendance and invitations before removing its targets",async()=>{
  const {sql,offeringId,targetId,a,b,invite,decide}=await fixture();
  await decide(a,"join").expect(200);
  await invite(b);
  const client=await sql.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM experience_offerings WHERE id=$1",[offeringId]);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    for(const table of ["invitations","participations","participation_targets","restricted_logistics"]){
      expect((await client.query("SELECT FROM "+table+" WHERE target_id=$1",[targetId])).rowCount).toBe(0);
    }
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
