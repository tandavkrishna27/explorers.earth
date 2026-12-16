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
  expect((await get("trips",host).expect(200)).body.items).toContainEqual(expect.objectContaining({tripId:body.tripId,title:"Bali together"}));
  expect((await get("trips",a).expect(200)).body.items).toEqual([]);
  await get("trips/"+body.tripId+"/plan",a).expect(404);
  await get("collections/"+body.itineraryId+"/guide",host).expect(404);
  expect((await sql.query("SELECT FROM trips WHERE account_id=$1",[host.accountId])).rowCount).toBe(1);
});

it("two departures receive separate itineraries and do not modify the Guide",async()=>{
  const {host,sql,post,get}=await fixture();
  const {body:guide}=await post("guides",host).send({
    title:"Bali plan",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},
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
