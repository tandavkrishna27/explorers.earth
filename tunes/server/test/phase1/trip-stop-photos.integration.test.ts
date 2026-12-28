import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import request from "supertest";
import {emptyGuideDetails} from "../../application/guides";
import {MediaRepository} from "../../repositories/mediaRepository";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
const photo=(mediaId:string)=>({mediaId,fileName:"preview.jpg",width:null,height:null,aspectRatio:null});
const stop=(mediaId:string)=>({kind:"place",localId:"coast",timeLabel:null,place:{
  localId:"coast",placeId:"manual-coast",name:"Coast",formattedAddress:null,geometry:{location:{lat:0,lng:1}},
  types:[],tips:null,photos:[photo(mediaId)],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,
  budgetCurrency:null,source:"manual",verified:false,
}});
const versions=(plan:{tripRevision:number;collectionRevision:number})=>({
  expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,
});

it("publishes only owned attached Trip stop photos and keeps copies independent",async()=>{
  const {app,host,a,post,patch,get,sql,db}=await fixture();
  const media=new MediaRepository(db.runtime);
  async function asset(accountId:string){
    const id=randomUUID();
    await sql.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,'guide','ready','image/png',100,decode(repeat('11',32),'hex'),now())`,[id,accountId]);
    return id;
  }
  const sourcePhoto=await asset(host.accountId),tripPhoto=await asset(host.accountId),foreignPhoto=await asset(a.accountId);
  const {body:guide}=await post("guides",host).send({title:"Private source itinerary",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},
    sections:[{title:"Coast",description:null,blocks:{...guideEmptySectionBlocks,items:[stop(sourcePhoto)]}}]}).expect(200);
  const sourcePath="collections/"+guide.collectionId+"/guide/plan";
  const sourceInput=async()=>{
    const {body:{plan}}=await get(sourcePath,host).expect(200);
    return {kind:"guide",guideId:guide.collectionId,expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision};
  };
  const {body:trip}=await post("trips",host).send({title:"Owned photo Trip",source:await sourceInput()}).expect(200);
  const planPath="trips/"+trip.tripId+"/plan";
  const publicPlan="public/trips/"+trip.targetId+"/plan";
  let plan=(await get(planPath,host).expect(200)).body;
  const day=plan.sections[0].id;
  const putBlocks=()=>request(app).put("/api/explorers/v1/trips/"+trip.tripId+"/days/"+day+"/blocks")
    .set("Cookie",host.cookie).set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",randomUUID());
  const writePhoto=(mediaId:string)=>putBlocks().send({
    ...versions(plan),blocks:{...plan.sections[0].blocks,items:[stop(mediaId)]},
  });
  expect(plan.sections[0].blocks.items[0].place.photos).toEqual([photo(sourcePhoto)]);
  expect(await media.isPublicAttachment(sourcePhoto)).toBe(false);
  await writePhoto(foreignPhoto).expect(422);
  await writePhoto(tripPhoto).expect(200);
  expect(await media.isPublicAttachment(tripPhoto)).toBe(false);
  expect(await media.markDelete(tripPhoto,host.accountId)).toBeUndefined();

  const showGuides=async(accountId:string,isPublic:boolean)=>sql.query(
    "UPDATE account_category_settings SET is_public=$2 WHERE account_id=$1 AND category='guides'",[accountId,isPublic],
  );
  await showGuides(host.accountId,true);
  async function publishTrip(audience:"public"|"private"){
    const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
    await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience,
      ...(audience==="private"?{published:false}:{})}).expect(200);
  }
  await publishTrip("public");
  const published=(await get(publicPlan).expect(200)).body;
  expect(published.sections[0].items[0].place.photos).toEqual([{mediaId:tripPhoto}]);
  expect(published).not.toHaveProperty("sourceCredit");
  expect(await media.isPublicAttachment(tripPhoto)).toBe(true);
  expect(await media.isPublicAttachment(sourcePhoto)).toBe(false);
  await showGuides(host.accountId,false);
  await get(publicPlan).expect(200);
  expect(await media.isPublicAttachment(tripPhoto)).toBe(true);
  await showGuides(host.accountId,true);
  await publishTrip("private");
  await get(publicPlan).expect(404);
  expect(await media.isPublicAttachment(tripPhoto)).toBe(false);
  await publishTrip("public");
  plan=(await get(planPath,host).expect(200)).body;
  await putBlocks().send({
    ...versions(plan),blocks:{...plan.sections[0].blocks,items:[]},
  }).expect(200);
  expect(await media.isPublicAttachment(tripPhoto)).toBe(false);
  await media.markDelete(tripPhoto,host.accountId);
  expect((await sql.query("SELECT status FROM media_assets WHERE id=$1",[tripPhoto])).rows[0].status).toBe("pending_delete");

  const {body:access}=await get("targets/collection/"+guide.collectionId+"/access",host).expect(200);
  await patch("targets/"+access.targetId+"/access",host).send({expectedRevision:access.revision,audience:"public"}).expect(200);
  expect((await get(publicPlan).expect(200)).body).not.toHaveProperty("sourceCredit");
  expect((await get(planPath,host).expect(200)).body.sourceGuideId).toBe(guide.collectionId);
  const {body:foreign}=await post("trips",a).send({title:"Independent foreign copy",source:await sourceInput()}).expect(200);
  expect((await get("trips/"+foreign.tripId+"/plan",a).expect(200)).body.sections[0].blocks.items[0].place.photos).toEqual([]);
  expect((await get(sourcePath,host).expect(200)).body.plan.sections[0].blocks.items[0].place.photos).toEqual([photo(sourcePhoto)]);
});
