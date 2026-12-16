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
