import request from "supertest";
import {expect,it} from "vitest";
import {emptyGuideDetails,GuideService} from "../../application/guides";
import type {Actor} from "../../application/actor";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const stop={kind:"place",localId:"only-stop",timeLabel:null,place:{localId:"only-stop",placeId:"fixture-stop",name:"Mapped stop",
  formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,
  customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}};
const sections=[{title:"Day 1",description:null,blocks:{...guideEmptySectionBlocks,items:[stop]}},
  {title:"Day 2",description:null,blocks:guideEmptySectionBlocks}];

it("guards every legacy final-stop mutation, rolls back revisions and allows draft coordinate clearing",async()=>{
  const {app,host,a,post,patch,get,sql}=await fixture();
  const {body:guide}=await post("guides",host).send({title:"Legacy route",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections}).expect(200);
  const collection="collections/"+guide.collectionId;
  const path=collection+"/guide",[day]=guide.affectedSectionIds;
  const legacy=(method:"delete"|"put",suffix:string)=>request(app)[method]("/api/explorers/v1/"+path+suffix)
    .set("Origin",attendanceAuthConfig.baseURL).set("Cookie",host.cookie);
  const read=async()=>(await get(path+"/plan",host).expect(200)).body.plan;
  const asPublic={expectedRevision:guide.collectionRevision,visibility:"public",publicationState:"published"};
  await patch(collection,host).send(asPublic).expect(200);
  const before=await read(),revision=before.legacyRevision;
  const cleared={...sections[0],blocks:{...sections[0].blocks,items:[{...stop,place:{...stop.place,geometry:null}}]}};
  const clearCoordinates=(expected:number)=>patch(path+"/sections/"+day,host).send({revision:expected,...cleared});
  const mutations=[
    ()=>clearCoordinates(revision),
    ()=>legacy("delete","/sections/"+day).send({revision}),
    ()=>post(path+"/days/"+day+"/clear",host).send({revision}),
    ()=>legacy("delete","/days/"+day).send({revision}),
    ()=>legacy("delete","/days/"+day+"/items/"+stop.localId).send({revision}),
  ];
  for(const mutate of mutations){
    const failure=await mutate();
    expect(failure.status,JSON.stringify(failure.body)).toBe(422);
    expect(failure.body.error.code).toBe("MAPPED_STOP_REQUIRED");
    const saved=await read();
    expect(saved).toMatchObject({legacyRevision:revision,collectionRevision:before.collectionRevision,sections:before.sections});
  }
  await clearCoordinates(revision-1).expect(409);
  await post(path+"/days/"+day+"/clear",a).send({revision}).expect(404);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"private",published:false}).expect(200);
  const draft=await read();
  await clearCoordinates(draft.legacyRevision).expect(200);
  expect((await read()).sections[0].blocks.items[0].place.geometry).toBeNull();
});

it("protects a published link during profile ineligibility and denies viewing another owner's publication rule",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const {body:guide}=await post("guides",host).send({title:"Link route",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections}).expect(200);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"link"}).expect(200);
  await sql.query("INSERT INTO profile_editions(account_id,revision,status,source_ref) VALUES($1,1,'draft',gen_random_uuid())",[host.accountId]);
  try{
    const gate="SELECT public.phase1_policy('collection',$1,$2,$3,NULL) AS p";
    expect((await db.runtime.query(gate,[guide.collectionId,host.userId,host.sessionId])).rows[0].p).toBeNull();
    const readRule="SELECT public.phase1_guide_mapped_stop_required($1,$2,$3) AS required";
    expect((await db.runtime.query(readRule,[guide.collectionId,a.userId,a.sessionId])).rows[0].required).toBeNull();
    expect((await db.runtime.query(readRule,[guide.collectionId,host.userId,a.sessionId])).rows[0].required).toBeNull();
    const path="collections/"+guide.collectionId+"/guide";
    const {body:{guide:before}}=await get(path,host).expect(200);
    const failure=await post(path+"/days/"+guide.affectedSectionIds[0]+"/clear",host).send({revision:before.revision}).expect(422);
    expect(failure.body.error.code).toBe("MAPPED_STOP_REQUIRED");
    expect((await get(path,host).expect(200)).body.guide).toEqual(before);
  }finally{
    await sql.query("DELETE FROM profile_editions WHERE account_id=$1",[host.accountId]);
  }
});

