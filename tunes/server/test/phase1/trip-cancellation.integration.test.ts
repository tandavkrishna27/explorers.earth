import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("cancels a Trip only for its owner at current revisions and preserves participant history",async()=>{
  const {host,a,b,c,post,get,patch,sql}=await fixture("request",3);
  const {body:trip}=await post("trips",host).send({title:"Bali departure",source:{kind:"blank"}}).expect(200);
  const target="trips/targets/"+trip.targetId;
  await patch("trips/"+trip.tripId,host).send({title:"Bali departure",expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",
      timeZone:"Asia/Makassar",departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const initial=(await get(target,host).expect(200)).body;
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:initial.accessRevision,audience:"public",published:true,
  }).expect(200)).body;
  const configured=(await patch(target+"/participation",host).send({
    expectedRevision:initial.revision,expectedAccessRevision:access.revision,mode:"request",capacity:3,
  }).expect(200)).body;

  for(const participant of [a,c]){
    const status=(await get("participation/"+trip.targetId+"/status",participant).expect(200)).body;
    await post("participation/"+trip.targetId+"/decision",participant).send({action:"request",
      expectedScheduleRevision:status.scheduleRevision,expectedAccessRevision:status.accessRevision}).expect(200);
  }
  const current=(await get(target,host).expect(200)).body;
  const cancel={expectedRevision:current.revision,expectedAccessRevision:current.accessRevision,confirm:true};
  await post(target+"/cancel",b).send(cancel).expect(404);
  await post(target+"/cancel",host).send({...cancel,expectedRevision:current.revision-1}).expect(409);
  await post(target+"/cancel",host).send(cancel).expect(200);

  expect((await get("public/trips/"+trip.targetId).expect(200)).body.cancelled).toBe(true);
  for(const participant of [a,c]){
    expect((await get("participation/"+trip.targetId+"/status",participant).expect(200)).body.status).toBe("cancelled");
    expect((await get("viewer/timeline",participant).expect(200)).body.items)
      .toContainEqual(expect.objectContaining({targetId:trip.targetId,status:"cancelled"}));
  }
  expect((await sql.query("SELECT state FROM participations WHERE target_id=$1 ORDER BY user_id",[trip.targetId])).rows)
    .toEqual([{state:"cancelled"},{state:"cancelled"}]);
  expect((await sql.query("SELECT count(*)::int AS count FROM change_events WHERE target_id=$1 AND event_type='cancellation'",[trip.targetId])).rows[0].count)
    .toBe(1);
  expect((await sql.query(`SELECT count(*)::int AS count FROM deliveries d JOIN change_events e ON e.id=d.event_id
    WHERE e.target_id=$1 AND e.event_type='cancellation'`,[trip.targetId])).rows[0].count).toBe(4);
  expect((await get("trips",host).expect(200)).body.items)
    .toContainEqual(expect.objectContaining({tripId:trip.tripId,cancelled:true}));
});
