import {tripDateConflict} from "../../../shared/phase1/trips";
import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks,guideReadableBlocksSchema} from "../../../shared/explorersGuideContract";
import {tripEndFromDayCount,tripInput} from "../../../shared/phase1/trips";
import {blankTripPlan,copyTripPlan,TripCopyNeedsReview} from "../../application/phase1/tripPlanCopy";

const sourceItem=randomUUID();
const sourceList=randomUUID();
const targetId=randomUUID();
const place={localId:"visit",placeId:"place",name:"Cafe",formattedAddress:null,geometry:null,types:[],tips:"Private tip",
  photos:[{mediaId:randomUUID(),fileName:null,width:null,height:null,aspectRatio:null}],
  priceLevel:null,priceRange:null,customBudget:null,budgetAmount:"0.005",budgetCurrency:"KWD",source:"manual" as const,verified:false};
function sourceDay(title:string){
  return {id:randomUUID(),title,description:"Private description",blocks:guideReadableBlocksSchema.parse({
    ...guideEmptySectionBlocks,
    items:[
      {kind:"place",localId:"visit",timeLabel:"06:15",place},
      {kind:"listItem",localId:"book",timeLabel:null,ref:{recommendationId:sourceItem,collectionId:sourceList,category:"books"},
        snapshot:{title:"Old book title",collectionTitle:"Source list",geometry:null}},
      {kind:"note",localId:"note",timeLabel:null,text:"Private meeting link"},
    ],
    stay:{accommodations:[{...place,localId:"stay"}]},
    dayTips:[{localId:"day-tip",title:"Private day tip",scope:"Arrival",advice:"Owner instructions"}],
    transport:{segments:[{fromLocalId:"visit",toLocalId:"stay",mode:"walk",distanceKm:1,estimatedMinutes:15}]},
    budget:{entries:[{localId:"visit",placeId:"place",name:"Cafe",priceLevel:null,priceRange:null,customBudget:null,
      budgetAmount:"0.005",budgetCurrency:"KWD"}]},
    preTasks:{items:[{localId:"task",label:"Pack water",done:true}]}
  })};
}

it("remaps the same local IDs independently in separate days with consistent transport, costs and registry",()=>{
  const days=[sourceDay("Arrival"),sourceDay("Second day")];
  const copied=copyTripPlan(days,{selectReference:()=>({
    kind:"catalogItem",title:"Verified title",targetId,source:{collectionId:sourceList,recommendationId:sourceItem}
  })});
  const [a,b]=copied;
  expect(copied.map(day=>day.title)).toEqual(["Arrival","Second day"]);
  expect(a.id).not.toBe(days[0].id);
  expect(a.blocks.items[0].localId).not.toBe(b.blocks.items[0].localId);
  for(const day of copied){
    const [visit,book]=day.blocks.items;
    expect(day.blocks.transport.segments[0]).toMatchObject({
      fromLocalId:visit.localId,toLocalId:day.blocks.stay.accommodations[0].localId
    });
    expect(day.blocks.budget.entries[0]).toMatchObject({localId:visit.localId,budgetAmount:"0.005",budgetCurrency:"KWD"});
    expect(book).toMatchObject({targetId,snapshot:{title:"Verified title"}});
    expect(day.references).toEqual([{localId:book.localId,targetId,sourceListId:sourceList,
      sourceRecommendationId:sourceItem,sourceRequired:true}]);
    expect(day.blocks.preTasks.items[0].done).toBe(false);
  }
  expect(copied.every(day=>day.blocks.dayTips===undefined)).toBe(true);
  expect(JSON.stringify(copied)).not.toMatch(/Private|Old book title|Owner instructions/);
});

it("leaves source data alone, drops protected references and does not export source-owned assets",()=>{
  const day=sourceDay("Arrival");
  const original=structuredClone(day);
  const [copy]=copyTripPlan([day],{selectReference:()=>null});
  expect(day).toEqual(original);
  expect(copy.blocks.items).toEqual([expect.objectContaining({place:expect.objectContaining({photos:[]})})]);
  expect(copy.references).toEqual([]);
  expect(()=>copyTripPlan([day],{selectReference:()=>undefined})).toThrow(TripCopyNeedsReview);
});

it("produces genuinely independent blank days and checks date-only input",()=>{
  const days=blankTripPlan(2);
  expect(days[0].id).not.toBe(days[1].id);
  expect(days[0].blocks).not.toBe(days[1].blocks);
  expect(days[0].blocks.items).toEqual([]);
  expect(()=>blankTripPlan(61)).toThrow(TripCopyNeedsReview);
  const base={title:"Bali",source:{kind:"blank"}};
  expect(tripInput.safeParse(base).success).toBe(true);
  for(const dates of [
    {startDate:"2030-01-10"},
    {startDate:"2030-01-10",endDate:"2030-01-09",timeZone:"Asia/Makassar"},
    {startDate:"2030-01-10",endDate:"2030-01-10",timeZone:"+08:00"},
    {startDate:"2030-02-30",endDate:"2030-03-02",timeZone:"Asia/Makassar"}
  ]) expect(tripInput.safeParse({...base,...dates}).success).toBe(false);
  expect(tripInput.safeParse({...base,startDate:"2030-01-10",endDate:"2030-01-10",timeZone:"Asia/Makassar"}).success).toBe(true);
  expect(tripInput.safeParse({...base,startDate:"2030-01-10",timeZone:"Asia/Makassar"}).success).toBe(true);
  expect(tripEndFromDayCount("2036-02-28",3)).toBe("2036-03-01");
  expect(tripEndFromDayCount("9999-12-31",2)).toBeNull();
});

it("compares public hosted dates in the Trip zone, including midnight and a different itinerary day",()=>{
  const hosted={targetId:"fixture",title:"Walk",handle:null,
    startsAt:"2035-01-09T22:00:00.000Z",endsAt:"2035-01-10T16:00:00.000Z"};
  const trip={startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar"};
  expect(tripDateConflict(trip,hosted,0)).toBeNull();
  expect(tripDateConflict(trip,hosted,1)).toBe("different-day");
  expect(tripDateConflict({...trip,startDate:"2035-01-11"},hosted)).toBe("outside-trip");
  expect(tripDateConflict({...trip,timeZone:"America/Los_Angeles"},hosted)).toBe("outside-trip");
});

it("keeps a standalone expense once with a fresh ID in each copy",()=>{
 const expense={localId:"city-fee",name:"City fee",budgetAmount:"0.006",budgetCurrency:"KWD"};
 const source=sourceDay("Arrival");
 source.blocks.budget.standalone=[expense];
 const first=copyTripPlan([source],{selectReference:()=>null})[0].blocks.budget.standalone;
 const second=copyTripPlan([source],{selectReference:()=>null})[0].blocks.budget.standalone;
 expect(first).toEqual([{...expense,localId:expect.any(String)}]);
 expect(second).toEqual([{...expense,localId:expect.any(String)}]);
 expect(new Set([first?.[0].localId,second?.[0].localId,expense.localId]).size).toBe(3);
 expect(source.blocks.budget.standalone).toEqual([expense]);
});