it("accepts authorized OAuth Guide edits while enforcing the final-stop rule at transaction commit",async()=>{
  const {host,post,patch,sql,db}=await fixture();
  const actor:Actor={userId:host.userId,accountId:host.accountId,role:"owner",
    credential:{kind:"oauth",grantId:globalThis.crypto.randomUUID(),scopes:["collections:read","collections:write"]}};
  const service=new GuideService(db.runtime);
  const {rows:[triggerPrivilege]}=await db.runtime.query("SELECT has_function_privilege(current_user,'public.phase1_enforce_legacy_guide_mapped_stop()','EXECUTE') AS allowed");
  expect(triggerPrivilege.allowed).toBe(false);
  const context=()=>({requestId:globalThis.crypto.randomUUID(),idempotencyKey:globalThis.crypto.randomUUID()});
  const {body:guide}=await post("guides",host).send({title:"OAuth Guide",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections}).expect(200);
  const [first,second]=guide.affectedSectionIds;
  const access=async()=>(await sql.query("SELECT p.target_id,p.revision::int FROM resource_access p JOIN content_targets t ON t.id=p.target_id WHERE t.collection_id=$1",[guide.collectionId])).rows[0];
  let target=await access();
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"link"}).expect(200);
  const {rows:[withoutSession]}=await db.runtime.query("SELECT public.phase1_guide_mapped_stop_required($1,$2,NULL) AS required",[guide.collectionId,host.userId]);
  expect(withoutSession.required).toBeNull();
  const read=()=>service.getAggregate(actor,guide.collectionId);
  const before=await read();
  const moved=await service.moveDayItem(actor,guide.collectionId,first,stop.localId,{revision:before.revision,toSectionId:second,toIndex:0},context());
  expect(moved.sections[0].blocks.items).toEqual([]);
  expect(moved.sections[1].blocks.items[0].localId).toBe(stop.localId);
  await expect(service.removeDayItem(actor,guide.collectionId,second,stop.localId,{revision:moved.revision},context()))
    .rejects.toMatchObject({status:422,code:"MAPPED_STOP_REQUIRED"});
  expect(await read()).toEqual(moved);
  target=await access();
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"private",published:false}).expect(200);
  const draft=await read();
  const cleared=await service.clearDay(actor,guide.collectionId,second,{revision:draft.revision},context());
  expect(cleared.sections[1].blocks.items).toEqual([]);
});

it("prevents turning a released legacy Theme without stops into an itinerary when access rollout is off",async()=>{
  const {app,host,post,patch,get,sql}=await fixture();
  await sql.query("UPDATE phase1_policy_state SET mode='off'");
  try{
    const details={...emptyGuideDetails,guideType:"collection"};
    const {body:guide}=await post("guides",host).send({title:"Released old Theme",description:null,details,
      sections:[{title:"Ideas",description:null,blocks:guideEmptySectionBlocks}]}).expect(200);
    const collection="collections/"+guide.collectionId,path=collection+"/guide";
    await patch(collection,host).send({expectedRevision:guide.collectionRevision,visibility:"public",publicationState:"published"}).expect(200);
    const {body:{guide:before}}=await get(path,host).expect(200);
    const failure=await request(app).put("/api/explorers/v1/"+path).set("Origin",attendanceAuthConfig.baseURL).set("Cookie",host.cookie)
      .send({revision:before.revision,details:{...details,guideType:"itinerary",numberOfDays:1}}).expect(422);
    expect(failure.body.error.code).toBe("MAPPED_STOP_REQUIRED");
    expect((await get(path,host).expect(200)).body.guide).toEqual(before);
  }finally{
    await sql.query("UPDATE phase1_policy_state SET mode='enforce'");
  }
});
