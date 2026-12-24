import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";
import {createDeliveryWorker,type Message} from "../../workers/phase1Delivery";

const fixture=attendanceSuite();

it("ends a departed Trip with owner and revision checks, preserves confirmations, and delivers guest updates",async()=>{
  const {host,a,b,post,get,patch,sql,db}=await fixture("instant",4);
  const {body:trip}=await post("trips",host).send({title:"Early return",source:{kind:"blank"}}).expect(200);
  const target="trips/targets/"+trip.targetId;
  const initial=(await get(target,host).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({title:"Early return",expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-11",
      timeZone:"Asia/Makassar",departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:initial.accessRevision,audience:"public",published:true,
  }).expect(200)).body;
  const dated=(await get(target,host).expect(200)).body;
  await patch(target+"/participation",host).send({expectedRevision:dated.revision,
    expectedAccessRevision:access.revision,mode:"instant",capacity:4}).expect(200);
  const status=(await get("participation/"+trip.targetId+"/status",a).expect(200)).body;
  await post("participation/"+trip.targetId+"/decision",a).send({action:"join",
    expectedScheduleRevision:status.scheduleRevision,expectedAccessRevision:status.accessRevision}).expect(200);
  // Move only the disposable fixture's authoritative instant across the database clock boundary.
  await sql.query(`UPDATE trips SET start_date='2020-01-10',end_date='2020-01-11',departure_time='06:00',
    departure_offset='+08:00',starts_at='2020-01-09T22:00:00Z' WHERE id=$1`,[trip.tripId]);
  const current=(await get(target,host).expect(200)).body;
  const end={expectedRevision:current.revision,expectedAccessRevision:current.accessRevision,confirm:true};
  await post(target+"/end-early",b).send(end).expect(404);
  await post(target+"/end-early",host).send({...end,expectedRevision:current.revision-1}).expect(409);
  const requestId=crypto.randomUUID();
  const ended=(await post(target+"/end-early",host,requestId).send(end).expect(200)).body;
  expect(ended).toMatchObject({endedEarly:true,cancelled:false,openForParticipation:false});
  expect((await post(target+"/end-early",host,requestId).send(end).expect(200)).body.endedEarly).toBe(true);
  expect((await get("public/trips/"+trip.targetId).expect(200)).body).toMatchObject({endedEarly:true,cancelled:false});
  expect((await get("participation/"+trip.targetId+"/status",a).expect(200)).body.status).toBe("confirmed");
  expect((await get("viewer/timeline",host).expect(200)).body.items)
    .toContainEqual(expect.objectContaining({targetId:trip.targetId,endedEarly:true}));
  const attendeePolicy=(await sql.query("SELECT public.phase1_policy('target',$1,$2,$3,NULL) AS facts",
    [trip.targetId,a.userId,a.sessionId])).rows[0].facts;
  expect(attendeePolicy).not.toBeNull();
  expect((await get("viewer/timeline",a).expect(200)).body.items)
    .toContainEqual(expect.objectContaining({targetId:trip.targetId,status:"confirmed",endedEarly:true}));
  expect((await sql.query("SELECT state FROM participations WHERE target_id=$1 AND user_id=$2",[trip.targetId,a.userId])).rows)
    .toEqual([{state:"confirmed"}]);
  expect((await sql.query("SELECT admissions_paused FROM participation_targets WHERE target_id=$1",[trip.targetId])).rows)
    .toEqual([{admissions_paused:true}]);
  expect((await sql.query("SELECT count(*)::int AS count FROM change_events WHERE target_id=$1 AND event_type='ended_early'",[trip.targetId])).rows[0].count)
    .toBe(1);
  expect((await sql.query(`SELECT count(*)::int AS count FROM deliveries d JOIN change_events e ON e.id=d.event_id
    WHERE e.target_id=$1 AND e.event_type='ended_early' AND d.user_id=$2`,[trip.targetId,a.userId])).rows[0].count).toBe(2);
  await sql.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
  const delivered:Message[]=[];
  const worker=createDeliveryWorker(await db.deliveryLogin(),{deduplicates:true,async send(message){delivered.push(message);return "sent";}},
    {EXPLORERS_MAINTENANCE_PAUSED:"RUNNING"});
  await worker.tick();
  expect(delivered).toContainEqual(expect.objectContaining({to:a.userId+"@example.invalid",text:"You have an update on Explorers.earth."}));
  expect((await sql.query(`SELECT d.state,d.outcome FROM deliveries d JOIN change_events e ON e.id=d.event_id
    WHERE e.target_id=$1 AND e.event_type='ended_early' AND d.channel='email' AND d.user_id=$2`,[trip.targetId,a.userId])).rows)
    .toEqual([{state:"delivered",outcome:null}]);
});
