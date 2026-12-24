import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {MediaRepository} from "../../repositories/mediaRepository";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("shows only current public profile names and media for owners and accepted host credits on the exact Guide or Trip",async()=>{
  const {host,a,b,c,post,patch,get,sql,db}=await fixture();
  const media=new MediaRepository(db.runtime);
  const profile=async(accountId:string,handle:string,name:string,visible=true)=>{
    await sql.query(`UPDATE creator_accounts SET handle=$2,display_name=$3,onboarding_status='complete',public_profile=$4
      WHERE id=$1`,[accountId,handle,name,visible]);
    await sql.query(`UPDATE resource_access SET audience=CASE WHEN $2 THEN 'public' ELSE 'private' END,
      published_at=CASE WHEN $2 THEN now() ELSE NULL END,revision=revision+1
      WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1)`,[accountId,visible]);
    const id=randomUUID();
    await sql.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,'profile','ready','image/png',100,decode(repeat('11',32),'hex'),now())`,[id,accountId]);
    await sql.query("INSERT INTO profile_media(account_id,slot,media_id) VALUES($1,'profile',$2)",[accountId,id]);
    return {handle,displayName:name,avatarMediaId:id};
  };
  const owner=await profile(host.accountId,"maya","Maya Rivera");
  const cohost=await profile(a.accountId,"ada-host","Ada Pereira");
  const other=await profile(b.accountId,"yara-host","Yara Ghosh");
  const hidden=await profile(c.accountId,"hidden-host","Hidden Name",false);
  expect(await media.isPublicAttachment(cohost.avatarMediaId)).toBe(true);
  expect(await media.isPublicAttachment(hidden.avatarMediaId)).toBe(false);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);

  const items=[{kind:"place",localId:"mapped",timeLabel:null,place:{localId:"mapped",placeId:"fixture",name:"Mapped stop",
    formattedAddress:null,geometry:{location:{lat:1,lng:1}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,
    customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false}}];
  const {body:guide}=await post("guides",host).send({title:"Credited Guide",description:null,details:{...emptyGuideDetails,guideType:"itinerary"},
    sections:[{title:"Day 1",description:null,blocks:{...guideEmptySectionBlocks,items}}]}).expect(200);
  const {rows:[guideResource]}=await sql.query(`SELECT p.target_id,p.revision::int,c.slug FROM resource_access p
    JOIN content_targets t ON t.id=p.target_id JOIN collections c ON c.id=t.collection_id WHERE c.id=$1`,[guide.collectionId]);
  const {body:trip}=await post("trips",host).send({title:"Credited Trip",source:{kind:"blank"}}).expect(200);
  const {body:otherTrip}=await post("trips",host).send({title:"Unrelated Trip",source:{kind:"blank"}}).expect(200);

  await sql.query(`INSERT INTO public_credits(subject_id,profile_id,role,accepted_at) VALUES
    ($1,$4,'host',now()),($2,$4,'host',now()),
    ($1,$5,'host',NULL),($2,$5,'host',now()+interval '2 hours'),($1,$5,'editor',now()),($3,$5,'host',now()),
    ($1,$6,'host',now()),($2,$6,'host',now()),($1,$7,'host',now())`,
    [trip.targetId,guideResource.target_id,otherTrip.targetId,a.accountId,b.accountId,c.accountId,host.accountId]);

  const guidePath="profiles/maya/recommendations/guides/"+guideResource.slug;
  const tripPath="public/trips/"+trip.targetId;
  const ownPath="trips/targets/"+trip.targetId;
  const tripAccess="targets/"+trip.targetId+"/access";
  const guideAccess="targets/"+guideResource.target_id+"/access";
  await get(guidePath).expect(404);
  await get(tripPath).expect(404);
  await get(ownPath,b).expect(404);
  const {body:draft}=await get(ownPath,host).expect(200);
  expect(draft.hosts).toEqual([owner,cohost]);
  expect((await get("trips/targets/"+otherTrip.targetId,host).expect(200)).body.hosts).toEqual([owner,other]);

  const {body:publishedTrip}=await patch(tripAccess,host).send({expectedRevision:draft.accessRevision,audience:"public"}).expect(200);
  const {body:publishedGuide}=await patch(guideAccess,host).send({expectedRevision:guideResource.revision,audience:"public"}).expect(200);
  expect((await get(tripPath).expect(200)).body.hosts).toEqual([owner,cohost]);
  const publicGuide=await get(guidePath).expect(200);
  expect(publicGuide.body.guides[0].hosts).toEqual([owner,cohost]);
  expect(JSON.stringify(publicGuide.body.guides[0].hosts)).not.toMatch(/email|profileId|accepted_at|ownerId|subject_id/);

  await sql.query("UPDATE public_credits SET revoked_at=now() WHERE subject_id=$1 AND profile_id=$2",[guideResource.target_id,a.accountId]);
  const {body:withoutGuideCredit}=await get(guidePath).set("If-None-Match",publicGuide.headers.etag).expect(200);
  expect(withoutGuideCredit.guides[0].hosts).toEqual([owner]);
  expect((await get(guidePath+"?cursor=o12").expect(200)).body.guides[0].hosts).toEqual([owner]);
  expect((await get(tripPath).expect(200)).body.hosts).toEqual([owner,cohost]);
  await sql.query("UPDATE creator_accounts SET public_profile=false WHERE id=$1",[a.accountId]);
  expect((await get(tripPath).expect(200)).body.hosts).toEqual([owner]);
  expect(await media.isPublicAttachment(cohost.avatarMediaId)).toBe(false);

  await patch(tripAccess,host).send({expectedRevision:publishedTrip.revision,audience:"private",published:false}).expect(200);
  await patch(guideAccess,host).send({expectedRevision:publishedGuide.revision,audience:"private",published:false}).expect(200);
  await get(tripPath).expect(404);
  await get(guidePath).expect(404);
});
