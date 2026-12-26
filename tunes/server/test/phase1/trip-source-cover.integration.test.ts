import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {MediaRepository} from "../../repositories/mediaRepository";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("inherits a public Guide cover across accounts only while both scopes authorize it",async()=>{
  const {host,a,b,post,patch,get,sql,db}=await fixture();
  const media=new MediaRepository(db.runtime);
  const sourceCover=randomUUID(),replacement=randomUUID();
  await sql.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
    SELECT id,$2,'collection','ready','image/png',100,decode(repeat('11',32),'hex'),now() FROM unnest($1::uuid[]) AS ids(id)`,
    [[sourceCover,replacement],host.accountId]);
  const place={kind:"place",localId:"stop",timeLabel:null,place:{localId:"stop",placeId:"fixture",name:"Island stop",
    formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,
    customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}};
  const {body:guide}=await post("guides",host).send({title:"Guide with an eligible cover",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},coverMediaId:sourceCover,
    sections:[{title:"Day 1",description:null,blocks:{...guideEmptySectionBlocks,items:[place]}}]}).expect(200);
  await sql.query("UPDATE creator_accounts SET handle='tripcopyowner',onboarding_status='complete',public_profile=true WHERE id=$1",[a.accountId]);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=ANY($1::uuid[]) AND category='guides'",
    [[host.accountId,a.accountId]]);
  await sql.query(`UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1
    WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1)`,[a.accountId]);
  const guideId=guide.collectionId;
  const guideSource="trips/sources/"+guideId;
  await get(guideSource,a).expect(404);
  const {rows:[guideTarget]}=await sql.query("SELECT id FROM content_targets WHERE collection_id=$1",[guideId]);
  async function guideAudience(audience:"public"|"private"){
    const {rows:[{revision}]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[guideTarget.id]);
    return patch("targets/"+guideTarget.id+"/access",host)
      .send({expectedRevision:revision,audience,...(audience==="private"?{published:false}:{})}).expect(200);
  }
  await guideAudience("public");
  expect(await media.isPublicAttachment(sourceCover)).toBe(true);
  const {body:source}=await get(guideSource,a).expect(200);
  expect(source.dayCount).toBe(1);
  const {body:trip}=await post("trips",a).send({title:"Trip from another owner's Guide",source:{
    kind:"guide",guideId,expectedRevision:source.expectedRevision,expectedLegacyRevision:source.expectedLegacyRevision,
  }}).expect(200);
  const owned="trips/targets/"+trip.targetId, publicTrip="public/trips/"+trip.targetId;
  const {body:draft}=await get(owned,a).expect(200);
  expect(draft.coverMediaId).toBe(sourceCover);
  await get(owned,b).expect(404);
  await get(publicTrip).expect(404);
  const guideAttachment=async()=>(await sql.query("SELECT collection_id FROM collection_media WHERE media_id=$1 ORDER BY collection_id",[sourceCover])).rows;
  expect(await guideAttachment()).toEqual([{collection_id:guideId}]);

  const access="targets/"+trip.targetId+"/access";
  const {body:published}=await patch(access,a).send({expectedRevision:draft.accessRevision,audience:"public"}).expect(200);
  expect((await get(publicTrip).expect(200)).body.coverMediaId).toBe(sourceCover);
  const {body:linked}=await patch(access,a).send({expectedRevision:published.revision,audience:"link"}).expect(200);
  await get(publicTrip).expect(404);
  expect(await media.isPublicAttachment(sourceCover)).toBe(true);
  await patch(access,a).send({expectedRevision:linked.revision,audience:"public"}).expect(200);
  await guideAudience("private");
  expect((await get(publicTrip).expect(200)).body.coverMediaId).toBeNull();
  expect((await get(owned,a).expect(200)).body.coverMediaId).toBeNull();
  expect(await media.isPublicAttachment(sourceCover)).toBe(false);
  await get(guideSource,a).expect(404);

  await guideAudience("public");
  expect((await get(publicTrip).expect(200)).body.coverMediaId).toBe(sourceCover);
  await sql.query("UPDATE collection_media SET media_id=$1 WHERE collection_id=$2 AND slot='cover'",[replacement,guideId]);
  expect((await get(publicTrip).expect(200)).body.coverMediaId).toBeNull();
  expect((await get(owned,a).expect(200)).body.coverMediaId).toBeNull();
  expect(await media.isPublicAttachment(sourceCover)).toBe(false);
  expect(await media.isPublicAttachment(replacement)).toBe(true);
  expect(await guideAttachment()).toEqual([]);

  const {body:blank}=await post("trips",a).send({title:"Blank Trip",source:{kind:"blank"}}).expect(200);
  expect((await get("trips/targets/"+blank.targetId,a).expect(200)).body.coverMediaId).toBeNull();
});
