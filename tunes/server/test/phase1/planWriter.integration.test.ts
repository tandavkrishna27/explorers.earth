import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const block={title:"Day",description:null,blocks:guideEmptySectionBlocks};
const guide=(days:number)=>({
  title:"Bali plan",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},
  sections:Array.from({length:days},()=>block),
});

it("last_ack_lost_one_guide",async()=>{
  const {host,post,sql}=await fixture();
  const key=randomUUID(),payload=guide(25);
  const create=()=>post("guides",host,key).send(payload);
  const {body}=await create().expect(200);
  expect(body.affectedSectionIds).toHaveLength(25);
  expect((await create().expect(200)).body).toEqual(body);
  expect((await sql.query("SELECT FROM collections WHERE account_id=$1 AND title='Bali plan'",[host.accountId])).rowCount).toBe(1);
});

it("day7_failure_rolls_back_whole_create",async()=>{
  const {host,post,sql}=await fixture();
  const data=guide(7);
  const title="Fixture fails on day seven";
  await sql.query("ALTER TABLE guide_sections ADD CONSTRAINT fixture_reject_day_seven CHECK(title<>'Fixture fails on day seven')");
  try {
    data.sections[6]={...block,title};
    await post("guides",host).send({...data,title}).expect(422);
    expect((await sql.query("SELECT FROM collections WHERE account_id=$1 AND title=$2",[host.accountId,title])).rowCount).toBe(0);
  } finally {
    await sql.query("ALTER TABLE guide_sections DROP CONSTRAINT fixture_reject_day_seven");
  }
});

it("rejects stale Guide edits after a legacy day update",async()=>{
  const {host,post,sql,patch}=await fixture();
  const {body}=await post("guides",host).send(guide(25)).expect(200);
  const {rows:[row]}=await sql.query(
    "SELECT revision::float8 FROM account_category_content_state WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await sql.query("UPDATE guide_sections SET title='Day 25 changed' WHERE id=$1",[body.affectedSectionIds[24]]);
  const change={expectedRevision:body.collectionRevision,expectedLegacyRevision:row.revision,
    changes:[{type:"section",sectionId:body.affectedSectionIds[1],section:{...block,title:"Day 2 changed"}}]};
  await patch("collections/"+body.collectionId+"/guide/plan",host).send(change).expect(409);
});

it.each([1,7,60])("creates a complete %s day Guide",async days=>{
  const {host,post}=await fixture();
  const {body}=await post("guides",host).send(guide(days)).expect(200);
  expect(body.affectedSectionIds).toHaveLength(days);
});

it.each([0,61])("refuses a %s day itinerary",async days=>{
  const {host,post}=await fixture();
  await post("guides",host).send(guide(days)).expect(422);
});

it("stores a linked hosted date and mirrors the exact target",async()=>{
  const {host,post,sql,targetId}=await fixture();
  const data=guide(1);
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",
    items:[{kind:"experience",localId:"hosted-date",timeLabel:null,targetId,snapshot:{title:"Untrusted title"}}]};
  const {body}=await post("guides",host).send({...data,sections:[{...block,blocks}]}).expect(200);
  const {rows:[saved]}=await sql.query("SELECT blocks FROM guide_sections WHERE id=$1",[body.affectedSectionIds[0]]);
  expect(saved.blocks.items[0].snapshot.title).toBe("Walk");
  const {rows}=await sql.query(
    "SELECT local_id,target_id FROM guide_entry_refs WHERE section_id=$1",[body.affectedSectionIds[0]]);
  expect(rows).toEqual([{local_id:"hosted-date",target_id:targetId}]);
});

it("updates v3 Guide section visibility through the revisioned writer and rejects stale settings",async()=>{
  const {host,post,sql,patch,get}=await fixture();
  const privateCost={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",
    items:[{kind:"place",localId:"private",timeLabel:null,place:{localId:"private",placeId:"fixture-private-cost",name:"Private lodge",formattedAddress:null,geometry:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:"987.65",budgetCurrency:"USD",source:"manual",verified:true}}],
    budget:{entries:[{localId:"private",placeId:"fixture-private-cost",name:"Private lodge",priceLevel:null,priceRange:null,customBudget:null,budgetAmount:"987.65",budgetCurrency:"USD"}],standalone:[]}};
  const {body:created}=await post("guides",host).send({...guide(1),sections:[{...block,blocks:privateCost}]}).expect(200);
  const path="collections/"+created.collectionId+"/guide/plan";
  const {body:{plan:before}}=await get(path,host).expect(200);
  expect(before.details.budgetEstimatePublic).toBe(false);
  expect(before.details.publicSections).toMatchObject({transport:true,stay:true,tips:true});
  const details={...before.details,publicSections:{...before.details.publicSections,stay:false,tips:true},budgetEstimatePublic:false};
  const result=await patch(path,host).send({expectedRevision:before.collectionRevision,expectedLegacyRevision:before.legacyRevision,
    changes:[{type:"details",details}]});
  expect(result.status,JSON.stringify(result.body)).toBe(200);
  expect(result.body.collectionRevision).toBe(before.collectionRevision+1);
  const {body:{plan:after}}=await get(path,host).expect(200);
  expect(after.details.publicSections).toEqual(details.publicSections);
  expect(after.details.budgetEstimatePublic).toBe(false);
  expect(after.sections[0].blocks.budget.entries[0].budgetAmount).toBe("987.65");
  await patch(path,host).send({expectedRevision:before.collectionRevision,expectedLegacyRevision:before.legacyRevision,
    changes:[{type:"details",details:before.details}]}).expect(409);
  const {body:{plan:current}}=await get(path,host).expect(200);
  await patch(path,host).send({expectedRevision:current.collectionRevision,expectedLegacyRevision:current.legacyRevision,changes:[
    {type:"details",details:current.details},{type:"sections",sections:current.sections.map(section=>({id:section.id,title:section.title,description:section.description,blocks:section.blocks}))}
  ]}).expect(422);
  const {rows:[stored]}=await sql.query("SELECT public_sections,budget_estimate_public FROM guide_collection_details WHERE collection_id=$1",[created.collectionId]);
  expect(stored.public_sections.stay).toBe(false);
  expect(stored.budget_estimate_public).toBe(false);
});

