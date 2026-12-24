import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("projects only copied destination names and counts all active days for an undated Trip",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const stop=(name:string)=>({Place_Name:name,Place_Id:"provider-secret",Place_Address:"Exact route address",
    Geometry:{lat:-8.540121,lng:115.252221}});
  const place={isMultiCity:true,starting:stop("Ubud"),intermediateCities:[
    {...stop(" "),id:"empty",hasDate:false},
    {...stop("Amed"),id:"amed",hasDate:true,date:"2035-10-27"},
  ],ending:stop("Kintamani")};
  const sections=Array.from({length:25},(_,index)=>({
    title:"Day "+(index+1),description:null,blocks:guideEmptySectionBlocks,
  }));
  const {body:guide}=await post("guides",host).send({title:"Route to copy",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary",multiCity:true,place},sections}).expect(200);
  const {body:source}=await get("trips/sources/"+guide.collectionId,host).expect(200);
  const title="Independently published itinerary";
  const {body:trip}=await post("trips",host).send({title,source:{kind:"guide",guideId:guide.collectionId,
    expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision}}).expect(200);
  const published="public/trips/"+trip.targetId, owned="trips/targets/"+trip.targetId;
  const ownPlan="trips/"+trip.tripId+"/plan";
  await get(published).expect(404);
  await get(owned,a).expect(404);
  const {body:before}=await get(ownPlan,host).expect(200);
  expect(before.sections).toHaveLength(15);
  const {body:draft}=await get(owned,host).expect(200);
  const route=["Ubud","Amed","Kintamani"];
  expect(draft).toMatchObject({destinationLabels:route,durationDays:25});
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:draft.accessRevision,audience:"public"}).expect(200);
  const {body:summary}=await get(published).expect(200);
  expect(summary).toMatchObject({destinationLabels:route,durationDays:25,startDate:null});
  expect(JSON.stringify(summary)).not.toMatch(/Exact route address|provider-secret|115\.252221|2035-10-27|place_snapshot|intermediateCities/);

  await sql.query("UPDATE guide_collection_details SET place_snapshot='{}' WHERE collection_id=$1",[guide.collectionId]);
  const {body:plan}=await get(ownPlan,host).expect(200);
  await post("trips/"+trip.tripId+"/days/"+plan.sections[1].id+"/order",host).send({
    expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,change:"remove",
  }).expect(200);
  expect((await get(published).expect(200)).body).toMatchObject({destinationLabels:route,durationDays:24});

  const {body:afterRemoval}=await get(ownPlan,host).expect(200);
  const schedule={startDate:"2035-03-10",endDate:"2035-03-12",timeZone:"America/New_York",
    departure:{date:"2035-03-10",time:"08:00",zone:"America/New_York"}};
  const updated=await patch("trips/"+trip.tripId,host).send({title,expectedTripRevision:afterRemoval.tripRevision,
    expectedCollectionRevision:afterRemoval.collectionRevision,schedule,groupOrigin:"Albany",
    publicSections:{transport:false,stay:false,tips:false},
    meeting:{generalArea:"Town center",detailAudience:"confirmed",placeName:"Members-only meetup",
      latitude:40.7128,longitude:-74.006,instructions:"Meet at the private entrance."}});
  expect(updated.status,JSON.stringify(updated.body)).toBe(200);
  const {body:scheduled}=await get(published).expect(200);
  expect(scheduled).toMatchObject({destinationLabels:route,durationDays:3,groupOrigin:"Albany",meeting:{
    generalArea:"Town center",placeName:null,latitude:null,longitude:null,instructions:null,
  }});
  expect(JSON.stringify(scheduled)).not.toMatch(/Members-only meetup|private entrance|40\.7128/);
});

it("projects a single explicit destination and omits legacy address-only metadata",async()=>{
  const {host,post,get,sql}=await fixture();
  const {body:guide}=await post("guides",host).send({title:"Single destination",description:null,details:{...emptyGuideDetails,
    guideType:"itinerary",place:{name:"Seminyak",address:"Private address",placeId:null,rating:null,ratingsCount:null,lat:null,lng:null}},
    sections:[{title:"Day 1",description:null,blocks:guideEmptySectionBlocks}]}).expect(200);
  const {body:source}=await get("trips/sources/"+guide.collectionId,host).expect(200);
  const {body:trip}=await post("trips",host).send({title:"Single destination copy",source:{kind:"guide",guideId:guide.collectionId,
    expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision}}).expect(200);
  const path="trips/targets/"+trip.targetId;
  expect((await get(path,host).expect(200)).body).toMatchObject({destinationLabels:["Seminyak"],durationDays:1});
  await sql.query("UPDATE guide_collection_details SET place_snapshot=$2 WHERE collection_id=$1",
    [trip.itineraryId,{name:null,address:"Private legacy address"}]);
  const {body:legacy}=await get(path,host).expect(200);
  expect(legacy.destinationLabels).toEqual([]);
  expect(JSON.stringify(legacy)).not.toContain("Private legacy address");
});
