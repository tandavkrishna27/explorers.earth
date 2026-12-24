import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("persists only a public group departure area independently from scheduling and private meetup",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Group departure",source:{kind:"blank"}}).expect(200);
  const path="trips/"+trip.tripId;
  const owned="trips/targets/"+trip.targetId;
  const publicTrip="public/trips/"+trip.targetId;
  const read=async()=>(await get(path+"/plan",host).expect(200)).body;
  const edit=(state:{tripRevision:number;collectionRevision:number},fields:object)=>({
    title:"Group departure",expectedTripRevision:state.tripRevision,expectedCollectionRevision:state.collectionRevision,...fields,
  });
  const initial=await read();
  expect(initial.groupOrigin).toBeNull();
  const draft={schedule:null,groupOrigin:"  North Bali  "};
  await patch(path,host).send(edit(initial,draft)).expect(200);
  expect(await read()).toMatchObject({groupOrigin:"North Bali",startDate:null,timeZone:null});
  await get(publicTrip).expect(404);
  await patch(path,a).send(edit(await read(),draft)).expect(404);
  await patch(path,host).send(edit(initial,{...draft,groupOrigin:null})).expect(409);
  const ready=await read();
  await patch(path,host).send(edit(ready,{...draft,groupOrigin:"North Bali\nPrivate instructions"})).expect(422);
  await patch(path,host).send(edit(ready,{...draft,groupOrigin:{latitude:-8,longitude:115}})).expect(422);

  const departure={date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"};
  const schedule={startDate:departure.date,endDate:"2035-01-11",timeZone:departure.zone,departure};
  const meeting={generalArea:"Coastal village",detailAudience:"confirmed",placeName:"North gate",
    latitude:-8.65,longitude:115.2,instructions:"Use the private gate code 8132."};
  await patch(path,host).send(edit(ready,{schedule,meeting})).expect(200);
  expect(await read()).toMatchObject({groupOrigin:"North Bali",startDate:departure.date,timeZone:departure.zone});
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access="targets/"+trip.targetId+"/access";
  const beforePublish=(await get(owned,host).expect(200)).body;
  await patch(access,host).send({expectedRevision:beforePublish.accessRevision,audience:"public"}).expect(200);
  const publicBefore=(await get(publicTrip).expect(200)).body;
  expect(publicBefore).toMatchObject({groupOrigin:"North Bali",meeting:{generalArea:"Coastal village",
    placeName:null,latitude:null,longitude:null,instructions:null}});
  expect((await get(publicTrip+"/plan").expect(200)).body).not.toHaveProperty("groupOrigin");
  const published=(await get(owned,host).expect(200)).body;
  await patch(owned+"/participation",host).send({expectedRevision:published.revision,expectedAccessRevision:published.accessRevision,
    mode:"instant",capacity:2}).expect(200);
  const participation="participation/"+trip.targetId;
  const {body:status}=await get(participation+"/status",a).expect(200);
  await post(participation+"/decision",a).send({action:"join",expectedAccessRevision:status.accessRevision,
    expectedScheduleRevision:status.scheduleRevision}).expect(200);
  const beforeEdit=await read();
  await patch(path,host).send(edit(beforeEdit,{schedule,groupOrigin:"East Bali"})).expect(200);
  const afterEdit=(await get(publicTrip).expect(200)).body;
  expect(afterEdit).toMatchObject({groupOrigin:"East Bali",startsAt:publicBefore.startsAt,
    timeZone:departure.zone,meeting:publicBefore.meeting});
  expect((await get(participation+"/status",a).expect(200)).body.status).toBe("confirmed");
  expect((await sql.query("SELECT event_type FROM change_events WHERE target_id=$1 AND event_type='schedule'",[trip.targetId])).rows).toEqual([]);
  await patch(path,host).send(edit(await read(),{schedule,groupOrigin:null})).expect(200);
  expect((await get(publicTrip).expect(200)).body.groupOrigin).toBeNull();
});
