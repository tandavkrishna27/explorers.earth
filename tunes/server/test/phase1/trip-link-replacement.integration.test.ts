import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("atomically replaces a hosted Trip reference without changing either Experience or a sibling Trip",async()=>{
  const {host,a,post,get,sql,targetId,offeringId}=await fixture();
  const trip=(await post("trips",host).send({title:"January replacement",source:{kind:"blank"}}).expect(200)).body;
  const sibling=(await post("trips",host).send({title:"February sibling",source:{kind:"blank"}}).expect(200)).body;
  const tripPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const siblingPlan=(await get("trips/"+sibling.tripId+"/plan",host).expect(200)).body;
  const add=(id:string,dayId:string,expectedPlanRevision:number,target:string)=>post("trips/"+id+"/days/"+dayId+"/recommendations",host)
    .send({expectedRevision:id===trip.tripId?trip.tripRevision:sibling.tripRevision,expectedPlanRevision,targetId:target,fromSaved:false});
  const first=(await add(trip.tripId,tripPlan.sections[0].id,trip.collectionRevision,targetId).expect(200)).body;
  const firstPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const linked=firstPlan.sections[0].blocks.items.find((item:{targetId?:string})=>item.targetId===targetId) as {localId:string}|undefined;
  expect(linked).toBeDefined();
  await add(sibling.tripId,siblingPlan.sections[0].id,sibling.collectionRevision,targetId).expect(200);
  const created=(await post("offerings/"+offeringId+"/runs",host).send({mode:"cohort",
    start:{date:"2035-01-11",time:"07:00",zone:"Asia/Makassar"},end:{date:"2035-01-11",time:"11:00",zone:"Asia/Makassar"},
    logistics:{meeting:"Independent event"},sessions:[]}).expect(200)).body;
  const replacementTarget=created.targetId as string;
  await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id=$1",[replacementTarget]);
  const replace="trips/"+trip.tripId+"/days/"+tripPlan.sections[0].id+"/recommendations/replace";
  const payload={expectedRevision:trip.tripRevision,expectedPlanRevision:first.collectionRevision,
    localId:linked!.localId,targetId:replacementTarget,fromSaved:false,confirmMove:true};
  await post(replace,a).send(payload).expect(404);
  await post(replace,host).send({...payload,expectedPlanRevision:payload.expectedPlanRevision-1}).expect(409);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[replacementTarget]);
  await post(replace,host).send(payload).expect(404);
  await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id=$1",[replacementTarget]);
  const receipt=(await post(replace,host).send(payload).expect(200)).body;
  const updated=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(updated.sections[0].blocks.items).toContainEqual(expect.objectContaining({targetId:replacementTarget,
    kind:"experience",snapshot:expect.objectContaining({title:"Walk"})}));
  expect(updated.sections[0].blocks.items.find((item:{targetId?:string})=>item.targetId===replacementTarget).localId).not.toBe(linked!.localId);
  expect((await sql.query("SELECT local_id,target_id FROM guide_entry_refs WHERE section_id=$1",[tripPlan.sections[0].id])).rows)
    .toEqual([expect.objectContaining({target_id:replacementTarget})]);
  expect(updated.sections[0].blocks.items).not.toContainEqual(expect.objectContaining({targetId}));
  const siblingAfter=(await get("trips/"+sibling.tripId+"/plan",host).expect(200)).body;
  expect(siblingAfter.sections[0].blocks.items).toContainEqual(expect.objectContaining({targetId}));
  expect(siblingAfter.sections[0].blocks.items).not.toContainEqual(expect.objectContaining({targetId:replacementTarget}));
  expect((await get("public/hosted/"+targetId).expect(200)).body.title).toBe("Walk");
  expect((await sql.query("SELECT count(*)::int AS count FROM participations WHERE target_id=ANY($1::uuid[])",[[targetId,replacementTarget]])).rows[0].count).toBe(0);
  expect(receipt.collectionRevision).toBe(first.collectionRevision+1);
});
