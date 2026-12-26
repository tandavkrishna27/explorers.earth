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
  const place={kind:"place",localId:"stop",timeLabel:null,place:{localId:"stop",placeId:"fixture",name:"Island stop",formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:"private lodging",budgetAmount:"240.50",budgetCurrency:"USD",source:"manual",verified:false}};
  const returnStop={kind:"place",localId:"return-stop",timeLabel:"afternoon",place:{localId:"return-stop",placeId:"fixture",name:"Return visit",formattedAddress:null,geometry:{location:{lat:1,lng:1}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}};
  const connector={fromLocalId:"stop",toLocalId:"return-stop",mode:"walk",distanceKm:1.5,estimatedMinutes:18};
  await sql.query("UPDATE guide_sections SET blocks=jsonb_set(jsonb_set(blocks,'{items}', $2::jsonb),'{transport,segments}',$3::jsonb) WHERE id=$1",
    [guide.affectedSectionIds[0],JSON.stringify([place,returnStop]),JSON.stringify([connector])]);
  expect((await publish()).status).toBe(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const slug=(await sql.query("SELECT slug FROM collections WHERE id=$1",[guide.collectionId])).rows[0].slug;
  await sql.query("UPDATE guide_collection_details SET estimated_budget=0,budget_currency='JPY',budget_type='per-person',budget_tier='luxury',budget_estimate_public=false WHERE collection_id=$1",[guide.collectionId]);
  let publicGuide=(await publicGuidesProjection(db.runtime,"maya",1,undefined,slug)).guides[0];
  expect(publicGuide).toMatchObject({Estimated_Budget:null,Estimated_Budget_Currency:null,Estimated_Budget_Basis:null,Budget_Type:null});
  await sql.query("UPDATE guide_collection_details SET budget_estimate_public=true WHERE collection_id=$1",[guide.collectionId]);
  publicGuide=(await publicGuidesProjection(db.runtime,"maya",1,undefined,slug)).guides[0];
  expect(publicGuide).toMatchObject({Estimated_Budget:0,Estimated_Budget_Currency:"JPY",Estimated_Budget_Basis:"per-person",Budget_Type:null});
  const issueAccess=async(audience:string,extra={})=>{
    const {rows:[current]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[target.target_id]);
    return patch("targets/"+target.target_id+"/access",host).send({expectedRevision:current.revision,audience,...extra});
  };
  const publicView=()=>publicGuidesProjection(db.runtime,"maya",1,undefined,slug);
  const visible=await publicView();
  expect(visible?.guides[0]?.guide_sections).toHaveLength(1);
  expect(visible?.guides[0]).toMatchObject({publicSections:{transport:true,stay:true,tips:true}});
  expect(JSON.stringify(visible)).toContain("Island stop");
  expect(visible?.guides[0]?.guide_sections[0]?.Transport).toMatchObject({segments:[{fromLocalId:"stop",toLocalId:"return-stop",distanceKm:1.5}]});
  expect(visible?.guides[0]?.guide_sections[0]).toMatchObject({Budget:null});
  expect(JSON.stringify(visible)).not.toMatch(/budgetAmount|budgetCurrency|customBudget|Plan_Budget|240\.50|private lodging/);
  const ownerPlan=()=>get("collections/"+guide.collectionId+"/guide/plan",host);
  const ownerCosts=(await ownerPlan().expect(200)).body.plan;
  expect(ownerCosts.details).toMatchObject({estimatedBudget:"0",budgetEstimatePublic:true,budgetCurrency:"JPY"});
  expect(ownerCosts.sections[0].blocks.items[0].place).toMatchObject({customBudget:"private lodging",budgetAmount:"240.50",budgetCurrency:"USD"});
  await sql.query("UPDATE guide_collection_details SET public_sections='{"+"\"transport\":false,\"stay\":false,\"tips\":false}"+"'::jsonb,tips_notes='[{\"text\":\"Private guide advice\"}]'::jsonb WHERE collection_id=$1",[guide.collectionId]);
  const hidden=await publicView();
  expect(hidden?.guides[0]).toMatchObject({Tips_Notes:null,publicSections:{transport:false,stay:false,tips:false}});
  expect(hidden?.guides[0].guide_sections[0]).toMatchObject({Transport:{segments:[]},Stay:{accommodations:[]}});
  expect(JSON.stringify(hidden)).not.toContain("Private guide advice");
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
  const stillOwned=(await ownerPlan().expect(200)).body.plan;
  expect(stillOwned.details).toMatchObject({estimatedBudget:"0",budgetEstimatePublic:true,budgetCurrency:"JPY"});
  expect(stillOwned.sections[0].blocks.items[0].place).toMatchObject({customBudget:"private lodging",budgetAmount:"240.50",budgetCurrency:"USD"});
});

