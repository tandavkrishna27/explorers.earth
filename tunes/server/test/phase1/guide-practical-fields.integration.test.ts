import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {publicGuidesProjection} from "../../publicProfile/publicGuidesProjection";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("persists an optional public HTTPS post and projects day tips only when disclosed",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const {body:guide}=await post("guides",host).send({
    title:"Ferry advice",description:null,details:{...emptyGuideDetails,guideType:"collection"},
    sections:[{title:"Ferry day",description:null,blocks:{...guideEmptySectionBlocks,version:"guide-section-blocks/v3"}}],
  }).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int,c.slug FROM resource_access p "+
    "JOIN content_targets t ON t.id=p.target_id JOIN collections c ON c.id=t.collection_id WHERE c.id=$1",[guide.collectionId]);
  const path="collections/"+guide.collectionId+"/guide/plan";
  const read=async()=>(await get(path,host).expect(200)).body.plan;
  const publicView=async()=>(await publicGuidesProjection(db.runtime,"maya",1,undefined,target.slug))?.guides[0];
  const update=(plan:Awaited<ReturnType<typeof read>>,changes:unknown[],actor=host)=>patch(path,actor).send({
    expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,changes,
  });
  const initial=await read();
  const relatedPostUrl="https://example.org/reel?post=5";
  const dayTip={localId:"ferry-tip",title:"Early ferry",scope:"Before departure",advice:"Bring a printed ticket"};
  const detailChange=(details:unknown)=>({type:"details",details});
  const dayChange=(dayTips:unknown)=>({type:"section",sectionId:initial.sections[0].id,section:{
    title:"Ferry day",description:null,blocks:{...initial.sections[0].blocks,dayTips},
  }});
  await update(initial,[detailChange({...initial.details,relatedPostUrl:"http://example.org"})]).expect(422);
  await update(initial,[detailChange({...initial.details,relatedPostUrl})],a).expect(404);
  await update(initial,[detailChange({...initial.details,relatedPostUrl}),dayChange([dayTip])]).expect(200);
  await update(initial,[dayChange([])]).expect(409);
  expect(await publicView()).toBeUndefined();
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const visible=await publicView();
  expect(visible.Related_Post_Url).toBe(relatedPostUrl);
  expect(visible.guide_sections[0].Day_Tips).toEqual([dayTip]);
  let owner=await read();
  const {relatedPostUrl:omitted,...olderDetails}=owner.details;
  expect(omitted).toBe(relatedPostUrl);
  await update(owner,[detailChange({...olderDetails,publicSections:{transport:true,stay:true,tips:false}}),dayChange(undefined)]).expect(200);
  const hidden=await publicView();
  expect(hidden.Related_Post_Url).toBe(relatedPostUrl);
  expect(hidden.guide_sections[0]).not.toHaveProperty("Day_Tips");
  owner=await read();
  expect(owner.details.relatedPostUrl).toBe(relatedPostUrl);
  expect(owner.sections[0].blocks.dayTips).toEqual([dayTip]);
  await update(owner,[detailChange({...owner.details,relatedPostUrl:null}),dayChange([])]).expect(200);
  expect((await publicView()).Related_Post_Url).toBeNull();
  expect((await read()).sections[0].blocks.dayTips).toEqual([]);
});
