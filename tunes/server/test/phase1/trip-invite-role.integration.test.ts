import {randomUUID} from "node:crypto";
import request from "supertest";
import {expect,it} from "vitest";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("keeps a Trip invitation pending for its intended account after a wrong-account return",async()=>{
  const {app,host,get,post,patch,sharing,sql,viewerLogin}=await fixture();
  const [recipient,other]=await Promise.all([viewerLogin(),viewerLogin()]);
  const title="Invited coastal walk";
  const email=recipient.userId+"@example.invalid";
  const {body:trip}=await post("trips",host).send({title,source:{kind:"blank"}}).expect(200);
  const date="2035-01-10",zone="Asia/Makassar";
  await patch("trips/"+trip.tripId,host).send({title,expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:date,endDate:date,timeZone:zone,departure:{date,time:"06:00",zone}},
  }).expect(200);
  const tripPath="trips/targets/"+trip.targetId;
  const {body:initial}=await get(tripPath,host).expect(200);
  const {body:access}=await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:initial.accessRevision,
    audience:"invited",published:true,
  }).expect(200);
  const {body:published}=await get(tripPath,host).expect(200);
  const {body:settings}=await patch(tripPath+"/participation",host).send({expectedRevision:published.revision,
    expectedAccessRevision:access.revision,mode:"request",capacity:2,
  }).expect(200);
  const {body:{id}}=await post("targets/"+trip.targetId+"/invitations",host).send({
    expectedRevision:access.revision,role:"participant",email,
  }).expect(200);
  const {rows:[invite]}=await sql.query("SELECT address_ciphertext,key_version,generation FROM invitations WHERE id=$1",[id]);
  const {token}=sharing.open(invite.address_ciphertext,invite.key_version,id,invite.generation);
  const invitationPath="/api/explorers/v1/invitations/"+id;
  const submit=(suffix:string,key=randomUUID())=>request(app).post(invitationPath+suffix)
    .set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",key);
  const exchange=await submit("/exchange").send({token}).expect(200)
    .expect("Cache-Control",/no-store/).expect("Referrer-Policy","no-referrer");
  expect(Object.keys(exchange.body)).toEqual(["reference"]);
  const {reference}=exchange.body;
  expect(reference).toMatch(/^[\w-]{32}$/);
  const [returnCookie]=exchange.headers["set-cookie"];
  expect(returnCookie.startsWith("ee_invite=")&&returnCookie.includes("HttpOnly")&&returnCookie.includes("SameSite=Lax")).toBe(true);
  const returnProof=returnCookie.split(";",1)[0];
  const recipientCookies=recipient.cookie+"; "+returnProof;
  const otherCookies=other.cookie+"; "+returnProof;

  await submit("/preview").set("Cookie",returnProof).send({reference}).expect(401);
  await submit("/preview").set("Cookie",recipient.cookie).send({reference}).expect(404);
  const deniedPreview=await submit("/preview").set("Cookie",otherCookies).send({reference}).expect(404);
  const deniedDecision=await submit("/decision").set("Cookie",otherCookies).send({reference,action:"accept",
    expectedScheduleRevision:settings.revision,expectedAccessRevision:access.revision,
  }).expect(404);
  for(const denied of [deniedPreview,deniedDecision]){
    expect(denied.body.error.code).toBe("NOT_FOUND");
    expect([title,email,other.userId,token].some(value=>denied.text.includes(value))).toBe(false);
  }

  const roster=async()=>(await get("participation/"+trip.targetId+"/roster",host).expect(200)).body.items;
  const invitationState=async()=>(await sql.query("SELECT state,generation FROM invitations WHERE id=$1",[id])).rows[0];
  expect(await invitationState()).toEqual({state:"pending",generation:1});
  expect(await roster()).toEqual([]);
  await get(tripPath,other).expect(404);
  await get(tripPath,recipient).expect(404);

  const preview=await submit("/preview").set("Cookie",recipientCookies).send({reference}).expect(200)
    .expect("Cache-Control",/no-store/);
  expect(preview.body).toMatchObject({id,role:"participant",title,targetId:trip.targetId,
    scheduleRevision:settings.revision,accessRevision:access.revision,
  });
  expect([email,token,recipient.userId].some(value=>preview.text.includes(value))).toBe(false);
  expect(await invitationState()).toEqual({state:"pending",generation:1});
  expect(await roster()).toEqual([]);

  const key=randomUUID();
  const accept=()=>submit("/decision",key).set("Cookie",recipientCookies).send({reference,action:"accept",
    expectedScheduleRevision:preview.body.scheduleRevision,expectedAccessRevision:preview.body.accessRevision,
  }).expect(200);
  expect((await accept()).body).toEqual({state:"accepted",targetId:trip.targetId});
  expect((await accept()).body).toEqual({state:"accepted",targetId:trip.targetId});
  expect(await invitationState()).toEqual({state:"accepted",generation:1});
  expect(await roster()).toEqual([{displayName:"Viewer",rosterSubjectId:expect.any(String),status:"confirmed",
    participationRevision:expect.any(Number),nextActions:["remove"],
  }]);
  const {rows}=await sql.query("SELECT user_id,state FROM participations WHERE target_id=$1",[trip.targetId]);
  expect(rows).toEqual([{user_id:recipient.userId,state:"confirmed"}]);
  await get(tripPath,recipient).expect(200);
  await get(tripPath,other).expect(404);
  await get("public/trips/"+trip.targetId).expect(404);
});
