import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("same_key_one_use with a date-only private itinerary",async()=>{
  const {host,a,post,get,sql}=await fixture();
  const key=randomUUID();
  const payload={title:"Bali together",source:{kind:"blank"},startDate:"2035-08-20",endDate:"2035-08-22",timeZone:"Asia/Makassar"};
  const send=()=>post("trips",host,key).send(payload);
  const {body}=await send().expect(200);
  expect((await send().expect(200)).body).toEqual(body);
  expect((await sql.query("SELECT FROM participation_targets WHERE target_id=$1",[body.targetId])).rowCount).toBe(0);
  await get("trips/"+body.tripId+"/plan",host).expect(200);
  expect((await get("trips",host).expect(200)).body.items).toContainEqual(expect.objectContaining({tripId:body.tripId,title:"Bali together",audience:"private",published:false,destinationLabels:[],coverMediaId:null}));
  expect((await get("trips",a).expect(200)).body.items).toEqual([]);
  await get("trips/"+body.tripId+"/plan",a).expect(404);
  await get("collections/"+body.itineraryId+"/guide",host).expect(404);
  expect((await sql.query("SELECT FROM trips WHERE account_id=$1",[host.accountId])).rowCount).toBe(1);
});

it("two departures receive separate itineraries and owner Trip listing retains source and cancellation metadata",async()=>{
  const {host,a,sql,post,get}=await fixture();
  const {body:guide}=await post("guides",host).send({
    title:"Bali plan",description:null,details:{...emptyGuideDetails,guideType:"itinerary",multiCity:true,place:{isMultiCity:true,starting:{Place_Name:"Ubud",Place_Id:"",Place_Address:"",Geometry:null},intermediateCities:[],ending:{Place_Name:"Amed",Place_Id:"",Place_Address:"",Geometry:null}}},
    sections:[{title:"Day 1",description:null,blocks:guideEmptySectionBlocks}],
  }).expect(200);
  const read=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  const source={kind:"guide",guideId:guide.collectionId,expectedRevision:read.body.plan.collectionRevision,
    expectedLegacyRevision:read.body.plan.legacyRevision};
  const first=(await post("trips",host).send({title:"January Bali",source}).expect(200)).body;
  const latest=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  expect(latest.body.plan.collectionRevision).toBe(source.expectedRevision);
  const refreshed={...source,expectedLegacyRevision:latest.body.plan.legacyRevision};
  const second=(await post("trips",host).send({title:"February Bali",source:refreshed}).expect(200)).body;
  expect(new Set([first.itineraryId,second.itineraryId,guide.collectionId]).size).toBe(3);
  expect((await sql.query("SELECT count(*)::int AS count FROM trips WHERE source_guide_id=$1",[guide.collectionId])).rows[0].count).toBe(2);
  const owned=(await get("trips",host).expect(200)).body.items;
  expect(owned).toContainEqual(expect.objectContaining({tripId:first.tripId,sourceGuideId:guide.collectionId,cancelled:false}));
  expect(owned).toContainEqual(expect.objectContaining({tripId:second.tripId,sourceGuideId:guide.collectionId,cancelled:false}));
  expect((await get("trips",a).expect(200)).body.items).toEqual([]);
  const summary=(await get("trips/targets/"+first.targetId,host).expect(200)).body;
  const card=owned.find((item:{tripId:string})=>item.tripId===first.tripId);
  expect(card).toMatchObject({destinationLabels:["Ubud","Amed"],coverMediaId:summary.coverMediaId});
  expect(card.destinationLabels).toEqual(summary.destinationLabels);
  for(const key of ["meeting","overview","budget","grants","items"]) expect(card).not.toHaveProperty(key);
  await post("trips/targets/"+first.targetId+"/cancel",host).send({
    expectedRevision:summary.revision,expectedAccessRevision:summary.accessRevision,confirm:true,
  }).expect(200);
  expect((await get("trips",host).expect(200)).body.items)
    .toContainEqual(expect.objectContaining({tripId:first.tripId,sourceGuideId:guide.collectionId,cancelled:true}));
});

