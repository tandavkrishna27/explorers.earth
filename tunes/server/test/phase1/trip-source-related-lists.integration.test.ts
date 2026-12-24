import {randomUUID} from "node:crypto";
import type {Pool} from "pg";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const versions=(trip:{tripRevision:number;collectionRevision:number})=>({
  expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
});
const guideInput=(title:string)=>({title,description:null,details:{...emptyGuideDetails,guideType:"itinerary"},
  sections:[{title:"Day one",description:null,blocks:{...guideEmptySectionBlocks,items:[{
    kind:"place",localId:"mapped",timeLabel:null,place:{localId:"mapped",placeId:"fixture",name:"Island stop",formattedAddress:null,
      geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,
      customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false},
  }]}}],
});

async function list(sql:Pick<Pool,"query">,accountId:string,title:string,slug:string,publiclyVisible=true){
  const id=randomUUID();
  await sql.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
    VALUES($1,$2,'books',$3,$4,0,CASE WHEN $5 THEN 'public' ELSE 'private' END,CASE WHEN $5 THEN 'published' ELSE 'draft' END)`,
    [id,accountId,title,slug,publiclyVisible]);
  return id;
}

async function link(sql:Pick<Pool,"query">,accountId:string,guideId:string,listId:string,order=0,outgoing=true){
  const {rows:[row]}=await sql.query(`INSERT INTO collection_list_links(account_id,host_collection_id,host_category,linked_collection_id,linked_category,display_order)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,outgoing?[accountId,guideId,"guides",listId,"books",order]:
    [accountId,listId,"books",guideId,"guides",order]);
  return row.id as string;
}

