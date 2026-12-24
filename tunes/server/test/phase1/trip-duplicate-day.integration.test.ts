import {randomUUID} from "node:crypto";
import supertest from "supertest";
import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("duplicates an owned Trip day once with fresh visit IDs, intact references and unchanged attendance",async()=>{
  const {app,host,a,post,get,sql,targetId,decide}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Duplicate Trip day",source:{kind:"blank"},
    startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar"}).expect(200);
  const base="trips/"+trip.tripId;
  const read=async()=>(await get(base+"/plan",host).expect(200)).body;
  const versions=(plan:{tripRevision:number;collectionRevision:number})=>({
    expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,
  });
  const initial=await read();
  const dayId=initial.sections[0].id;
  const later=(await post(base+"/days/"+trip.tripId+"/order",host).send({...versions(initial),change:"add"}).expect(200)).body.dayId;
  const dayPath=base+"/days/"+dayId;
  await post(dayPath+"/recommendations",host).send({...versions(await read()),targetId,fromSaved:false}).expect(200);
  const linked=await read();
  const hosted=linked.sections[0].blocks.items[0];
  const place={localId:"stop",placeId:"fixture-stop",name:"Coast",formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],
    tips:"Bring water",photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false};
  const blocks={...linked.sections[0].blocks,
    items:[{kind:"place",localId:place.localId,timeLabel:null,place},hosted],
    transport:{segments:[{fromLocalId:place.localId,toLocalId:hosted.localId,mode:"walk",distanceKm:1.5,estimatedMinutes:20}]},
    budget:{entries:[{localId:place.localId,placeId:place.placeId,name:place.name,priceLevel:null,priceRange:null,
      customBudget:null,budgetAmount:"15",budgetCurrency:"USD"}]},
    packingList:{items:[{localId:"pack",label:"Water bottle",done:true}]},
  };
  await supertest(app).put("/api/explorers/v1/"+dayPath+"/blocks").set("Origin","http://127.0.0.1:51474")
    .set("Cookie",host.cookie).set("Idempotency-Key",randomUUID()).send({...versions(linked),blocks}).expect(200);
  await decide(a,"join").expect(200);
  const before=await read();
  const order=dayPath+"/order",payload={...versions(before),change:"duplicate"};
  await post(order,a).send(payload).expect(404);
  await post(order,host).send({...payload,expectedPlanRevision:before.collectionRevision-1}).expect(409);
  await post(base+"/days/"+randomUUID()+"/order",host).send(payload).expect(404);
  expect((await read()).sections).toEqual(before.sections);
  const key=randomUUID();
  const receipt=(await post(order,host,key).send(payload).expect(200)).body;
  expect((await post(order,host,key).send(payload).expect(200)).body).toEqual(receipt);
  const after=await read();
  const [original,copy,shifted]=after.sections;
  expect(original).toEqual(before.sections[0]);
  expect([original.id,copy.id,shifted.id]).toEqual([dayId,receipt.dayId,later]);
  expect(copy.id).not.toBe(original.id);
  expect(after.sections.map((day:{displayOrder:number})=>day.displayOrder)).toEqual([0,1,2]);
  expect(after).toMatchObject({sectionCount:3,startDate:before.startDate,endDate:before.endDate,tripRevision:before.tripRevision,
    collectionRevision:before.collectionRevision+1});
  const [copiedStop,copiedHosted]=copy.blocks.items;
  expect(copiedStop.localId).not.toBe(place.localId);
  expect(copiedStop.place).toMatchObject({...place,localId:copiedStop.localId});
  expect(copiedHosted.localId).not.toBe(hosted.localId);
  expect(copiedHosted).toMatchObject({...hosted,localId:copiedHosted.localId});
  expect(copy.blocks.transport.segments).toEqual([{...blocks.transport.segments[0],fromLocalId:copiedStop.localId,toLocalId:copiedHosted.localId}]);
  expect(copy.blocks.budget.entries).toMatchObject([{...blocks.budget.entries[0],localId:copiedStop.localId}]);
  expect(copy.blocks.packingList.items[0]).toMatchObject({label:"Water bottle",done:true});
  expect(copy.blocks.packingList.items[0].localId).not.toBe("pack");
  const fixed=before.hostedDates[0];
  expect(after.hostedDates).toEqual([fixed,{...fixed,sectionId:copy.id,localId:copiedHosted.localId}]);
  expect((await sql.query("SELECT user_id,state FROM participations WHERE target_id=$1",[targetId])).rows)
    .toEqual([{user_id:a.userId,state:"confirmed"}]);
});