it("derives an inclusive civil end date from the authorized copied itinerary only when omitted",async()=>{
  const {host,a,post,get}=await fixture();
  const sections=["Arrival","Coastal walk","Departure"].map(title=>({title,description:null,blocks:guideEmptySectionBlocks}));
  const {body:guide}=await post("guides",host).send({
    title:"Three coastal days",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},sections,
  }).expect(200);
  const sourcePath="trips/sources/"+guide.collectionId;
  await get(sourcePath,a).expect(404);
  const {body:prepared}=await get(sourcePath,host).expect(200);
  expect(prepared).toEqual({title:"Three coastal days",dayCount:3,expectedRevision:expect.any(Number),
    expectedLegacyRevision:expect.any(Number)});
  const source={kind:"guide",guideId:guide.collectionId,expectedRevision:prepared.expectedRevision,
    expectedLegacyRevision:prepared.expectedLegacyRevision};
  const input={title:"Coastal weekend",source,startDate:"2035-03-10",timeZone:"America/New_York"};
  await post("trips",a).send(input).expect(404);
  await post("trips",host).send({...input,endDate:"2035-03-09"}).expect(422);
  const {body:copied}=await post("trips",host).send(input).expect(200);
  const {body:implicitPlan}=await get("trips/"+copied.tripId+"/plan",host).expect(200);
  expect(implicitPlan).toMatchObject({startDate:"2035-03-10",endDate:"2035-03-12",timeZone:"America/New_York",sectionCount:3,startsAt:null});

  await post("trips",host).send({...input,endDate:"2035-03-16"}).expect(409);
  const {body:refreshed}=await get(sourcePath,host).expect(200);
  const {body:manual}=await post("trips",host).send({...input,endDate:"2035-03-16",source:{
    ...source,expectedRevision:refreshed.expectedRevision,expectedLegacyRevision:refreshed.expectedLegacyRevision,
  }}).expect(200);
  const {body:manualPlan}=await get("trips/"+manual.tripId+"/plan",host).expect(200);
  expect(manualPlan).toMatchObject({startDate:"2035-03-10",endDate:"2035-03-16",sectionCount:3});
  const {body:{plan:original}}=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  const originalIds=original.sections.map((day:{id:string})=>day.id);
  const copiedIds=implicitPlan.sections.map((day:{id:string})=>day.id);
  const manualIds=manualPlan.sections.map((day:{id:string})=>day.id);
  expect(new Set([...originalIds,...copiedIds,...manualIds]).size).toBe(9);
  expect(original.sections.map((day:{title:string})=>day.title)).toEqual(sections.map(day=>day.title));
  expect(original.details.startDate).toBeNull();
});

it("a date-only Trip obtains a view-only pool after an explicit zoned departure",async()=>{
  const {host,a,post,patch,get,sql}=await fixture();
  const {body}=await post("trips",host).send({title:"Sunrise trip",source:{kind:"blank"}}).expect(200);
  const schedule={startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",
    departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}};
  const edit={title:"Sunrise trip",expectedTripRevision:body.tripRevision,expectedCollectionRevision:body.collectionRevision,schedule};
  await patch("trips/"+body.tripId,a).send(edit).expect(404);
  await patch("trips/"+body.tripId,host).send(edit).expect(200);
  const read=(await get("trips/"+body.tripId+"/plan",host).expect(200)).body;
  expect(new Date(read.startsAt).toISOString()).toBe("2035-01-09T22:00:00.000Z");
  const {rows}=await sql.query("SELECT mode,cutoff_at FROM participation_targets WHERE target_id=$1",[body.targetId]);
  expect(rows).toEqual([{mode:"view",cutoff_at:new Date("2035-01-09T22:00:00.000Z")}]);
  await patch("trips/"+body.tripId,host).send(edit).expect(409);
});