it("captures whole-itinerary links in order for new own-Guide copies and lets one Trip detach or retain them independently",async()=>{
  const {host,post,patch,get,sql,db}=await fixture();
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN ('guides','books')",[host.accountId]);
  const {body:guide}=await post("guides",host).send(guideInput("Owned island Guide")).expect(200);
  await expect(db.runtime.query("SELECT public.phase1_capture_trip_source_related_lists()")).rejects.toMatchObject({code:"42501"});
  const sourcePath="trips/sources/"+guide.collectionId;
  const copyInput=async (title:string)=>{
    const {body:source}=await get(sourcePath,host).expect(200);
    return {title,source:{kind:"guide",guideId:guide.collectionId,
      expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision}};
  };
  const {body:earlier}=await post("trips",host).send(await copyInput("Trip before source links")).expect(200);
  const outgoing=await list(sql,host.accountId,"South coast books","south-coast-books");
  const privateId=await list(sql,host.accountId,"Private route estimates","private-route-estimates",false);
  const incoming=await list(sql,host.accountId,"North coast books","north-coast-books");
  const edgeIds=[await link(sql,host.accountId,guide.collectionId,outgoing),
    await link(sql,host.accountId,guide.collectionId,privateId,1),await link(sql,host.accountId,guide.collectionId,incoming,0,false)];
  const input=await copyInput("First inherited Trip");
  const copyKey=randomUUID();
  const locked=await sql.connect();
  try{
    await locked.query("BEGIN");
    await locked.query("SELECT id FROM content_targets WHERE collection_id=$1 FOR UPDATE",[incoming]);
    const blocked=await post("trips",host,copyKey).send(input).expect(503);
    expect(blocked.body.error).toMatchObject({code:"UNAVAILABLE",retryable:true});
    expect((await get("trips",host).expect(200)).body.items.map((trip:{tripId:string})=>trip.tripId)).toEqual([earlier.tripId]);
  }finally{
    try{await locked.query("ROLLBACK");}finally{locked.release();}
  }
  const {body:first}=await post("trips",host,copyKey).send(input).expect(200);
  const {body:sibling}=await post("trips",host).send(await copyInput("Independent inherited Trip")).expect(200);
  const path="trips/"+first.tripId;
  const publicPlan="public/trips/"+first.targetId+"/plan";
  const siblingRead="trips/"+sibling.tripId+"/plan";
  const {body:draft}=await get(path+"/plan",host).expect(200);
  const {body:other}=await get(siblingRead,host).expect(200);
  expect(draft.relatedListBindings.map((binding:{collection:{id:string}})=>binding.collection.id)).toEqual([outgoing,privateId,incoming]);
  expect(draft.relatedListBindings.map((binding:{linkId:string})=>binding.linkId))
    .not.toEqual(other.relatedListBindings.map((binding:{linkId:string})=>binding.linkId));
  expect((await get("trips/"+earlier.tripId+"/plan",host).expect(200)).body.relatedListBindings).toEqual([]);
  expect(draft.relatedLists).toEqual([]);

  const {body:tripScope}=await get("trips/targets/"+first.targetId,host).expect(200);
  await patch("targets/"+first.targetId+"/access",host).send({expectedRevision:tripScope.accessRevision,audience:"public"}).expect(200);
  expect((await get(publicPlan).expect(200)).body.relatedLists).toEqual([]);
  const {rows:[guideScope]}=await sql.query(`SELECT t.id,a.revision::int FROM content_targets t
    JOIN resource_access a ON a.target_id=t.id WHERE t.collection_id=$1`,[guide.collectionId]);
  const {body:published}=await patch("targets/"+guideScope.id+"/access",host).send({expectedRevision:guideScope.revision,audience:"public"}).expect(200);
  const {body:visible}=await get(publicPlan).expect(200);
  expect(visible.relatedLists.map((item:{slug:string})=>item.slug)).toEqual(["south-coast-books","north-coast-books"]);
  expect(JSON.stringify(visible)).not.toMatch(/Private route estimates|private-route-estimates/);
  expect(JSON.stringify(visible)).not.toContain(privateId);

  const {body:current}=await get(path+"/plan",host).expect(200);
  const {body:detachedOutgoing}=await patch(path+"/related-lists",host).send({...versions(current),action:"remove",
    linkId:draft.relatedListBindings[0].linkId}).expect(200);
  const {body:retained}=await patch(path+"/related-lists",host).send({...versions(detachedOutgoing),action:"add",collectionId:outgoing}).expect(200);
  expect(retained.tripRevision).toBe(current.tripRevision+2);
  await patch("targets/"+guideScope.id+"/access",host).send({expectedRevision:published.revision,audience:"private",published:false}).expect(200);
  expect((await get(publicPlan).expect(200)).body.relatedLists.map((item:{slug:string})=>item.slug)).toEqual(["south-coast-books"]);
  const {body:ownerStill}=await get(path+"/plan",host).expect(200);
  const authored=ownerStill.relatedListBindings.find((binding:{collection:{id:string}})=>binding.collection.id===outgoing);
  expect(authored).toMatchObject({collection:{id:outgoing,ownerPath:true,publicPath:{slug:"south-coast-books"}}});
  expect(authored.linkId).not.toBe(draft.relatedListBindings[0].linkId);
  const detach={action:"remove",linkId:draft.relatedListBindings[2].linkId};
  await patch(path+"/related-lists",host).send({...versions(ownerStill),...detach}).expect(200);
  expect((await get(path+"/plan",host).expect(200)).body.relatedListBindings.map((binding:{collection:{id:string}})=>binding.collection.id))
    .toEqual([privateId,outgoing]);
  expect((await get(siblingRead,host).expect(200)).body.relatedListBindings).toEqual(other.relatedListBindings);
  const {rows:sourceLinks}=await sql.query("SELECT id FROM collection_list_links WHERE id=ANY($1::uuid[])",[edgeIds]);
  expect(sourceLinks.map(row=>row.id)).toEqual(expect.arrayContaining(edgeIds));
});

