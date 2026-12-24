import {describe,expect,it,vi} from "vitest";
import {previewTripDayOrder,tripDayMoveDownTarget,tripDayOrderRequest} from "./tripDayOrder";

const plan={tripId:"trip",tripRevision:8,collectionRevision:13,sectionCount:3,
  sections:[{id:"day-a",displayOrder:0},{id:"day-b",displayOrder:1},{id:"day-c",displayOrder:2}]};

describe("Trip day ordering",()=>{
  it("previews intervening days with stable IDs and writes the chosen destination with both revisions",()=>{
    expect(previewTripDayOrder(plan.sections,"day-a",2,"move").map(({day,toOrder})=>[day.id,toOrder]))
      .toEqual([["day-b",0],["day-c",1],["day-a",2]]);
    expect(previewTripDayOrder(plan.sections,"day-c",0,"move").map(({day,toOrder})=>[day.id,toOrder]))
      .toEqual([["day-c",0],["day-a",1],["day-b",2]]);
    expect(previewTripDayOrder(plan.sections,"day-a",3,"move")).toEqual([]);
    expect(previewTripDayOrder(plan.sections,"day-a",0,"move")).toEqual([]);
    expect(tripDayOrderRequest(plan,{change:"move",toOrder:2})).toEqual({expectedRevision:8,expectedPlanRevision:13,change:"move",toOrder:2});
  });
  it("exchanges only the selected days in either direction",()=>{
    const expected=[["day-c",0],["day-a",2]];
    expect(previewTripDayOrder(plan.sections,"day-a",2,"swap").map(({day,toOrder})=>[day.id,toOrder])).toEqual(expected);
    expect(previewTripDayOrder(plan.sections,"day-c",0,"swap").map(({day,toOrder})=>[day.id,toOrder])).toEqual(expected);
    expect(tripDayOrderRequest(plan,{change:"swap",toOrder:2})).toEqual({expectedRevision:8,expectedPlanRevision:13,change:"swap",toOrder:2});
  });
  it("targets the following day and keeps both revision tokens in the existing up command",()=>{
    expect(tripDayMoveDownTarget(plan,"day-a",()=>true)).toBe("day-b");
    expect(tripDayOrderRequest(plan,"up")).toEqual({expectedRevision:8,expectedPlanRevision:13,change:"up"});
  });
  it("asks before moving fixed sessions and returns no target when the owner cancels",()=>{
    const confirm=vi.fn(()=>false);
    expect(tripDayMoveDownTarget({...plan,hostedDates:[{sectionId:"day-b"}]},"day-a",confirm)).toBeNull();
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("does not ask or move beyond the final day",()=>{
    const confirm=vi.fn(()=>true);
    expect(tripDayMoveDownTarget(plan,"day-c",confirm)).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });
});
