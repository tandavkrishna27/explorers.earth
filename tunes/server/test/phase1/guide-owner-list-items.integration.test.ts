import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {publicGuidesProjection} from "../../publicProfile/publicGuidesProjection";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("resolves the exact owned My lists reference and preserves its private legacy snapshot",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const {rows:[source,unrelated]}=await sql.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES "+
    "($1,'books','Exact source','exact-source',0),($1,'books','Unrelated list','unrelated-list',1) RETURNING id",[host.accountId]);
  const recommendation=async(accountId:string,title:string)=>{
    const {rows:[entity]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('book',$1,'manual') RETURNING id",[title]);
    const {rows:[row]}=await sql.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES($1,'books',$2) RETURNING id",[accountId,entity.id]);
    return row.id as string;
  };
  const selected=await recommendation(host.accountId,"Original title");
  const unlinked=await recommendation(host.accountId,"Unlisted owner item");
  const foreign=await recommendation(a.accountId,"Other owner's recommendation");
  await sql.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",
    [source.id,selected,host.accountId]);
  await sql.query("INSERT INTO recommendation_display_overrides(recommendation_id,account_id,display_values) VALUES($1,$2,$3)",
    [selected,host.accountId,{title:"Owner private title"}]);
  const {body:guide}=await post("guides",host).send({title:"Owner My Lists guide",description:null,
    details:{...emptyGuideDetails,guideType:"collection"},sections:[{title:"Suggestions",description:null,blocks:guideEmptySectionBlocks}]}).expect(200);
  const [day]=guide.affectedSectionIds;
  const path="collections/"+guide.collectionId+"/guide";
  const read=async()=>(await get(path,host).expect(200)).body.guide;
  const before=await read();
  const add=(revision:number,recommendationId:string,collectionId:string|null)=>post(path+"/days/"+day+"/items",host)
    .send({revision,item:{kind:"listItem",timeLabel:"06:30",ref:{recommendationId,collectionId}}});
  await add(before.revision,selected,unrelated.id).expect(404);
  await add(before.revision,foreign,null).expect(404);
  const {body:{guide:linked}}=await add(before.revision,selected,source.id).expect(201);
  const [saved]=linked.sections[0].blocks.items;
  expect(saved).toMatchObject({kind:"listItem",localId:expect.any(String),timeLabel:"06:30",ref:{recommendationId:selected,collectionId:source.id,category:"books"},
    snapshot:{title:"Owner private title",collectionTitle:"Exact source",geometry:null}});
  const {body:{guide:withUnlinked}}=await add(linked.revision,unlinked,null).expect(201);
  expect(withUnlinked.sections[0].blocks.items).toEqual([saved,expect.objectContaining({ref:{recommendationId:unlinked,collectionId:null,category:"books"},
    snapshot:{title:"Unlisted owner item",collectionTitle:null,geometry:null}})]);

  await sql.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[source.id,selected]);
  await add((await read()).revision,selected,source.id).expect(404);
  expect((await read()).sections[0].blocks.items[0]).toEqual(saved);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const {rows:[{slug}]}=await sql.query("SELECT slug FROM collections WHERE id=$1",[guide.collectionId]);
  const visible=await publicGuidesProjection(db.runtime,"maya",1,undefined,slug);
  expect(visible.guides[0].guide_sections[0].Timeline).toEqual({morning:[],afternoon:[],evening:[]});
  expect(JSON.stringify(visible)).not.toMatch(/Owner private title|Unlisted owner item|Exact source/);
});