it("keeps a published itinerary from losing its final mapped stop through revisioned writes",async()=>{
  const {host,post,patch,get,sql}=await fixture();
  const place=(localId:string,lat:number)=>({kind:"place",localId,timeLabel:null,place:{localId,placeId:"fixture-"+localId,name:"Mapped stop",formattedAddress:null,
    geometry:{location:{lat,lng:10}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}});
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items:[place("last",12)]};
  const {body:created}=await post("guides",host).send({title:"Mapped route",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},sections:[{title:"Day 1",description:null,blocks}]}).expect(200);
  const path="collections/"+created.collectionId+"/guide/plan";
  const target=(await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[created.collectionId])).rows[0];
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const {body:{plan:before}}=await get(path,host).expect(200);
  const change=async(sectionBlocks:unknown,expected=before.collectionRevision)=>patch(path,host).send({expectedRevision:expected,expectedLegacyRevision:before.legacyRevision,
    changes:[{type:"section",sectionId:before.sections[0].id,section:{title:"Day 1",description:null,blocks:sectionBlocks}}]});
  const empty={...blocks,items:[]};
  const removed=await change(empty);
  expect(removed.status,JSON.stringify(removed.body)).toBe(422);
  expect(removed.body.error.code).toBe("MAPPED_STOP_REQUIRED");
  const cleared={...blocks,items:[{...place("last",12),place:{...place("last",12).place,geometry:null}}]};
  const clearedResult=await change(cleared);
  expect(clearedResult.status).toBe(422);
  expect(clearedResult.body.error.code).toBe("MAPPED_STOP_REQUIRED");
  const {body:{plan:unchanged}}=await get(path,host).expect(200);
  expect(unchanged.collectionRevision).toBe(before.collectionRevision);
  expect(unchanged.sections[0].blocks.items[0].place.geometry.location.lat).toBe(12);
  const stale=await change(empty,before.collectionRevision-1);
  expect(stale.status).toBe(409);
  const draft={title:"Draft route",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},sections:[{title:"Day 1",description:null,blocks}]};
  const {body:draftCreated}=await post("guides",host).send(draft).expect(200);
  const {body:{plan:draftBefore}}=await get("collections/"+draftCreated.collectionId+"/guide/plan",host).expect(200);
  await patch("collections/"+draftCreated.collectionId+"/guide/plan",host).send({expectedRevision:draftBefore.collectionRevision,expectedLegacyRevision:draftBefore.legacyRevision,
    changes:[{type:"section",sectionId:draftBefore.sections[0].id,section:{title:"Day 1",description:null,blocks:empty}}]}).expect(200);
});

