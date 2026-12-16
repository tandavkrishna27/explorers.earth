import {expect,it} from "vitest";
import {offeringCreate,offeringEdit} from "../../shared/phase1/hosting";

const draft={title:"Trek",family:"outdoor"};
const id="c995302e-29fe-4b2c-9a1e-c0ecab50cb13";
it("rejects conflicting durations, orphan stops and privilege fields",()=>{
  for(const fields of [{durationQty:1},{extraMinutes:15},{durationQty:0,durationUnit:"day"},
    {durationQty:2,durationUnit:"hour",extraMinutes:60},{durationQty:3,durationUnit:"week",flexible:true},
    {steps:[{id,title:"Start",locationId:id}]},{steps:[{id,title:"A"},{id,title:"B"}]},
    {locations:[{id,name:"A",kind:"area",latitude:25}]},{accountId:id},{visibility:"public"},
    {base:{targetId:id,expectedRevision:1},managedTargetId:id},{expectedRevision:1}])
    expect(offeringCreate.safeParse({...draft,...fields}).success,JSON.stringify(fields)).toBe(false);
  expect(offeringEdit.safeParse(draft).success).toBe(false);
});
it("accepts minimal, flexible and multi-day drafts",()=>{
  for(const fields of [{},{flexible:true},{durationQty:25,durationUnit:"day"},
    {durationQty:2,durationUnit:"hour",extraMinutes:30,locations:[{id,name:"Camp",kind:"stop"}],steps:[{id,title:"Camp",locationId:id}]}])
    expect(offeringCreate.safeParse({...draft,...fields}).success).toBe(true);
});