it("copies only public foreign links, rechecks both sides and the exact edge, and preserves manual Trip attachments on revocation",async()=>{
  const {host,a,post,patch,get,sql}=await fixture();
  await sql.query("UPDATE creator_accounts SET handle='source-trip-owner',onboarding_status='complete',public_profile=true WHERE id=$1",[a.accountId]);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=ANY($1::uuid[]) AND category IN ('guides','books')",
    [[host.accountId,a.accountId]]);
  await sql.query(`UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1
    WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1)`,[a.accountId]);
  const {body:guide}=await post("guides",host).send(guideInput("Foreign published source Guide")).expect(200);
  const publicId=await list(sql,host.accountId,"Public island recommendations","public-island-books");
  const privateId=await list(sql,host.accountId,"Private source list title","private-source-slug",false);
  const manual=await list(sql,a.accountId,"Owner authored Trip reading","authored-trip-books");
  const inheritedEdge=await link(sql,host.accountId,guide.collectionId,publicId);
  await link(sql,host.accountId,guide.collectionId,privateId,1);
  const sourcePath="trips/sources/"+guide.collectionId;
  async function audience(collectionId:string,audience:"public"|"private"){
    const {rows:[current]}=await sql.query(`SELECT t.id,p.revision::int FROM content_targets t
      JOIN resource_access p ON p.target_id=t.id WHERE t.collection_id=$1`,[collectionId]);
    return patch("targets/"+current.id+"/access",host)
      .send({expectedRevision:current.revision,audience,...(audience==="private"?{published:false}:{})}).expect(200);
  }
  await get(sourcePath,a).expect(404);
  await audience(guide.collectionId,"public");
  const {body:source}=await get(sourcePath,a).expect(200);
  const {body:trip}=await post("trips",a).send({title:"Trip from another Guide",source:{kind:"guide",guideId:guide.collectionId,
    expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision}}).expect(200);
  const path="trips/"+trip.tripId;
  const publicPlan="public/trips/"+trip.targetId+"/plan";
  const {rows:stored}=await sql.query(`SELECT link.source_link_id,t.collection_id FROM trip_related_lists link
    JOIN content_targets t ON t.id=link.list_target_id WHERE link.trip_id=$1`,[trip.tripId]);
  expect(stored).toEqual([{source_link_id:inheritedEdge,collection_id:publicId}]);
  const {body:draft}=await get(path+"/plan",a).expect(200);
  expect(draft.relatedListBindings).toMatchObject([{collection:{id:publicId,title:"Public island recommendations",ownerPath:false}}]);
  expect(JSON.stringify(draft)).not.toContain(privateId);
  expect(JSON.stringify(draft)).not.toMatch(/Private source list title|private-source-slug/);
  await patch(path+"/related-lists",a).send({...versions(draft),action:"add",collectionId:privateId}).expect(404);
  await patch(path+"/related-lists",a).send({...versions(draft),action:"add",collectionId:manual}).expect(200);
  const {body:scope}=await get("trips/targets/"+trip.targetId,a).expect(200);
  await patch("targets/"+trip.targetId+"/access",a).send({expectedRevision:scope.accessRevision,audience:"public"}).expect(200);
  const publicSlugs=async()=>(await get(publicPlan).expect(200)).body.relatedLists.map((item:{slug:string})=>item.slug);
  expect(await publicSlugs()).toEqual(["public-island-books","authored-trip-books"]);

  await audience(guide.collectionId,"private");
  await get(sourcePath,a).expect(404);
  expect(await publicSlugs()).toEqual(["authored-trip-books"]);
  const {body:revoked}=await get(path+"/plan",a).expect(200);
  expect(revoked.sourceCredit).toBeNull();
  expect(revoked.relatedListBindings[0]).toEqual({linkId:draft.relatedListBindings[0].linkId,collection:null});
  expect(JSON.stringify(revoked.relatedListBindings)).not.toContain(publicId);
  expect(JSON.stringify(revoked)).not.toContain("Foreign published source Guide");
  await audience(guide.collectionId,"public");
  expect(await publicSlugs()).toEqual(["public-island-books","authored-trip-books"]);
  await audience(publicId,"private");
  expect(await publicSlugs()).toEqual(["authored-trip-books"]);
  expect((await get(path+"/plan",a).expect(200)).body.relatedListBindings[0].collection).toBeNull();
  await audience(publicId,"public");
  expect(await publicSlugs()).toEqual(["public-island-books","authored-trip-books"]);

  await sql.query("DELETE FROM collection_list_links WHERE id=$1",[inheritedEdge]);
  const replacement=await link(sql,host.accountId,guide.collectionId,publicId);
  expect(replacement).not.toBe(inheritedEdge);
  expect(await publicSlugs()).toEqual(["authored-trip-books"]);
  const {body:afterReplacement}=await get(path+"/plan",a).expect(200);
  expect(afterReplacement.relatedListBindings[0]).toEqual({linkId:draft.relatedListBindings[0].linkId,collection:null});
  await patch(path+"/related-lists",a).send({...versions(afterReplacement),action:"remove",linkId:draft.relatedListBindings[0].linkId}).expect(200);
  const {body:detached}=await get(path+"/plan",a).expect(200);
  expect(detached.relatedListBindings).toMatchObject([{collection:{id:manual,ownerPath:true}}]);
  expect((await sql.query("SELECT id FROM collection_list_links WHERE id=$1",[replacement])).rows).toEqual([{id:replacement}]);
});
