import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("replaces and clears a Trip route independently of its Guide, sibling copy, schedule and restricted meeting",async()=>{
  const {host,a,get,patch,post,sql}=await fixture();
  const place=(name:string)=>({Place_Name:name,Place_Id:"private-provider-id",Place_Address:"Private route address",
    Geometry:{lat:-8.5411,lng:115.2533}});
  const {body:guide}=await post("guides",host).send({title:"Copy this route",description:null,details:{...emptyGuideDetails,
    guideType:"itinerary",multiCity:true,place:{isMultiCity:true,starting:place("Ubud"),ending:place("Amed"),
      intermediateCities:[{...place("Sidemen"),id:"side",hasDate:true,date:"2035-03-12"}]}},
    sections:[{title:"Day 1",description:null,blocks:guideEmptySectionBlocks}]}).expect(200);
  const tripSource=async()=>{
    const {body:source}=await get("trips/sources/"+guide.collectionId,host).expect(200);
    return {kind:"guide",guideId:guide.collectionId,expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision};
  };
  const title="Trip with its own route";
  const {body:trip}=await post("trips",host).send({title,source:await tripSource()}).expect(200);
  const {body:sibling}=await post("trips",host).send({title:"Sibling copy",source:await tripSource()}).expect(200);
  const tripPath="trips/"+trip.tripId;
  const ownPath="trips/targets/"+trip.targetId;
  const publicPath="public/trips/"+trip.targetId;
  const guideReadPath="collections/"+guide.collectionId+"/guide/plan";
  const {body:guideBefore}=await get(guideReadPath,host).expect(200);
  const {body:siblingBefore}=await get("trips/"+sibling.tripId+"/plan",host).expect(200);
  const {body:tripBefore}=await get(tripPath+"/plan",host).expect(200);
  const meeting={generalArea:"Town center",detailAudience:"confirmed",placeName:"Members-only meeting",latitude:40.7,
    longitude:-74.1,instructions:"Meet at the private entrance."};
  const schedule={startDate:"2035-03-10",endDate:"2035-03-12",timeZone:"America/New_York",
    departure:{date:"2035-03-10",time:"08:00",zone:"America/New_York"}};
  const {body:scheduled}=await patch(tripPath,host).send({title,schedule,meeting,groupOrigin:"Albany",
    expectedTripRevision:tripBefore.tripRevision,expectedCollectionRevision:tripBefore.collectionRevision,
    publicSections:{transport:false,stay:false,tips:true}}).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {body:draft}=await get(ownPath,host).expect(200);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:draft.accessRevision,audience:"public"}).expect(200);
  const {body:ownerBefore}=await get(ownPath,host).expect(200);
  const {body:publicBefore}=await get(publicPath).expect(200);
  const {body:readyPlan}=await get(tripPath+"/plan",host).expect(200);
  expect(readyPlan.collectionRevision).toBe(scheduled.collectionRevision);
  const beforeVersions={expectedTripRevision:readyPlan.tripRevision,expectedCollectionRevision:readyPlan.collectionRevision};
  const write=(destinations:unknown,versions=beforeVersions,key=randomUUID())=>
    patch(tripPath+"/destinations",host).set("Idempotency-Key",key).send({...versions,destinations});
  const copied=["Ubud","Sidemen","Amed"];
  expect(ownerBefore).toMatchObject({destinationLabels:copied,meeting,groupOrigin:"Albany",durationDays:3});
  expect(publicBefore).toMatchObject({destinationLabels:copied,meeting:{detailAudience:"confirmed",placeName:null,latitude:null,longitude:null,instructions:null}});

  const detailsBefore=(await sql.query("SELECT place_snapshot,multi_city FROM guide_collection_details WHERE collection_id=$1",[trip.itineraryId])).rows[0];
  expect(detailsBefore.place_snapshot).toMatchObject({starting:place("Ubud"),isMultiCity:true});
  const noOp=await write(copied).expect(200);
  expect(noOp.body).toMatchObject({tripRevision:readyPlan.tripRevision,collectionRevision:readyPlan.collectionRevision});
  expect((await sql.query("SELECT place_snapshot,multi_city FROM guide_collection_details WHERE collection_id=$1",[trip.itineraryId])).rows[0]).toEqual(detailsBefore);

  await patch(tripPath+"/destinations",a).send({...beforeVersions,destinations:["Viewer edit"]}).expect(404);
  for(const invalid of [null,[" "],["40.7128, -74.006"],[{name:"Private",latitude:40}],Array.from({length:53},()=>"Extra")]){
    await write(invalid).expect(422);
  }
  await write(["Sanur"],{...beforeVersions,expectedCollectionRevision:beforeVersions.expectedCollectionRevision+1}).expect(409);
  await write(["Sanur"],{...beforeVersions,expectedTripRevision:beforeVersions.expectedTripRevision+1}).expect(409);
  expect((await get(ownPath,host).expect(200)).body).toEqual(ownerBefore);

  const key=randomUUID();
  const replacement=[" Sanur ","Nusa Lembongan","Sanur"];
  const order=["Sanur","Nusa Lembongan","Sanur"];
  const {body:updated}=await write(replacement,beforeVersions,key).expect(200);
  expect(updated).toMatchObject({tripRevision:readyPlan.tripRevision+1,collectionRevision:readyPlan.collectionRevision+1});
  expect((await write(replacement,beforeVersions,key).expect(200)).body).toEqual(updated);
  await write(["Different route"],beforeVersions,key).expect(409);
  await write(["Stale route"]).expect(409);
  expect((await get(ownPath,host).expect(200)).body).toEqual({...ownerBefore,revision:updated.tripRevision,destinationLabels:order});
  const {body:publicAfter}=await get(publicPath).expect(200);
  expect(publicAfter).toEqual({...publicBefore,revision:updated.tripRevision,destinationLabels:order});
  expect(JSON.stringify(publicAfter)).not.toMatch(/private-provider-id|Private route address|115\.2533|Members-only meeting|place_snapshot|intermediateCities/);
  const {body:planAfter}=await get(tripPath+"/plan",host).expect(200);
  expect(planAfter).toMatchObject({sections:readyPlan.sections,groupOrigin:"Albany",publicSections:{transport:false,stay:false,tips:true}});
  const {body:publicPlan}=await get(publicPath+"/plan").expect(200);
  expect(JSON.stringify(publicPlan)).not.toMatch(/Sanur|Nusa Lembongan|Members-only meeting|latitude|longitude|place_snapshot/);

  const clearVersions={expectedTripRevision:updated.tripRevision,expectedCollectionRevision:updated.collectionRevision};
  const clearKey=randomUUID();
  const {body:cleared}=await write([],clearVersions,clearKey).expect(200);
  expect((await get(publicPath).expect(200)).body).toEqual({...publicBefore,revision:cleared.tripRevision,destinationLabels:[]});
  expect((await sql.query("SELECT place_snapshot,multi_city FROM guide_collection_details WHERE collection_id=$1",[trip.itineraryId])).rows[0])
    .toEqual({place_snapshot:{},multi_city:false});
  expect((await get("trips/"+sibling.tripId+"/plan",host).expect(200)).body).toEqual(siblingBefore);
  expect((await get("trips/targets/"+sibling.targetId,host).expect(200)).body.destinationLabels).toEqual(copied);
  const {body:guideAfter}=await get(guideReadPath,host).expect(200);
  expect(guideAfter.plan).toMatchObject({collectionRevision:guideBefore.plan.collectionRevision,details:guideBefore.plan.details,sections:guideBefore.plan.sections});

  const dayTitle="Edited independently";
  await patch(tripPath+"/days/"+readyPlan.sections[0].id,host).send({title:dayTitle,description:null,
    expectedRevision:cleared.tripRevision,expectedPlanRevision:cleared.collectionRevision}).expect(200);
  const {body:afterDay}=await get(tripPath+"/plan",host).expect(200);
  expect(afterDay).toMatchObject({tripRevision:cleared.tripRevision,collectionRevision:cleared.collectionRevision+1,
    sections:[expect.objectContaining({title:dayTitle})]});
  await write([],clearVersions,clearKey).expect(409);
  expect((await get(tripPath+"/plan",host).expect(200)).body).toEqual(afterDay);
});

it("adds the first destination to an older Trip without a details row and retains it on title edits",async()=>{
  const {host,get,patch,post,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Older Trip",source:{kind:"blank"}}).expect(200);
  const path="trips/"+trip.tripId;
  await sql.query("DELETE FROM guide_collection_details WHERE collection_id=$1",[trip.itineraryId]);
  const {body:before}=await get(path+"/plan",host).expect(200);
  const {body:updated}=await patch(path+"/destinations",host).send({destinations:["Gili Air"],
    expectedTripRevision:before.tripRevision,expectedCollectionRevision:before.collectionRevision}).expect(200);
  await patch(path,host).send({title:"Renamed Trip",schedule:null,
    expectedTripRevision:updated.tripRevision,expectedCollectionRevision:updated.collectionRevision}).expect(200);
  const {body:after}=await get("trips/targets/"+trip.targetId,host).expect(200);
  expect(after).toMatchObject({title:"Renamed Trip",destinationLabels:["Gili Air"],durationDays:1,groupOrigin:null});
});
