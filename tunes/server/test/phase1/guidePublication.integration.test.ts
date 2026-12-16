import {publicGuidesProjection} from "../../publicProfile/publicGuidesProjection";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("requires an actual mapped stop on both publication paths and accepts zero coordinates",async()=>{
  const {host,post,patch,get,sql,db}=await fixture();
  const blocks={...guideEmptySectionBlocks,items:[{kind:"note",localId:"tip",timeLabel:null,text:"Take water"}]};
  const {body:guide}=await post("guides",host).send({
    title:"Bali walk",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},
    sections:[{title:"Day 1",description:null,blocks}],
  }).expect(200);
  const legacy={expectedRevision:guide.collectionRevision,visibility:"public",publicationState:"published"};
  const access=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  const target=access.rows[0];
  const publish=async()=>{
    const {rows:[fresh]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[target.target_id]);
    return patch("targets/"+target.target_id+"/access",host).send({expectedRevision:fresh.revision,audience:"public"});
  };
  const read=()=>get("collections/"+guide.collectionId+"/guide/plan",host);
  expect((await read().expect(200)).body.plan.publication).toMatchObject({dayCount:1,stopCount:0,canPublish:false});
  expect((await patch("collections/"+guide.collectionId,host).send(legacy).expect(422)).body.error.code).toBe("MAPPED_STOP_REQUIRED");
  expect((await publish()).body.error.code).toBe("MAPPED_STOP_REQUIRED");
  const place={kind:"place",localId:"stop",timeLabel:null,place:{localId:"stop",placeId:"fixture",name:"Island stop",formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}};
  await sql.query("UPDATE guide_sections SET blocks=jsonb_set(blocks,'{items}', $2::jsonb) WHERE id=$1",
    [guide.affectedSectionIds[0],JSON.stringify([place])]);
  expect((await publish()).status).toBe(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const slug=(await sql.query("SELECT slug FROM collections WHERE id=$1",[guide.collectionId])).rows[0].slug;
  const issueAccess=async(audience:string,extra={})=>{
    const {rows:[current]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[target.target_id]);
    return patch("targets/"+target.target_id+"/access",host).send({expectedRevision:current.revision,audience,...extra});
  };
  const publicView=()=>publicGuidesProjection(db.runtime,"maya",1,undefined,slug);
  const visible=await publicView();
  expect(visible?.guides[0]?.guide_sections).toHaveLength(1);
  expect(JSON.stringify(visible)).toContain("Island stop");
  expect((await issueAccess("link")).status).toBe(200);
  const {rows:[shared]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[target.target_id]);
  const link=await post("targets/"+target.target_id+"/links",host).send({expectedRevision:shared.revision,action:"issue"});
  expect(link.status).toBe(200);
  const code=new URL(link.body.url).hash.slice(1);
  expect(code).not.toBe("");
  const {body:{proof}}=await post("links/exchange",host).send({targetId:target.target_id,token:code}).expect(200);
  const linked=await get("targets/"+target.target_id+"/view").set("X-View-Proof",proof).expect(200);
  expect(linked.body.items).toEqual([{id:guide.affectedSectionIds[0],title:"Day 1"}]);
  expect(JSON.stringify(linked.body)).not.toContain("Island stop");
  expect((await issueAccess("private",{published:false})).status).toBe(200);
  await post("links/exchange",host).send({targetId:target.target_id,token:code}).expect(404);
  await get("targets/"+target.target_id+"/view").set("X-View-Proof",proof).expect(404);
  expect((await publicView())?.guides??[]).toHaveLength(0);
});

it("allows a Theme Guide with written advice and no mapped stop",async()=>{
  const {host,post,patch,sql}=await fixture();
  const {body:guide}=await post("guides",host).send({
    title:"How to travel light",description:"Packing advice",details:{...emptyGuideDetails,guideType:"collection"},sections:[],
  }).expect(200);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
});
