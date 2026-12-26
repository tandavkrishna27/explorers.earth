import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("persists Trip public section choices while keeping organizer data and costs private",async()=>{
  const {host,post,get,patch,sql}=await fixture();
  const trip=(await post("trips",host).send({title:"Section settings trip",source:{kind:"blank"}}).expect(200)).body;
  const ownerPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(ownerPlan.publicSections).toEqual({transport:true,stay:true,tips:true});
  const added=(await post("trips/"+trip.tripId+"/days/"+trip.tripId+"/order",host).send({
    expectedRevision:ownerPlan.tripRevision,expectedPlanRevision:ownerPlan.collectionRevision,change:"add",
  }).expect(200)).body;
  const sectionId=added.dayId;
  const plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const section=plan.sections.find((day:{id:string})=>day.id===sectionId) as any;
  expect(section).toBeDefined();
  const blocks={...section.blocks,version:"guide-section-blocks/v3",
    items:[
      {kind:"place",localId:"place-one",timeLabel:null,place:{localId:"place-one",placeId:"same-provider",name:"Harbor",formattedAddress:null,
        geometry:null,types:[],tips:"Private place tip",photos:[],priceLevel:null,priceRange:null,customBudget:null,
        budgetAmount:null,budgetCurrency:null,source:"google",verified:true}},
      {kind:"place",localId:"place-return",timeLabel:"afternoon",place:{localId:"place-return",placeId:"same-provider",name:"Return visit",formattedAddress:null,
        geometry:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,
        budgetAmount:null,budgetCurrency:null,source:"google",verified:true}},
    ],
    stay:{accommodations:[{localId:"stay-one",placeId:"stayone",name:"Private stay",formattedAddress:null,geometry:null,
      types:[],tips:"Private stay tip",photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,
      budgetCurrency:null,source:"manual",verified:true}]},transport:{segments:[
        {fromLocalId:"place-one",toLocalId:"place-return",mode:"walk",distanceKm:1.5,estimatedMinutes:18},
      ]}};
  await sql.query("UPDATE guide_sections SET blocks=$2::jsonb WHERE id=$1",[section.id,JSON.stringify(blocks)]);
  await sql.query("UPDATE collections SET revision=revision+1 WHERE id=$1",[trip.itineraryId]);
  const {rows:[current]}=await sql.query("SELECT revision::int FROM trips WHERE id=$1",[trip.tripId]);
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const card=async()=> (await get("trips",host).expect(200)).body.items.find((item:{tripId:string})=>item.tripId===trip.tripId);
  expect(await card()).toMatchObject({audience:"public",published:true,publiclyVisible:true});
  await sql.query("UPDATE account_category_settings SET is_public=false WHERE account_id=$1 AND category='guides'",[host.accountId]);
  expect(await card()).toMatchObject({audience:"public",published:true,publiclyVisible:false});
  await get("public/trips/"+trip.targetId+"/plan").expect(404);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const visibleResponse=await get("public/trips/"+trip.targetId+"/plan");
  expect(visibleResponse.status,JSON.stringify(visibleResponse.body)).toBe(200);
  const visibleSection=visibleResponse.body.sections.find((day:{id:string})=>day.id===section.id);
  expect(visibleResponse.body.publicSections).toEqual({transport:true,stay:true,tips:true});
  expect(visibleSection.items.map((item:{localId:string})=>item.localId)).toEqual(["place-one","place-return"]);
  expect(visibleSection.transport).toEqual([{fromLocalId:"place-one",toLocalId:"place-return",mode:"walk",distanceKm:1.5,estimatedMinutes:18}]);
  const changedResponse=await patch("trips/"+trip.tripId,host).send({title:"Section settings trip",
    expectedTripRevision:current.revision,expectedCollectionRevision:added.collectionRevision+1,
    schedule:null,
    publicSections:{transport:false,stay:false,tips:false}});
  expect(changedResponse.status,JSON.stringify(changedResponse.body)).toBe(200);
  const changed=changedResponse.body;
  expect(changed.tripRevision).toBeGreaterThan(current.revision);
  const {rows:[stored]}=await sql.query("SELECT public_sections FROM trips WHERE id=$1",[trip.tripId]);
  expect(stored.public_sections).toEqual({transport:false,stay:false,tips:false});
  expect(JSON.stringify(blocks)).toContain("Private stay");
  expect(JSON.stringify(blocks)).toContain("Private place tip");
  const publicResponse=await get("public/trips/"+trip.targetId+"/plan");
  expect(publicResponse.status,JSON.stringify(publicResponse.body)).toBe(200);
  const publicPlan=publicResponse.body;
  expect(publicPlan.publicSections).toEqual({transport:false,stay:false,tips:false});
  const publicSection=publicPlan.sections.find((day:{id:string})=>day.id===section.id);
  expect(publicSection).toBeDefined();
  expect(publicSection.stays).toEqual([]);
  expect(publicSection.transport).toEqual([]);
  expect(publicSection.items.map((item:{localId:string})=>item.localId)).toEqual(["place-one","place-return"]);
  expect(publicSection.items[0].place.tips).toBeNull();
  expect(publicSection.items[0].place.placeId).toBe("same-provider");
  expect(JSON.stringify(publicPlan)).not.toMatch(/Private stay|Private place tip|budgetAmount|budgetCurrency/);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[trip.targetId]);
});
