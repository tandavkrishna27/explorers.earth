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

it("authors owner-only v3 day items without projecting or copying their source or dependent rows",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const {rows:[source,wrongList]}=await sql.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES "+
    "($1,'books','Private shelf','private-shelf',2),($1,'books','Wrong shelf','wrong-shelf',3) RETURNING id",[host.accountId]);
  const {rows:[entity]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('book','Private notebook','manual') RETURNING id");
  const {rows:[owned,foreign]}=await sql.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES($1,'books',$3),($2,'books',$3) RETURNING id",
    [host.accountId,a.accountId,entity.id]);
  await sql.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",
    [source.id,owned.id,host.accountId]);
  const place={kind:"place",localId:"public-stop",timeLabel:null,place:{localId:"public-stop",placeId:"lookout",name:"Public lookout",formattedAddress:null,
    geometry:{location:{lat:15,lng:10}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}};
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items:[place]};
  const {body:guide}=await post("guides",host).send({title:"Owner selection itinerary",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections:[
      {title:"First",description:null,blocks},{title:"Second",description:null,blocks:{...blocks,items:[]}},
    ]}).expect(200);
  const [first,second]=guide.affectedSectionIds;
  const path="collections/"+guide.collectionId+"/guide/plan";
  const read=async()=>(await get(path,host).expect(200)).body.plan;
  const before=await read();
  const change=(plan:typeof before,changes:unknown[])=>patch(path,host)
    .send({expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,changes});
  const add={type:"addOwnedListItem",sectionId:first,recommendationId:owned.id,collectionId:source.id,timeLabel:"06:30",at:0};
  await change(before,[{...add,collectionId:wrongList.id}]).expect(404);
  await change(before,[{...add,recommendationId:foreign.id,collectionId:null}]).expect(404);
  const key=globalThis.crypto.randomUUID();
  const firstWrite=await change(before,[add]).set("Idempotency-Key",key);
  expect(firstWrite.status,JSON.stringify(firstWrite.body)).toBe(200);
  expect((await change(before,[add]).set("Idempotency-Key",key).expect(200)).body).toEqual(firstWrite.body);
  await change(before,[add]).expect(409);
  const withOwnerItem=await read();
  const [saved,publicStop]=withOwnerItem.sections[0].blocks.items;
  expect(saved).toMatchObject({kind:"listItem",timeLabel:"06:30",localId:expect.any(String),
    ref:{recommendationId:owned.id,collectionId:source.id,category:"books"},snapshot:{title:"Private notebook",collectionTitle:"Private shelf",geometry:null}});
  expect(publicStop).toMatchObject({localId:"public-stop"});
  await get(path,a).expect(404);
  const edit=(id:string,title:string,items:unknown[],extras={})=>({type:"section",sectionId:id,
    section:{title,description:null,blocks:{...blocks,items,...extras}}});
  await change(withOwnerItem,[edit(first,"First",[{...saved,localId:"fabricated"},publicStop])]).expect(422);
  await change(withOwnerItem,[edit(first,"First",[{...saved,ref:{...saved.ref,collectionId:wrongList.id}},publicStop])]).expect(422);
  await change(withOwnerItem,[edit(first,"First",[{...saved,snapshot:{...saved.snapshot,title:"Fabricated title"}},publicStop])]).expect(422);
  await change(withOwnerItem,[edit(second,"Second",[saved])]).expect(422);
  await sql.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[source.id,owned.id]);
  const afterRevoked=await read();
  await change(afterRevoked,[edit(first,"First",[publicStop]),edit(second,"Second",[{...saved,timeLabel:"08:00"}])]).expect(200);
  const moved=await read();
  expect(moved.sections[1].blocks.items).toEqual([{...saved,timeLabel:"08:00"}]);
  const withPrivateLinks=await change(moved,[edit(second,"Second",[]),edit(first,"First",[saved,publicStop],{
    transport:{segments:[{fromLocalId:saved.localId,toLocalId:"public-stop",mode:"walk",estimatedMinutes:7,distanceKm:0.5}]},
    budget:{entries:[{localId:saved.localId,placeId:"owner-linked-budget",name:"Private notebook fee",
      priceLevel:null,priceRange:null,customBudget:null,budgetAmount:"88.50",budgetCurrency:"USD"}]},
  })]);
  expect(withPrivateLinks.status,JSON.stringify(withPrivateLinks.body)).toBe(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int,c.slug FROM resource_access p JOIN content_targets t ON t.id=p.target_id "+
    "JOIN collections c ON c.id=t.collection_id WHERE c.id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const visible=(await publicGuidesProjection(db.runtime,"maya",1,undefined,target.slug)).guides[0];
  expect(visible.guide_sections[0]).toMatchObject({Plan_Items:[{localId:"public-stop"}],Transport:{segments:[]},Budget:null});
  const assertPrivate=(projection:unknown)=>{
    const serialized=JSON.stringify(projection);
    for(const value of ["Private notebook","Private shelf",saved.localId,source.id,owned.id,"88.50"]){
      expect(serialized).not.toContain(value);
    }
  };
  assertPrivate(visible);
  const {body:publicResponse}=await get("profiles/maya/recommendations/guides/"+target.slug).expect(200);
  expect(JSON.stringify(publicResponse)).toContain("Public lookout");
  assertPrivate(publicResponse);
  const latest=await read();
  expect(latest.sections[0].blocks).toMatchObject({items:[saved,publicStop],budget:{entries:[{localId:saved.localId,budgetAmount:"88.50"}]}});
  const {body:trip}=await post("trips",host).send({title:"New departure",source:{
    kind:"guide",guideId:guide.collectionId,expectedRevision:latest.collectionRevision,expectedLegacyRevision:latest.legacyRevision,
  }}).expect(200);
  const tripPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(tripPlan.sections[0].blocks).toMatchObject({items:[{kind:"place",place:{name:"Public lookout"}}],transport:{segments:[]},budget:{entries:[]}});
  assertPrivate(tripPlan);
  const renewed=await read();
  await patch("collections/"+trip.itineraryId+"/guide/plan",host).send({
    expectedRevision:tripPlan.collectionRevision,expectedLegacyRevision:renewed.legacyRevision,
    changes:[{...add,sectionId:tripPlan.sections[0].id,collectionId:null}],
  }).expect(404);
  const {body:{draftId}}=await post("copies",host).send({sourceId:guide.collectionId,
    revision:renewed.collectionRevision,legacyRevision:renewed.legacyRevision}).expect(200);
  const guideCopy=(await get("collections/"+draftId+"/guide/plan",host).expect(200)).body.plan;
  expect(guideCopy.sections[0].blocks).toMatchObject({items:[{kind:"place",place:{name:"Public lookout"}}],transport:{segments:[]},budget:{entries:[]}});
  assertPrivate(guideCopy);
  const current=await read();
  expect(current.sections[0].blocks).toEqual(latest.sections[0].blocks);
  await change(current,[edit(first,"First",[publicStop])]).expect(200);
  expect((await read()).sections[0].blocks.items).toEqual([publicStop]);
});