it("writes a typed hosted Experience from its authorized source and hides it after access is revoked",async()=>{
  const {host,post,patch,get,sql,db,targetId}=await fixture();
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items:[
    {kind:"experience",localId:"sunrise",timeLabel:"06:15",targetId,snapshot:{title:"Forged title"}},
  ]};
  const {body:guide}=await post("guides",host).send({title:"Sunrise plan",description:null,
    details:{...emptyGuideDetails,guideType:"collection"},sections:[{title:"Morning",description:null,blocks}]}).expect(200);
  const {body:{plan}}=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  expect(plan.sections[0].blocks.items[0]).toMatchObject({kind:"experience",targetId,snapshot:{title:"Walk"}});
  const {rows:[guideTarget]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+guideTarget.target_id+"/access",host).send({expectedRevision:guideTarget.revision,audience:"public"}).expect(200);
  const {rows:[row]}=await sql.query("SELECT slug FROM collections WHERE id=$1",[guide.collectionId]);
  const view=()=>publicGuidesProjection(db.runtime,"maya",1,undefined,row.slug);
  expect((await view()).guides[0].guide_sections[0].Plan_Items).toEqual([
    expect.objectContaining({kind:"experience",targetId,snapshot:{title:"Walk"}}),
  ]);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[targetId]);
  expect((await view()).guides[0].guide_sections[0].Plan_Items).toEqual([]);
  const owner=(await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200)).body.plan;
  expect(owner.sections[0].blocks.items[0]).toMatchObject({kind:"experience",targetId,snapshot:{title:"Walk"}});
});