it("export_strips_team_and_logistics and opens an independent private Guide",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const {body:sourceGuide}=await post("guides",host).send({
    title:"Bali on a budget",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary",estimatedBudget:"135.75",budgetCurrency:"USD"},
    sections:[{title:"Ubud",description:null,blocks:guideEmptySectionBlocks}],
  }).expect(200);
  const {body:{plan:source}}=await get("collections/"+sourceGuide.collectionId+"/guide/plan",host).expect(200);
  const trip=(await post("trips",host).send({title:"Bali friends trip",source:{
    kind:"guide",guideId:sourceGuide.collectionId,expectedRevision:source.collectionRevision,
    expectedLegacyRevision:source.legacyRevision,
  }}).expect(200)).body;
  await patch("trips/"+trip.tripId,host).send({
    title:"Bali friends trip",expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}},
  }).expect(200);
  const plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const input={sourceKind:"trip",sourceId:trip.tripId,revision:plan.tripRevision,planRevision:plan.collectionRevision};
  await post("copies",a).send(input).expect(404);
  await post("copies",host).send({...input,revision:trip.tripRevision}).expect(409);
  const key=globalThis.crypto.randomUUID();
  const {draftId}=(await post("copies",host,key).send(input).expect(200)).body;
  expect((await post("copies",host,key).send(input).expect(200)).body).toEqual({draftId});
  const guide=(await get("collections/"+draftId+"/guide/plan",host).expect(200)).body.plan;
  expect(guide.sections).toHaveLength(plan.sectionCount);
  expect(guide.sections[0].id).not.toBe(plan.sections[0].id);
  expect(guide.details).toMatchObject({startDate:null,estimatedBudget:"135.75",budgetCurrency:"USD"});
  expect(guide.sections[0].title).toBe("Ubud");
  const {rows:[copy]}=await sql.query("SELECT title,visibility,publication_state,trip_copy FROM collections WHERE id=$1",[draftId]);
  expect(copy).toEqual({title:"Bali friends trip",visibility:"private",publication_state:"draft",trip_copy:null});
  const {rows:[{n}]}=await sql.query("SELECT count(*)::int AS n FROM trips WHERE itinerary_id=$1",[draftId]);
  expect(n).toBe(0);
});

it("pages and exports all 60 days and rejects a continuation after a revision change",async()=>{
  const {host,a,post,get,patch}=await fixture();
  const sections=Array.from({length:60},(_,index)=>({title:"Bali day "+(index+1),description:null,blocks:guideEmptySectionBlocks}));
  const {body:guide}=await post("guides",host).send({title:"Sixty days in Bali",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary",estimatedBudget:"135.75",budgetCurrency:"USD"},sections}).expect(200);
  const {body:{plan:source}}=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  const {body:trip}=await post("trips",host).send({title:"Sixty days in Bali",source:{
    kind:"guide",guideId:guide.collectionId,expectedRevision:source.collectionRevision,
    expectedLegacyRevision:source.legacyRevision,
  }}).expect(200);
  const path="trips/"+trip.tripId+"/plan";
  const {body:first}=await get(path,host).expect(200);
  expect(first.sectionCount).toBe(60);
  expect(first.sections).toHaveLength(15);
  const next=path+"?afterOrder="+first.nextOrder+"&tripRevision="+first.tripRevision+"&collectionRevision="+first.collectionRevision;
  expect(first.nextOrder).toBe(14);
  await get(next,a).expect(404);
  const names=first.sections.map((day:{title:string})=>day.title);
  let page=first;
  while(page.nextOrder!==null){
    const url=path+"?afterOrder="+page.nextOrder+"&tripRevision="+first.tripRevision+"&collectionRevision="+first.collectionRevision;
    page=(await get(url,host).expect(200)).body;
    names.push(...page.sections.map((day:{title:string})=>day.title));
  }
  expect(names).toEqual(sections.map(day=>day.title));
  const {body:{draftId}}=await post("copies",host).send({
    sourceKind:"trip",sourceId:trip.tripId,revision:first.tripRevision,planRevision:first.collectionRevision,
  }).expect(200);
  const {body:{plan:copy}}=await get("collections/"+draftId+"/guide/plan",host).expect(200);
  expect(copy.sectionCount).toBe(60);
  expect(copy.details).toMatchObject({estimatedBudget:"135.75",budgetCurrency:"USD"});
  const allCopied=[];
  const sourceIds=new Set<string>();
  let originalPage=(await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200)).body.plan;
  for(;;){
    for(const day of originalPage.sections)sourceIds.add(day.id);
    if(originalPage.nextCursor===null)break;
    const cursor=encodeURIComponent(originalPage.nextCursor);
    originalPage=(await get("collections/"+guide.collectionId+"/guide/plan?cursor="+cursor,host).expect(200)).body.plan;
  }
  let exportedPage=copy;
  for(;;){
    allCopied.push(...exportedPage.sections);
    if(exportedPage.nextCursor===null)break;
    const cursor=encodeURIComponent(exportedPage.nextCursor);
    exportedPage=(await get("collections/"+draftId+"/guide/plan?cursor="+cursor,host).expect(200)).body.plan;
  }
  expect(allCopied.map(day=>day.title)).toEqual(names);
  expect(allCopied.some(day=>sourceIds.has(day.id))).toBe(false);
  await patch("trips/"+trip.tripId,host).send({
    title:"Updated Bali",expectedTripRevision:first.tripRevision,expectedCollectionRevision:first.collectionRevision,schedule:null,
  }).expect(200);
  await get(next,host).expect(409);
});
