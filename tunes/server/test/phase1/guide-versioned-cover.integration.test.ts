import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {GUIDE_SECTION_BLOCK_V3,guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("attaches and replaces a v3 Guide cover through the owner plan writer under both revisions",async()=>{
  const {host,a,post,patch,get,sql}=await fixture();
  async function asset(accountId:string,purpose="collection",status="ready"){
    const id=randomUUID();
    await sql.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,$3,$4,'image/png',100,decode(repeat('11',32),'hex'),CASE WHEN $4='ready' THEN now() END)`,
      [id,accountId,purpose,status]);
    return id;
  }
  const first=await asset(host.accountId);
  const next=await asset(host.accountId);
  const foreign=await asset(a.accountId);
  const wrongPurpose=await asset(host.accountId,"guide");
  const uploading=await asset(host.accountId,"collection","uploading");
  const {body:created}=await post("guides",host).send({title:"Versioned Guide cover",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections:[{title:"Day 1",description:null,
      blocks:{...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3}}]}).expect(200);
  const path="collections/"+created.collectionId+"/guide/plan";
  const {body:{plan:initial}}=await get(path,host).expect(200);
  expect(initial.coverMediaId).toBeNull();
  const request=(mediaId:string|null,plan=initial,key=randomUUID(),actor=host)=>patch(path,actor).set("Idempotency-Key",key)
    .send({expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,changes:[{type:"setCover",mediaId}]});

  await request(first,initial,randomUUID(),a).expect(404);
  await request(first,{...initial,collectionRevision:initial.collectionRevision+1}).expect(409);
  await request(first,{...initial,legacyRevision:initial.legacyRevision+1}).expect(409);
  await patch(path,host).send({expectedRevision:initial.collectionRevision,expectedLegacyRevision:initial.legacyRevision,
    changes:[{type:"setCover",mediaId:first},{type:"title",title:"Unrelated rename",description:null}]}).expect(422);
  expect((await get(path,host).expect(200)).body.plan).toEqual(initial);

  const key=randomUUID();
  const {body:receipt}=await request(first,initial,key).expect(200);
  expect(receipt).toMatchObject({collectionId:created.collectionId,collectionRevision:initial.collectionRevision+1,affectedSectionIds:[]});
  expect((await request(first,initial,key).expect(200)).body).toEqual(receipt);
  await request(next,initial,key).expect(409);
  const {body:{plan:attached}}=await get(path,host).expect(200);
  expect(attached).toMatchObject({coverMediaId:first,collectionRevision:receipt.collectionRevision,sections:initial.sections});
  await request(foreign,attached).expect(422);
  await request(wrongPurpose,attached).expect(422);
  await request(uploading,attached).expect(422);
  expect((await get(path,host).expect(200)).body.plan).toEqual(attached);

  const {body:replacement}=await request(next,attached).expect(200);
  const {body:{plan:reloaded}}=await get(path,host).expect(200);
  expect(replacement.collectionRevision).toBe(attached.collectionRevision+1);
  expect(reloaded).toMatchObject({coverMediaId:next,collectionRevision:replacement.collectionRevision,sections:initial.sections});
  expect((await sql.query("SELECT status FROM media_assets WHERE id=$1",[first])).rows[0].status).toBe("ready");
  await request(null,reloaded,randomUUID(),a).expect(404);
  await request(null,attached).expect(409);
  const removeKey=randomUUID();
  const {body:removed}=await request(null,reloaded,removeKey).expect(200);
  expect((await request(null,reloaded,removeKey).expect(200)).body).toEqual(removed);
  expect((await get(path,host).expect(200)).body.plan).toMatchObject({coverMediaId:null,sections:initial.sections});
  expect((await sql.query("SELECT status FROM media_assets WHERE id=$1",[next])).rows[0].status).toBe("ready");
});
