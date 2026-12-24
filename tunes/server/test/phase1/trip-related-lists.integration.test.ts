import {randomUUID} from "node:crypto";
import {expect,it,vi} from "vitest";
import type {Pool} from "pg";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const versions=(plan:{tripRevision:number;collectionRevision:number})=>({
  expectedTripRevision:plan.tripRevision,expectedCollectionRevision:plan.collectionRevision,
});

async function list(sql:Pick<Pool,"query">,accountId:string,title:string,slug:string,visibility="private",sample=false){
  const id=randomUUID();
  await sql.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state,is_sample)
    VALUES($1,$2,'books',$3,$4,0,$5,CASE WHEN $5='public' THEN 'published' ELSE 'draft' END,$6)`,
    [id,accountId,title,slug,visibility,sample]);
  return id;
}

it("keeps whole-itinerary bindings independent and only returns freshly public related lists in Trip plan responses",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN ('guides','books')",[host.accountId]);
  const publicId=await list(sql,host.accountId,"Coastal reading","coastal-reading","public");
  const privateId=await list(sql,host.accountId,"Private cost planning list","private-costs");
  const foreignId=await list(sql,a.accountId,"Another account's list","foreign-list");
  const sampleId=await list(sql,host.accountId,"Sample list","related-list-sample","private",true);
  const {body:guide}=await post("guides",host).send({title:"Guide with separate route",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections:Array.from({length:16},(_,index)=>({
      title:`Day ${index+1}`,description:null,blocks:guideEmptySectionBlocks,
    }))}).expect(200);
  const sourcePath="collections/"+guide.collectionId+"/guide/plan";
  const {body:{plan:source}}=await get(sourcePath,host).expect(200);
  const copy=async (title:string)=>{
    const {body:eligible}=await get("trips/sources/"+guide.collectionId,host).expect(200);
    return (await post("trips",host).send({title,source:{kind:"guide",guideId:guide.collectionId,
      expectedRevision:eligible.expectedRevision,expectedLegacyRevision:eligible.expectedLegacyRevision}}).expect(200)).body;
  };
  const trip=await copy("Trip with related lists");
  const sibling=await copy("Independent Trip");
  const path="trips/"+trip.tripId;
  const publicPath="public/trips/"+trip.targetId+"/plan";
  const {body:initial}=await get(path+"/plan",host).expect(200);
  const {body:siblingBefore}=await get("trips/"+sibling.tripId+"/plan",host).expect(200);
  expect(initial.relatedListBindings).toEqual([]);
  expect(initial.nextOrder).not.toBeNull();
  const write=(payload:object,current=initial,key=randomUUID(),actor=host)=>
    patch(path+"/related-lists",actor).set("Idempotency-Key",key).send({...versions(current),...payload});
  const privateAdd={action:"add",collectionId:privateId};
  await write(privateAdd,initial,randomUUID(),a).expect(404);
  await write({...privateAdd,linkId:randomUUID()}).expect(422);
  await write({action:"remove",collectionId:privateId}).expect(422);
  await write({action:"add",collectionId:foreignId}).expect(404);
  await write({action:"add",collectionId:sampleId}).expect(404);
  await write({action:"add",collectionId:trip.itineraryId}).expect(404);
  await write(privateAdd,{...initial,collectionRevision:initial.collectionRevision+1}).expect(409);
  await expect(db.runtime.query("SELECT list_target_id FROM trip_related_lists")).rejects.toMatchObject({code:"42501"});

  const privateKey=randomUUID();
  const initialPage=new URLSearchParams({afterOrder:String(initial.nextOrder),tripRevision:String(initial.tripRevision),
    collectionRevision:String(initial.collectionRevision)});
  const runtimeQuery=db.runtime.query;
  let outcome:Awaited<ReturnType<typeof write>>|undefined;
  const pauseRead=vi.spyOn(db.runtime,"query").mockImplementation(((query:string,...args:unknown[])=>{
    const result=Reflect.apply(runtimeQuery,db.runtime,[query,...args]);
    if(typeof query!=="string"||!query.includes("phase1_read_trip(")||!Array.isArray(args[0])||args[0][1]!==trip.tripId)return result;
    // Commit the related-list write immediately after the plan statement returned its snapshot.
    return Promise.resolve(result).then(async snapshot=>{
      outcome=await write(privateAdd,initial,privateKey).expect(200);
      return snapshot;
    });
  }) as typeof runtimeQuery);
  try{
    const {body:pageBeforeAdd}=await get(path+"/plan?"+initialPage,host).expect(200);
    expect(pageBeforeAdd).toMatchObject({tripRevision:initial.tripRevision,collectionRevision:initial.collectionRevision,relatedListBindings:[]});
  }finally{pauseRead.mockRestore();}
  expect(outcome).toBeDefined();
  const privateReceipt=outcome!.body;
  expect(privateReceipt).toMatchObject({tripRevision:initial.tripRevision+1,collectionRevision:initial.collectionRevision+1});
  expect((await write(privateAdd,initial,privateKey).expect(200)).body).toEqual(privateReceipt);
  expect((await write(privateAdd,privateReceipt).expect(200)).body).toEqual(privateReceipt);
  const {body:publicReceipt}=await write({action:"add",collectionId:publicId},privateReceipt).expect(200);
  await write(privateAdd,initial,privateKey).expect(409);

  const {body:owned}=await get(path+"/plan",host).expect(200);
  expect(owned.relatedListBindings).toMatchObject([
    {collection:{id:privateId,title:"Private cost planning list",ownerPath:true,publicPath:null}},
    {collection:{id:publicId,title:"Coastal reading",ownerPath:true,publicPath:{handle:"maya",slug:"coastal-reading"}}},
  ]);
  expect(owned.sections).toEqual(initial.sections);
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  const access="targets/"+trip.targetId+"/access";
  await get(publicPath).expect(404);
  const {body:publication}=await patch(access,host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const {body:publicPlan}=await get(publicPath).expect(200);
  expect(publicPlan.relatedLists).toEqual([{title:"Coastal reading",handle:"maya",category:"books",slug:"coastal-reading"}]);
  expect(JSON.stringify(publicPlan)).not.toContain(privateId);
  expect(JSON.stringify(publicPlan)).not.toContain("Private cost planning list");
  expect(publicPlan).not.toHaveProperty("relatedListBindings");

  const {rows:[listAccess]}=await sql.query(`SELECT t.id,p.revision::int FROM content_targets t
    JOIN resource_access p ON p.target_id=t.id WHERE t.collection_id=$1`,[publicId]);
  await patch("targets/"+listAccess.id+"/access",host).send({expectedRevision:listAccess.revision,audience:"private",published:false}).expect(200);
  const continuation=new URLSearchParams({afterOrder:String(publicPlan.nextOrder),tripRevision:String(publicPlan.tripRevision),
    collectionRevision:String(publicPlan.collectionRevision)});
  expect((await get(publicPath+"?"+continuation).expect(200)).body.relatedLists).toEqual([]);
  expect((await get(publicPath).expect(200)).body.relatedLists).toEqual([]);
  expect((await get(path+"/plan",host).expect(200)).body.relatedListBindings[1]).toMatchObject({collection:{id:publicId,publicPath:null}});

  await sql.query("UPDATE collections SET archived_at=now() WHERE id=$1",[publicId]);
  expect((await get(path+"/plan",host).expect(200)).body.relatedListBindings[1]).toEqual({linkId:owned.relatedListBindings[1].linkId,collection:null});
  const {body:removed}=await write({action:"remove",linkId:owned.relatedListBindings[1].linkId},publicReceipt).expect(200);
  expect(removed.tripRevision).toBe(publicReceipt.tripRevision+1);
  const {body:after}=await get(path+"/plan",host).expect(200);
  expect(after.relatedListBindings).toEqual([owned.relatedListBindings[0]]);
  expect(after.sections).toEqual(initial.sections);
  expect((await get("trips/"+sibling.tripId+"/plan",host).expect(200)).body).toEqual(siblingBefore);
  expect((await get(sourcePath,host).expect(200)).body.plan).toMatchObject({details:source.details,sections:source.sections,collectionRevision:source.collectionRevision});
  await patch(access,host).send({expectedRevision:publication.revision,audience:"private",published:false}).expect(200);
  await get(publicPath).expect(404);
});

it("allows an invited Trip editor to see only public related lists and leaves mutations to the owner",async()=>{
  const {host,a,post,patch,get,sql,sharing}=await fixture();
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN ('guides','books')",[host.accountId]);
  const publicId=await list(sql,host.accountId,"Public itinerary books","public-itinerary-books","public");
  const privateId=await list(sql,host.accountId,"Private itinerary books","private-itinerary-books");
  const {body:trip}=await post("trips",host).send({title:"Trip with an editor",source:{kind:"blank"}}).expect(200);
  const path="trips/"+trip.tripId;
  const {body:first}=await patch(path+"/related-lists",host).send({...versions(trip),action:"add",collectionId:publicId}).expect(200);
  await patch(path+"/related-lists",host).send({...versions(first),action:"add",collectionId:privateId}).expect(200);
  const {body:owned}=await get(path+"/plan",host).expect(200);
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  const access="targets/"+trip.targetId;
  const {body:invited}=await patch(access+"/access",host).send({expectedRevision:summary.accessRevision,audience:"invited",published:true}).expect(200);
  const {body:{id}}=await post(access+"/invitations",host).send({expectedRevision:invited.revision,role:"editor",email:a.userId+"@example.invalid"}).expect(200);
  const {rows:[invitation]}=await sql.query("SELECT address_ciphertext,key_version,generation FROM invitations WHERE id=$1",[id]);
  const {token}=sharing.open(invitation.address_ciphertext,invitation.key_version,id,invitation.generation);
  await post("invitations/"+id+"/decision",a).send({action:"accept",token}).expect(200);
  const {body:editor}=await get(path+"/plan",a).expect(200);
  expect(editor).toMatchObject({canManage:false,relatedLists:[{title:"Public itinerary books",handle:"maya",category:"books",slug:"public-itinerary-books"}]});
  expect(editor).not.toHaveProperty("relatedListBindings");
  expect(JSON.stringify(editor)).not.toContain(privateId);
  expect(JSON.stringify(editor)).not.toContain("Private itinerary books");
  await patch(path+"/related-lists",a).send({...versions(editor),action:"add",collectionId:privateId}).expect(404);
  await patch(path+"/related-lists",a).send({...versions(editor),action:"remove",linkId:owned.relatedListBindings[0].linkId}).expect(404);
  expect((await get(path+"/plan",host).expect(200)).body.relatedListBindings).toEqual(owned.relatedListBindings);

  try{
    for(const mode of ["off","mirror"]){
      await sql.query("UPDATE phase1_policy_state SET mode=$1",[mode]);
      const {body:legacyOwner}=await get(path+"/plan",host).expect(200);
      expect(legacyOwner).toMatchObject({canManage:true,sections:owned.sections,tripRevision:owned.tripRevision,collectionRevision:owned.collectionRevision});
      expect(legacyOwner).not.toHaveProperty("relatedListBindings");
      expect(legacyOwner).not.toHaveProperty("relatedLists");
      expect(JSON.stringify(legacyOwner)).not.toContain(privateId);
      await get(path+"/plan",a).expect(404);
      await patch(path+"/related-lists",host).send({...versions(legacyOwner),action:"remove",linkId:owned.relatedListBindings[1].linkId}).expect(404);
    }
  }finally{await sql.query("UPDATE phase1_policy_state SET mode='enforce'");}
});
