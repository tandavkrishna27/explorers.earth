import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("saves the owner Trip overview by revision and exposes only those safe fields publicly",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Overview trip",source:{kind:"blank"}}).expect(200);
  const path="trips/targets/"+trip.targetId;
  const initial=(await get(path,host).expect(200)).body;
  expect(initial.overview).toEqual({summary:"",relatedPostUrl:null,included:[],excluded:[],optional:[]});
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:initial.accessRevision,audience:"public",published:true,
  }).expect(200)).body;
  const current=(await get(path,host).expect(200)).body;
  const overview={summary:"A relaxed coastal trip.",relatedPostUrl:"https://example.invalid/trip-notes",
    included:["Local transport"],excluded:["International flights"],optional:["Surf lesson"],
    estimatedExtraCosts:"Allow around 40 USD per person for meals."};
  const saved=await patch("trips/"+trip.tripId,host).send({title:"Overview trip",expectedTripRevision:current.revision,
    expectedCollectionRevision:trip.collectionRevision,expectedAccessRevision:access.revision,confirmScheduleChange:false,
    schedule:null,overview});
  expect(saved.status,JSON.stringify(saved.body)).toBe(200);
  expect((await get("public/trips/"+trip.targetId).expect(200)).body.overview).toEqual(overview);
  const updated=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  await patch("trips/"+trip.tripId,a).send({title:"Overview trip",expectedTripRevision:updated.tripRevision,
    expectedCollectionRevision:updated.collectionRevision,schedule:null,overview:{...overview,summary:"Unauthorized edit"}}).expect(404);
  await patch("trips/"+trip.tripId,host).send({title:"Overview trip",expectedTripRevision:updated.tripRevision,
    expectedCollectionRevision:updated.collectionRevision,schedule:null}).expect(200);
  expect((await get("trips/targets/"+trip.targetId,host).expect(200)).body.overview).toEqual(overview);
  const invalid=await patch("trips/"+trip.tripId,host).send({title:"Overview trip",
    expectedTripRevision:(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body.tripRevision,
    expectedCollectionRevision:updated.collectionRevision,schedule:null,overview:{...overview,relatedPostUrl:"http://example.invalid/private"}});
  expect(invalid.status).toBe(422);
  const beforeClear=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({title:"Overview trip",expectedTripRevision:beforeClear.tripRevision,
    expectedCollectionRevision:beforeClear.collectionRevision,schedule:null,overview:{...overview,estimatedExtraCosts:null}}).expect(200);
  expect((await get("public/trips/"+trip.targetId).expect(200)).body.overview.estimatedExtraCosts).toBeNull();
});

it("reveals exact meeting details only to owners or currently confirmed guests",async()=>{
  const {host,a,b,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Meeting access",source:{kind:"blank"}}).expect(200);
  const summaryPath="trips/targets/"+trip.targetId;
  const initial=(await get(summaryPath,host).expect(200)).body;
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:initial.accessRevision,audience:"public",published:true}).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({title:"Meeting access",expectedTripRevision:initial.revision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200);
  const revision=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const meeting={generalArea:"Central Bali",detailAudience:"confirmed",placeName:"North gate",
    latitude:-8.65,longitude:115.2,instructions:"Use the staff entrance. Secret code 8132."};
  await patch("trips/"+trip.tripId,host).send({title:"Meeting access",expectedTripRevision:revision.tripRevision,
    expectedCollectionRevision:revision.collectionRevision,expectedAccessRevision:access.revision,
    schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}},meeting}).expect(200);
  const publicBody=(await get("public/trips/"+trip.targetId).expect(200)).body;
  expect(publicBody.meeting).toMatchObject({generalArea:"Central Bali",detailAudience:"confirmed",placeName:null,latitude:null,longitude:null,instructions:null});
  let owner=(await get(summaryPath,host).expect(200)).body;
  expect(owner.meeting).toEqual(meeting);
  const plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({title:"Meeting access",expectedTripRevision:owner.revision,
    expectedCollectionRevision:plan.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}},meeting:{...meeting,detailAudience:"viewers"}}).expect(200);
  expect((await get("public/trips/"+trip.targetId).expect(200)).body.meeting).toEqual({...meeting,detailAudience:"viewers"});
  owner=(await get(summaryPath,host).expect(200)).body;
  const latestPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({title:"Meeting access",expectedTripRevision:owner.revision,
    expectedCollectionRevision:latestPlan.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}},meeting}).expect(200);
  owner=(await get(summaryPath,host).expect(200)).body;
  await get(summaryPath,a).expect(404);
  await patch(summaryPath+"/participation",host).send({expectedRevision:owner.revision,expectedAccessRevision:owner.accessRevision,mode:"instant",capacity:2}).expect(200);
  await sql.query("INSERT INTO participations(target_id,user_id,state,last_action_id) VALUES($1,$2,'confirmed',gen_random_uuid())",[trip.targetId,a.userId]);
  expect((await get(summaryPath,a).expect(200)).body.meeting).toEqual(meeting);
  await sql.query("UPDATE participations SET state='withdrawn',revision=revision+1 WHERE target_id=$1 AND user_id=$2",[trip.targetId,a.userId]);
  await get(summaryPath,a).expect(404);
  const bad=await patch("trips/"+trip.tripId,b).send({title:"Meeting access",expectedTripRevision:owner.revision,
    expectedCollectionRevision:trip.collectionRevision,schedule:null,meeting:{...meeting,instructions:"stolen"}});
  expect(bad.status).toBe(404);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:owner.accessRevision,audience:"private",published:false}).expect(200);
  await get("public/trips/"+trip.targetId).expect(404);
  await get(summaryPath,a).expect(404);
});
