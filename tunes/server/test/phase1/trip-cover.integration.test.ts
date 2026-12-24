import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {MediaRepository} from "../../repositories/mediaRepository";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("attaches an owned cover to a Trip independently and revokes its public media access",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const media=new MediaRepository(db.runtime);
  async function asset(accountId:string,purpose="collection"){
    const id=randomUUID();
    await sql.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,$3,'ready','image/png',100,decode(repeat('11',32),'hex'),now())`,[id,accountId,purpose]);
    return id;
  }
  const guideCover=await asset(host.accountId);
  const override=await asset(host.accountId);
  const foreign=await asset(a.accountId);
  const wrongPurpose=await asset(host.accountId,"guide");
  const {body:guide}=await post("guides",host).send({title:"Original Guide cover",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},coverMediaId:guideCover,
    sections:[{title:"Day 1",description:null,blocks:guideEmptySectionBlocks}]}).expect(200);
  const {body:{plan:source}}=await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200);
  const {body:trip}=await post("trips",host).send({title:"Independent cover",
    source:{kind:"guide",guideId:guide.collectionId,expectedRevision:source.collectionRevision,expectedLegacyRevision:source.legacyRevision}}).expect(200);
  const cover="trips/"+trip.tripId+"/cover";
  const owned="trips/targets/"+trip.targetId;
  const publicPath="public/trips/"+trip.targetId;
  const initial=(await get(owned,host).expect(200)).body;
  expect(initial).toMatchObject({coverMediaId:guideCover,restoresSourceCoverOnRemove:false});
  expect(await media.isPublicAttachment(guideCover)).toBe(false);
  const input={expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,mediaId:override};
  await patch(cover,a).send(input).expect(404);
  await patch(cover,host).send({...input,expectedTripRevision:input.expectedTripRevision+1}).expect(409);
  await patch(cover,host).send({...input,mediaId:foreign}).expect(422);
  await patch(cover,host).send({...input,mediaId:wrongPurpose}).expect(422);
  const key=randomUUID();
  const write=()=>patch(cover,host).set("Idempotency-Key",key).send(input);
  const {body:saved}=await write().expect(200);
  expect(saved).toMatchObject({coverMediaId:override,restoresSourceCoverOnRemove:true,revision:initial.revision+1});
  expect((await write().expect(200)).body).toEqual(saved);
  expect(await media.isPublicAttachment(override)).toBe(false);
  expect(await media.markDelete(override,host.accountId)).toBeUndefined();
  expect((await sql.query("SELECT status FROM media_assets WHERE id=$1",[override])).rows[0].status).toBe("ready");
  await get(publicPath).expect(404);

  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access="targets/"+trip.targetId+"/access";
  await patch(access,host).send({expectedRevision:saved.accessRevision,audience:"public"}).expect(200);
  expect((await get(publicPath).expect(200)).body.coverMediaId).toBe(override);
  expect(await media.isPublicAttachment(override)).toBe(true);
  const published=(await get(owned,host).expect(200)).body;
  await patch(access,host).send({expectedRevision:published.accessRevision,audience:"link"}).expect(200);
  await get(publicPath).expect(404);
  expect(await media.isPublicAttachment(override)).toBe(false);
  const {body:plan}=await get("trips/"+trip.tripId+"/plan",host).expect(200);
  const {body:removed}=await patch(cover,host).send({expectedTripRevision:plan.tripRevision,
    expectedCollectionRevision:plan.collectionRevision,mediaId:null}).expect(200);
  expect(removed).toMatchObject({coverMediaId:guideCover,restoresSourceCoverOnRemove:false});
  const {body:restoredPlan}=await get("trips/"+trip.tripId+"/plan",host).expect(200);
  await patch(cover,host).send({expectedTripRevision:restoredPlan.tripRevision,
    expectedCollectionRevision:restoredPlan.collectionRevision,mediaId:null}).expect(200);
  expect((await get(owned,host).expect(200)).body.coverMediaId).toBeNull();
  await media.markDelete(override,host.accountId);
  expect((await sql.query("SELECT status FROM media_assets WHERE id=$1",[override])).rows[0].status).toBe("pending_delete");
  expect((await get("collections/"+guide.collectionId+"/guide/plan",host).expect(200)).body.plan)
    .toMatchObject({coverMediaId:guideCover,collectionRevision:source.collectionRevision});
});
