import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("moves and swaps Trip days atomically while keeping day IDs stable",async()=>{
  const {host,a,post,get,sql,targetId,decide}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Move day fixture",source:{kind:"blank"},
    startDate:"2035-01-10",endDate:"2035-01-12",timeZone:"Asia/Makassar"}).expect(200);
  const path="trips/"+trip.tripId+"/days/";
  let plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  while(plan.sections.length<3){
    await post(path+trip.tripId+"/order",host).send({expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,change:"add"}).expect(200);
    plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  }
  const ids=plan.sections.map((day:{id:string})=>day.id);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await post(path+ids[0]+"/recommendations",host).send({expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,targetId,fromSaved:false}).expect(200);
  plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  await decide(a,"join").expect(200);
  const attendance=()=>sql.query("SELECT user_id,state FROM participations WHERE target_id=$1 ORDER BY user_id",[targetId]);
  const priorAttendance=(await attendance()).rows;
  expect(priorAttendance).toEqual([{user_id:a.userId,state:"confirmed"}]);
  const versions={expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision};
  const order=path+ids[0]+"/order";
  await post(order,a).send({...versions,change:"move",toOrder:2}).expect(404);
  await post(order,host).send({...versions,change:"move",toOrder:3}).expect(409);
  await post(order,host).send({...versions,expectedRevision:plan.tripRevision+1,change:"move",toOrder:2}).expect(409);
  const before=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(before.sections).toEqual(plan.sections);
  expect(before.collectionRevision).toBe(plan.collectionRevision);
  await post(order,host).send({...versions,change:"move",toOrder:2}).expect(200);
  const after=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(after.sections.map((day:{id:string})=>day.id)).toEqual([ids[1],ids[2],ids[0]]);
  expect(after.sections.map((day:{displayOrder:number})=>day.displayOrder)).toEqual([0,1,2]);
  expect(after).toMatchObject({startDate:"2035-01-10",endDate:"2035-01-12",tripRevision:plan.tripRevision,collectionRevision:plan.collectionRevision+1});
  expect(after.sections[2].blocks).toEqual(plan.sections[0].blocks);
  expect(after.hostedDates).toContainEqual(expect.objectContaining({sectionId:ids[0],targetId}));
  expect(after.hostedDates).toEqual(plan.hostedDates);
  expect((await attendance()).rows).toEqual(priorAttendance);
  await post(order,host).send({...versions,change:"move",toOrder:0}).expect(409);
  await post(order,host).send({...versions,expectedPlanRevision:after.collectionRevision,change:"move",toOrder:0}).expect(200);
  const restored=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(restored.sections.map((day:{id:string})=>day.id)).toEqual(ids);
  const swapVersions={expectedRevision:restored.tripRevision,expectedPlanRevision:restored.collectionRevision};
  await post(order,host).send({...versions,change:"swap",toOrder:2}).expect(409);
  await post(order,host).send({...swapVersions,change:"swap",toOrder:3}).expect(409);
  await post(order,host).send({...swapVersions,change:"swap",toOrder:0}).expect(200);
  const afterRejectedSwap=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(afterRejectedSwap).toMatchObject({collectionRevision:restored.collectionRevision,sections:restored.sections});

  await post(order,host).send({...swapVersions,change:"swap",toOrder:2}).expect(200);
  const swapped=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(swapped.sections.map((day:{id:string})=>day.id)).toEqual([ids[2],ids[1],ids[0]]);
  expect(swapped.sections[1]).toEqual(restored.sections[1]);
  expect(swapped.sections[2].blocks).toEqual(restored.sections[0].blocks);
  expect(swapped).toMatchObject({startDate:restored.startDate,endDate:restored.endDate,tripRevision:restored.tripRevision,
    collectionRevision:restored.collectionRevision+1,hostedDates:restored.hostedDates});
  expect((await attendance()).rows).toEqual(priorAttendance);
});