it("creates, reorders, and reloads a validated multi-destination Guide route",async()=>{
  const {host,post,get,patch}=await fixture();
  const stop=(name:string,placeId:string)=>({Place_Name:name,Place_Id:placeId,Place_Address:name+", India",Geometry:null});
  const route={starting:stop("Goa","goa"),intermediateCities:[{...stop("Mysuru","mysuru"),id:"middle",hasDate:false}],
    ending:stop("Kochi","kochi"),isMultiCity:true as const};
  const data={...guide(2),details:{...emptyGuideDetails,guideType:"itinerary" as const,multiCity:true,place:route}};
  const {body:created}=await post("guides",host).send(data).expect(200);
  const path="collections/"+created.collectionId+"/guide/plan";
  const {body:{plan:before}}=await get(path,host).expect(200);
  expect(before.details).toMatchObject({multiCity:true,place:route});
  const reordered={...route,intermediateCities:[{...stop("Mangalore","mangalore"),id:"new-stop",hasDate:false},route.intermediateCities[0]]};
  const next={...before.details,place:reordered};
  await patch(path,host).send({expectedRevision:before.collectionRevision,expectedLegacyRevision:before.legacyRevision,
    changes:[{type:"details",details:next}]}).expect(200);
  const {body:{plan:after}}=await get(path,host).expect(200);
  expect(after.details.place).toMatchObject({starting:expect.objectContaining({Place_Name:"Goa"}),
    intermediateCities:[expect.objectContaining({Place_Name:"Mangalore"}),expect.objectContaining({Place_Name:"Mysuru"})],
    ending:expect.objectContaining({Place_Name:"Kochi"})});
  await patch(path,host).send({expectedRevision:after.collectionRevision,expectedLegacyRevision:after.legacyRevision,
    changes:[{type:"details",details:{...after.details,place:{...reordered,starting:{...reordered.starting,Geometry:{lat:91,lng:0}}}}}]}).expect(422);
});

it("replaces a complete v3 section set with stable IDs and copied reference bindings",async()=>{
  const {host,post,patch,get,sql,targetId}=await fixture();
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",
    items:[{kind:"experience",localId:"hosted-date",timeLabel:"06:15",targetId,snapshot:{title:"Untrusted title"}}]};
  const {body:created}=await post("guides",host).send({...guide(1),sections:[{...block,title:"Day 1",blocks}]}).expect(200);
  const originalId=created.affectedSectionIds[0];
  const planPath="collections/"+created.collectionId+"/guide/plan";
  const {body:{plan:observed}}=await get(planPath,host).expect(200);
  const original=observed.sections[0];
  const duplicate=(await patch(planPath,host).send({expectedRevision:observed.collectionRevision,
    expectedLegacyRevision:observed.legacyRevision,changes:[{type:"sections",sections:[
      {id:originalId,title:original.title,description:original.description,blocks:original.blocks},
      {copyFromId:originalId,title:"Copied day",description:null,blocks:original.blocks},
    ]}]}).expect(200)).body;
  expect(duplicate.affectedSectionIds).toHaveLength(2);
  const {rows:copiedRefs}=await sql.query("SELECT section_id,local_id,target_id,source_required FROM guide_entry_refs WHERE section_id=ANY($1::uuid[]) ORDER BY section_id",
    [duplicate.affectedSectionIds]);
  expect(copiedRefs).toHaveLength(2);
  expect(copiedRefs.map(row=>row.target_id)).toEqual([targetId,targetId]);
  expect(copiedRefs.map(row=>row.local_id)).toEqual(["hosted-date","hosted-date"]);
  const {rows:[details]}=await sql.query("SELECT number_of_days FROM guide_collection_details WHERE collection_id=$1",[created.collectionId]);
  expect(details.number_of_days).toBe(2);

  const {body:{plan:latest}}=await get(planPath,host).expect(200);
  const keep=latest.sections[1];
  const removed=(await patch(planPath,host).send({expectedRevision:latest.collectionRevision,
    expectedLegacyRevision:latest.legacyRevision,changes:[{type:"sections",sections:[
      {id:keep.id,title:keep.title,description:keep.description,blocks:keep.blocks},
    ]}]}).expect(200)).body;
  expect(removed.affectedSectionIds).toEqual([keep.id]);
  expect((await sql.query("SELECT number_of_days FROM guide_collection_details WHERE collection_id=$1",[created.collectionId])).rows[0].number_of_days).toBe(1);
  expect((await sql.query("SELECT section_id FROM guide_entry_refs WHERE section_id=ANY($1::uuid[])",[duplicate.affectedSectionIds])).rows).toEqual([{section_id:keep.id}]);
});
