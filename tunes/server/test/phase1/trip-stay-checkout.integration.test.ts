import {randomUUID} from "node:crypto";
import request from "supertest";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const lodge={localId:"lodge",placeId:"harbor-lodge",name:"Harbor Lodge",formattedAddress:null,geometry:null,
  types:[],tips:"Private booking contact",photos:[],priceLevel:null,priceRange:null,customBudget:"Private booking note",
  budgetAmount:"80.00",budgetCurrency:"USD",source:"manual",verified:false};
const emptyBlocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3"};
const versions=(plan:{tripRevision:number;collectionRevision:number})=>({
  expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,
});

it("validates Trip checkout transactionally and remaps self and later checkout bindings on duplicate",async()=>{
  const {app,host,a,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Stay test",source:{kind:"blank"}}).expect(200);
  const path="trips/"+trip.tripId;
  const read=async()=>(await get(path+"/plan",host).expect(200)).body;
  const change=(day:string,state:Awaited<ReturnType<typeof read>>,operation:object,actor=host)=>
    post(path+"/days/"+day+"/order",actor).send({...versions(state),...operation});
  const arrival=(await read()).sections[0].id;
  const {body:{dayId:departure}}=await change(arrival,await read(),{change:"add"}).expect(200);
  const {body:other}=await post("trips",host).send({title:"Other itinerary",source:{kind:"blank"}}).expect(200);
  const foreign=(await get("trips/"+other.tripId+"/plan",host).expect(200)).body.sections[0].id;
  const write=(day:string,state:Awaited<ReturnType<typeof read>>,blocks:unknown,actor=host)=>
    request(app).put("/api/explorers/v1/"+path+"/days/"+day+"/blocks").set("Origin",attendanceAuthConfig.baseURL)
      .set("Cookie",actor.cookie).set("Idempotency-Key",randomUUID()).send({...versions(state),blocks});
  const initial=await read();
  const stay={...emptyBlocks,stay:{accommodations:[lodge],checkoutDays:[{localId:lodge.localId,sectionId:departure}]}};
  const changeCheckout=(sectionId:string)=>({...stay,stay:{...stay.stay,checkoutDays:[{localId:lodge.localId,sectionId}]}});
  await write(arrival,initial,stay,a).expect(404);
  expect((await write(arrival,initial,changeCheckout(foreign)).expect(422)).body.error.code).toBe("STAY_CHECKOUT_CONFLICT");
  expect((await write(departure,initial,changeCheckout(arrival)).expect(422)).body.error.code).toBe("STAY_CHECKOUT_CONFLICT");
  expect(await read()).toEqual(initial);

  const dayTips=[{localId:"day-tip",title:"Pack light",scope:"Before check-in",advice:"Bring a small bag."}];
  const annex={...lodge,localId:"annex",name:"Harbor Annex"};
  const bindings=[...stay.stay.checkoutDays,{localId:annex.localId,sectionId:arrival}];
  await write(arrival,initial,{...stay,dayTips,stay:{accommodations:[lodge,annex],checkoutDays:bindings}}).expect(200);
  await write(arrival,initial,stay).expect(409);
  const existing=await read();
  await write(arrival,existing,{...emptyBlocks,stay:{accommodations:[lodge,annex]}}).expect(200);
  const before=await read();
  expect(before.sections[0].blocks.stay.checkoutDays).toEqual(bindings);
  expect(before.sections[0].blocks.dayTips).toEqual(dayTips);
  for(const order of [{change:"remove"},{change:"move",toOrder:0},{change:"swap",toOrder:0}]){
    expect((await change(departure,before,order).expect(422)).body.error.code).toBe("STAY_CHECKOUT_CONFLICT");
  }
  expect(await read()).toEqual(before);

  const {body:{dayId:duplicate}}=await change(arrival,before,{change:"duplicate"}).expect(200);
  const after=await read();
  const [original,copy,finalDay]=after.sections;
  expect([original.id,copy.id,finalDay.id]).toEqual([arrival,duplicate,departure]);
  expect(original.blocks.stay.checkoutDays).toEqual(bindings);
  expect(copy.blocks.stay.checkoutDays).toEqual([
    {localId:copy.blocks.stay.accommodations[0].localId,sectionId:departure},
    {localId:copy.blocks.stay.accommodations[1].localId,sectionId:duplicate},
  ]);
  expect(copy.blocks.stay.accommodations[0].localId).not.toBe(lodge.localId);
  expect(copy.blocks.dayTips).toEqual([{...dayTips[0],localId:expect.any(String)}]);
  expect(copy.blocks.dayTips[0].localId).not.toBe(dayTips[0].localId);
  const {body:{draftId}}=await post("copies",host).send({sourceKind:"trip",sourceId:trip.tripId,
    revision:after.tripRevision,planRevision:after.collectionRevision}).expect(200);
  const exportPlan=(await get("collections/"+draftId+"/guide/plan",host).expect(200)).body.plan;
  expect(exportPlan.sections[0].blocks.stay.checkoutDays).toEqual([
    {localId:exportPlan.sections[0].blocks.stay.accommodations[0].localId,sectionId:exportPlan.sections[2].id},
    {localId:exportPlan.sections[0].blocks.stay.accommodations[1].localId,sectionId:exportPlan.sections[0].id},
  ]);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const summary=(await get("trips/targets/"+trip.targetId,host).expect(200)).body;
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const publicPath="public/trips/"+trip.targetId+"/plan";
  const visible=(await get(publicPath).expect(200)).body;
  expect(visible.sections[0].dayTips).toEqual([{title:dayTips[0].title,scope:dayTips[0].scope,advice:dayTips[0].advice}]);
  expect(JSON.stringify(visible)).not.toContain(dayTips[0].localId);
  const published=await read();
  await patch(path,host).send({title:"Stay test",expectedTripRevision:published.tripRevision,
    expectedCollectionRevision:published.collectionRevision,schedule:null,publicSections:{transport:true,stay:true,tips:false}}).expect(200);
  const hidden=(await get(publicPath).expect(200)).body;
  expect(hidden.sections[0]).not.toHaveProperty("dayTips");
  const retained=await read();
  expect(retained.sections[0].blocks.dayTips).toEqual(dayTips);
  await write(arrival,retained,{...original.blocks,dayTips:[],stay:{...original.blocks.stay,checkoutDays:[]}}).expect(200);
  expect((await read()).sections[0].blocks).toMatchObject({dayTips:[],stay:{checkoutDays:[]}});
});

it("copies a Guide checkout across pages and publishes only an eligible Trip checkout day number",async()=>{
  const {host,post,get,patch,sql}=await fixture();
  const {body:guide}=await post("guides",host).send({title:"Long itinerary",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},
    sections:Array.from({length:16},(_,index)=>({title:"Stop "+(index+1),description:null,
      blocks:index===0?{...emptyBlocks,stay:{accommodations:[lodge]}}:emptyBlocks})),
  }).expect(200);
  const [sourceArrival]=guide.affectedSectionIds as string[];
  const sourceDeparture=guide.affectedSectionIds[15] as string;
  const guidePath="collections/"+guide.collectionId+"/guide/plan";
  const guidePlan=(await get(guidePath,host).expect(200)).body.plan;
  await patch(guidePath,host).send({expectedRevision:guidePlan.collectionRevision,expectedLegacyRevision:guidePlan.legacyRevision,
    changes:[{type:"section",sectionId:sourceArrival,section:{title:"Stop 1",description:null,
      blocks:{...emptyBlocks,stay:{accommodations:[lodge],checkoutDays:[{localId:lodge.localId,sectionId:sourceDeparture}]}}}}],
  }).expect(200);
  const prepared=(await get("trips/sources/"+guide.collectionId,host).expect(200)).body;
  const title="Long Trip";
  const {body:trip}=await post("trips",host).send({title,source:{kind:"guide",guideId:guide.collectionId,
    expectedRevision:prepared.expectedRevision,expectedLegacyRevision:prepared.expectedLegacyRevision}}).expect(200);
  const path="trips/"+trip.tripId,publicPath="public/trips/"+trip.targetId+"/plan";
  const read=async()=>(await get(path+"/plan",host).expect(200)).body;
  const plan=await read();
  expect(plan.sections).toHaveLength(15);
  expect(plan.stayDays).toHaveLength(16);
  expect(plan.stayDays[15]).toMatchObject({displayOrder:15,title:"Stop 16"});
  const copiedDeparture=plan.stayDays[15].id;
  expect(copiedDeparture).not.toBe(sourceDeparture);
  expect(plan.sections[0].blocks.stay.checkoutDays).toEqual([
    {localId:plan.sections[0].blocks.stay.accommodations[0].localId,sectionId:copiedDeparture},
  ]);
  await get(publicPath).expect(404);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const summary=(await get("trips/targets/"+trip.targetId,host).expect(200)).body;
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const visible=(await get(publicPath).expect(200)).body;
  expect(visible.sections[0].stays).toEqual([{name:lodge.name,checkoutDay:16}]);
  expect(visible).not.toHaveProperty("stayDayOrders");
  expect(JSON.stringify(visible)).not.toContain(copiedDeparture);
  expect(JSON.stringify(visible)).not.toMatch(/checkoutDays|80\.00|Private booking/);
  const current=await read();
  await patch(path,host).send({title,expectedTripRevision:current.tripRevision,expectedCollectionRevision:current.collectionRevision,
    schedule:null,publicSections:{transport:true,stay:false,tips:true}}).expect(200);
  expect((await get(publicPath).expect(200)).body.sections[0].stays).toEqual([]);
  expect((await read()).sections[0].blocks.stay.checkoutDays).toEqual(plan.sections[0].blocks.stay.checkoutDays);
});