it("writes the exact Experience catalog selection, keeps other pages stable and hides the item after catalog revocation",async()=>{
  const {host,post,patch,get,sql,db,targetId:otherTarget}=await fixture();
  const title="Glass mosaic fixture";
  const {rows:[entity]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('experience',$1,'manual') RETURNING id",[title]);
  const {rows:[catalog]}=await sql.query("INSERT INTO experience_entity_details(entity_id,family,form,approved_at,source_ref) "+
    "VALUES($1,'classes','original',now(),'fixture review') RETURNING target_id",[entity.id]);
  const lookup=()=>get("experience-catalog?intent=recommend&q="+encodeURIComponent(title),host);
  const selected=(await lookup().expect(200)).body.items[0];
  expect(selected).toMatchObject({title,targetId:catalog.target_id});
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3"};
  const note={kind:"note",localId:"page-two-note",timeLabel:null,text:"Keep the second page"};
  const {body:guide}=await post("guides",host).send({title:"Mosaic Guide",description:null,
    details:{...emptyGuideDetails,guideType:"collection"},sections:Array.from({length:21},(_,index)=>({title:`Section ${index+1}`,description:null,
      blocks:{...blocks,items:index===20?[note]:[]}}))}).expect(200);
  const path="collections/"+guide.collectionId+"/guide/plan";
  const read=async(cursor?:string)=>(await get(path+(cursor?"?cursor="+cursor:""),host).expect(200)).body.plan;
  const {rows:[guideTarget]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+guideTarget.target_id+"/access",host).send({expectedRevision:guideTarget.revision,audience:"public"}).expect(200);
  const before=await read(),last=(await read(before.nextCursor)).sections[0];
  const entry={kind:"experience",localId:"exact-mosaic-visit",timeLabel:null,targetId:selected.targetId,snapshot:{title:"Untrusted title"}};
  const write=(plan:typeof before,items:unknown[])=>patch(path,host).send({expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,
    changes:[{type:"section",sectionId:plan.sections[0].id,section:{title:"Section 1",description:null,blocks:{...blocks,items}}}]});
  await write(before,[entry]).expect(200);
  await write(before,[]).expect(409);
  const saved=await read();
  expect(saved.sections[0].id).toBe(before.sections[0].id);
  const expected={...entry,snapshot:{title}};
  expect(saved.sections[0].blocks.items).toEqual([expected]);
  expect((await read(saved.nextCursor)).sections[0]).toEqual(last);
  const {rows:[{slug}]}=await sql.query("SELECT slug FROM collections WHERE id=$1",[guide.collectionId]);
  const view=async()=>(await publicGuidesProjection(db.runtime,"maya",1,undefined,slug)).guides[0].guide_sections[0].Plan_Items;
  expect(await view()).toEqual([expected]);
  await sql.query("UPDATE experience_entity_details SET archived_at=now() WHERE target_id=$1",[selected.targetId]);
  expect((await lookup().expect(200)).body.items).toEqual([]);
  expect(await view()).toEqual([]);
  const laterNote={kind:"note",localId:"note-after-revoke",timeLabel:null,text:"Bring water"};
  await write(saved,[expected,laterNote]).expect(200);
  const retained=await read();
  expect(retained.sections[0].blocks.items).toEqual([expected,laterNote]);
  expect(await view()).toEqual([laterNote]);
  await write(retained,[{...expected,snapshot:{title:"Tampered title"}},laterNote]).expect(404);
  await write(retained,[{...entry,localId:"stale-picker-retry"},laterNote]).expect(404);
  await write(retained,[{...entry,targetId:otherTarget},laterNote]).expect(422);
  const unchanged=await read();
  expect(unchanged.collectionRevision).toBe(retained.collectionRevision);
  expect(unchanged.sections[0].blocks.items).toEqual([expected,laterNote]);
  await write(unchanged,[]).expect(200);
});

it("allows a Theme Guide with written advice and no mapped stop",async()=>{
  const {host,post,patch,sql}=await fixture();
  const {body:guide}=await post("guides",host).send({
    title:"How to travel light",description:"Packing advice",details:{...emptyGuideDetails,guideType:"collection"},sections:[],
  }).expect(200);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
});

it("copy_guide_without_trip creates independent private section and entry identities",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const {body:source}=await post("guides",host).send({title:"Bali plan",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},
    sections:[{title:"Day 1",description:null,blocks:{...guideEmptySectionBlocks,
      items:[{kind:"note",localId:"note",text:"Ordinary planning note",timeLabel:null}]}}]}).expect(200);
  const sourcePath="collections/"+source.collectionId+"/guide/plan";
  const latest=(await get(sourcePath,host).expect(200)).body.plan;
  const input={sourceId:source.collectionId,revision:latest.collectionRevision,legacyRevision:latest.legacyRevision};
  const key=globalThis.crypto.randomUUID();
  const copy=()=>post("copies",host,key).send(input);
  await post("copies",a).send(input).expect(404);
  const {body:{draftId}}=await copy().expect(200);
  expect((await copy().expect(200)).body).toEqual({draftId});
  const {rows:[draft]}=await sql.query("SELECT visibility,publication_state,trip_copy,guide_copy_source_id FROM collections WHERE id=$1",[draftId]);
  expect(draft).toEqual({visibility:"private",publication_state:"draft",trip_copy:null,guide_copy_source_id:source.collectionId});
  const draftPath="collections/"+draftId+"/guide/plan";
  const draftPlan=(await get(draftPath,host).expect(200)).body.plan;
  expect(draftPlan.sections[0].id).not.toBe(source.affectedSectionIds[0]);
  expect(draftPlan.sections[0].blocks.items[0]).toMatchObject({text:"Ordinary planning note"});
  expect(draftPlan.sections[0].blocks.items[0].localId).not.toBe("note");
  const {rows:[receipts]}=await sql.query("SELECT count(*)::int AS n FROM command_receipts WHERE operation='guide.copy' AND scope_id=$1",[source.collectionId]);
  expect(receipts.n).toBe(1);
  await patch(draftPath,host).send({expectedRevision:draftPlan.collectionRevision,expectedLegacyRevision:draftPlan.legacyRevision,
    changes:[{type:"title",title:"My private copy",description:null}]}).expect(200);
  expect((await get(sourcePath,host).expect(200)).body.plan.sections[0].title).toBe("Day 1");
});

it("keeps public source credit and exact scoped references only while independently visible",async()=>{
  const {host,a,post,get,sql,db}=await fixture();
  const {body:source}=await post("guides",host).send({title:"Source Guide",description:null,
    details:{...emptyGuideDetails,guideType:"collection"},sections:[]}).expect(200);
  const {rows:[book]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('book','Reading for Bali','manual') RETURNING id");
  const {rows:[rec]}=await sql.query("INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'books',$2,'published') RETURNING id",[host.accountId,book.id]);
  const {rows:lists}=await sql.query("INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) VALUES "+
    "($1,'books','Selected list','selected-list','public','published',0),($1,'books','Other list','other-list','public','published',1) RETURNING id",[host.accountId]);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=ANY($1::uuid[]) AND category IN ('guides','books')",[[host.accountId,a.accountId]]);
  await sql.query("UPDATE creator_accounts SET handle='bali-copy',onboarding_status='complete',public_profile=true WHERE id=$1",[a.accountId]);
  await sql.query("INSERT INTO collection_items(collection_id,account_id,category,recommendation_id,display_order) "+
    "SELECT id,$2,'books',$3,0 FROM collections WHERE id=ANY($1::uuid[])",[lists.map(list=>list.id),host.accountId,rec.id]);
  const {rows:[subject]}=await sql.query("SELECT target_id FROM recommendation_subjects WHERE recommendation_id=$1",[rec.id]);
  const client=await sql.connect();
  try{
    await client.query("BEGIN");
    const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items:[
      {kind:"catalogItem",localId:"one",timeLabel:"06:15",targetId:subject.target_id,snapshot:{title:"Reading for Bali"},tip:"Source-only tip"},
    ]};
    const {rows:[section]}=await client.query("INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,blocks) "+
      "VALUES($1,$2,0,$3,'Reading',$4) RETURNING id",[source.collectionId,host.accountId,blocks.version,blocks]);
    await client.query("INSERT INTO guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required) "+
      "VALUES($1,'one',$2,$3,$4,true)",[section.id,subject.target_id,lists[0].id,rec.id]);
    const legacyBlocks={...guideEmptySectionBlocks,items:[{
      kind:"listItem",localId:"legacy-book",timeLabel:null,
      ref:{collectionId:lists[0].id,recommendationId:rec.id,category:"books"},
      snapshot:{title:"Legacy title",collectionTitle:"Selected list",geometry:null},
    }]};
    await client.query("INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,blocks) "+
      "VALUES($1,$2,1,$3,'Legacy reading',$4)",[source.collectionId,host.accountId,legacyBlocks.version,legacyBlocks]);
    await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  async function publish(id:string){
    const {rows:[row]}=await sql.query("UPDATE collections SET visibility='public',publication_state='published' WHERE id=$1 RETURNING slug",[id]);
    await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[id]);
    return row.slug;
  }
  const sourceSlug=await publish(source.collectionId);
  await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id IN "+
    "(SELECT id FROM content_targets WHERE profile_id=ANY($1::uuid[]) OR collection_id=ANY($2::uuid[]) OR recommendation_id=$3 OR entity_id=$4)",
    [[host.accountId,a.accountId],lists.map(list=>list.id),rec.id,book.id]);
  const {body:{plan:observed}}=await get("collections/"+source.collectionId+"/guide/plan",host).expect(200);
  const input={sourceId:source.collectionId,revision:observed.collectionRevision,legacyRevision:observed.legacyRevision};
  const {body:{draftId}}=await post("copies",a).send(input).expect(200);
  const {body:trip}=await post("trips",a).send({title:"Scoped Trip",source:{
    kind:"guide",guideId:source.collectionId,expectedRevision:input.revision,expectedLegacyRevision:input.legacyRevision,
  }}).expect(200);
  const tripPath="trips/"+trip.tripId+"/plan";
  const exportInput={sourceKind:"trip",sourceId:trip.tripId,revision:trip.tripRevision,planRevision:trip.collectionRevision};
  const orderedTrip=(await get(tripPath,a).expect(200)).body;
  const choices=(await get("trips/"+trip.tripId+"/recommendations?query=Bali",a).expect(200)).body.items;
  expect(choices).toContainEqual(expect.objectContaining({collectionId:lists[0].id,recommendationId:rec.id,title:"Reading for Bali"}));
  const {rows:[saved]}=await sql.query("INSERT INTO saved(user_id,target_id) VALUES($1,$2) RETURNING id",[a.userId,subject.target_id]);
  await sql.query("INSERT INTO saved_sources(saved_id,target_id,recommendation_id) VALUES($1,$2,$3)",[saved.id,subject.target_id,rec.id]);
  await sql.query("INSERT INTO saved_source_paths(saved_id,recommendation_id,collection_id) VALUES($1,$2,$3)",[saved.id,rec.id,lists[0].id]);
  const savedChoices=(await get("trips/"+trip.tripId+"/recommendations?query=Bali&source=saved",a).expect(200)).body.items;
  expect(savedChoices).toEqual([expect.objectContaining({collectionId:lists[0].id,recommendationId:rec.id})]);
  const add=(collectionId:string)=>post("trips/"+trip.tripId+"/days/"+orderedTrip.sections[0].id+"/recommendations",a).send({
    collectionId,recommendationId:rec.id,expectedRevision:trip.tripRevision,expectedPlanRevision:orderedTrip.collectionRevision,
  });
  await add(source.collectionId).expect(404);
  const added=(await add(lists[0].id).expect(200)).body;
  await add(lists[0].id).expect(409);
  exportInput.planRevision=added.collectionRevision;
  const {body:{draftId:exportedId}}=await post("copies",a).send(exportInput).expect(200);
  const {body:tripPlan}=await get(tripPath,a).expect(200);
  expect(tripPlan.sections[0].referenceBindings).toBeUndefined();
  expect(tripPlan.sections[0].blocks.items.map((item:{snapshot:{title:string}})=>item.snapshot.title)).toEqual(["Reading for Bali","Reading for Bali"]);
  const copySlug=await publish(draftId);
  const view=async()=> (await publicGuidesProjection(db.runtime,"bali-copy",1,undefined,copySlug)).guides[0];
  let result=await view();
  expect(result.Source_Credit).toMatchObject({title:"Source Guide",slug:sourceSlug,handle:"maya"});
  expect(result.guide_sections.map((day:{Plan_Items:unknown[]})=>day.Plan_Items.length)).toEqual([1,1]);
  expect(JSON.stringify(result)).not.toContain("Source-only tip");
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[lists[0].id]);
  result=await view();
  expect(result.guide_sections.map((day:{Plan_Items:unknown[]})=>day.Plan_Items)).toEqual([[],[]]);
  const {body:{plan:ownerPlan}}=await get("collections/"+draftId+"/guide/plan",a).expect(200);
  expect(ownerPlan.sections[0].blocks.items[0].snapshot.title).toBe("Unavailable item");
  const revokedTrip=(await get(tripPath,a).expect(200)).body;
  expect(revokedTrip.sections[0].blocks.items.map((item:{snapshot:{title:string}})=>item.snapshot.title)).toEqual(["Unavailable item","Unavailable item"]);
  const exported=(await get("collections/"+exportedId+"/guide/plan",a).expect(200)).body.plan;
  expect(exported.sections[0].blocks.items[0].snapshot.title).toBe("Unavailable item");
  await post("copies",a).send(exportInput).expect(409);
  await post("copies",a).send(input).expect(409);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[source.collectionId]);
  expect((await view()).Source_Credit).toBeUndefined();
  await post("copies",a).send(input).expect(404);
  await sql.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[lists[0].id,rec.id]);
  const removed=(await view()).guide_sections[0];
  expect(removed.Plan_Items).toEqual([]);
  const {rows:[binding]}=await sql.query("SELECT source_required,source_list_id FROM guide_entry_refs "+
    "WHERE section_id=(SELECT id FROM guide_sections WHERE collection_id=$1 AND display_order=0)",[draftId]);
  expect(binding).toEqual({source_required:true,source_list_id:null});
  await sql.query("DELETE FROM collections WHERE id=$1",[source.collectionId]);
  const {rows:[copy]}=await sql.query("SELECT guide_is_copy,guide_copy_source_id FROM collections WHERE id=$1",[draftId]);
  expect(copy).toEqual({guide_is_copy:true,guide_copy_source_id:null});
  expect((await view()).Source_Credit).toBeUndefined();
});
