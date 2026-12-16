import {claim} from "../../application/phase1/claims";
import {recommendExperience} from "../../application/phase1/recommendExperience";
import {randomBytes,randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {ensureInitialAccount} from "../../auth/initialAccount";
import {createExplorersAuth,resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {searchCatalog} from "../../application/phase1/catalog";

let db:Awaited<ReturnType<typeof phaseDatabase>>;
let auth:ReturnType<typeof createExplorersAuth>;
beforeAll(async()=>{
  db=await phaseDatabase();
  await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
  await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
  await db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
  auth=createExplorersAuth(db.runtime,resolveExplorersAuthConfig({
    EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
    GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture",
  }));
},60000);
afterAll(async()=>{await db?.close()});

async function login(){
  const userId=randomUUID();
  await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Host',$2)",[userId,userId+"@example.invalid"]);
  await db.owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$2,now())",[randomUUID(),userId]);

  const session=await (await auth.$context).internalAdapter.createSession(userId,false);
  return {userId,sessionId:session.id,sessionVersion:1};
}
async function host(){
  const actor=await login();
  return {actor,...await ensureInitialAccount(db.runtime,actor.userId)};
}
async function service(){
  expect((await db.owner.query("SELECT to_regclass('public.experience_offerings') AS name")).rows[0].name).toBe("experience_offerings");
  return import("../../application/phase1/offerings");
}
const draft={title:"Pass trek",family:"outdoor"} as const;
async function catalog(form:"shared"|"original"){
  const id=randomUUID();
  await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'experience',$2,'manual')",[id,id]);

  const {rows:[row]}=await db.owner.query(`INSERT INTO experience_entity_details(entity_id,family,form,reusable,approved_at,source_ref)
    VALUES($1,'outdoor',$2,$3,now(),'review') RETURNING target_id,revision`,[id,form,form==="shared"]);
  return {targetId:row.target_id as string,expectedRevision:Number(row.revision)};
}

it("rejects_original_as_template",async()=>{
  const {saveOffering}=await service();
  const {actor}=await host(),base=await catalog("original");
  const results=async(intent:"host"|"recommend")=>(await searchCatalog(db.runtime,actor,{intent,q:""})).items.map(x=>x.targetId);
  expect(await results("host")).not.toContain(base.targetId);
  expect(await results("recommend")).toContain(base.targetId);
  await expect(saveOffering(actor,{...draft,base},randomUUID(),db.runtime)).rejects.toMatchObject({code:"NOT_FOUND"});
});

it("creates five independent private offerings from one shared trek",async()=>{
  const {saveOffering}=await service();
  const base=await catalog("shared");
  const offers=await Promise.all(Array.from({length:5},async()=>{
    const {actor}=await host();
    return saveOffering(actor,{...draft,base},randomUUID(),db.runtime);
  }));
  expect(new Set(offers.map(o=>o.targetId)).size).toBe(5);
  const policies=await db.owner.query(`SELECT FROM content_targets t JOIN resource_access p ON p.target_id=t.id
    WHERE t.id=ANY($1::uuid[]) AND t.kind='offering' AND p.audience='private'`,[offers.map(o=>o.targetId)]);
  expect(policies.rowCount).toBe(5);
  await db.owner.query("UPDATE experience_entity_details SET summary='Catalog refresh' WHERE target_id=$1",[base.targetId]);
  const {actor}=await host();
  await expect(saveOffering(actor,{...draft,base},randomUUID(),db.runtime)).rejects.toMatchObject({code:"CONFLICT"});
});

it("claim_preserves_student_and_other_host",async()=>{
  const {saveOffering,readOffering,listOfferings}=await service();
  const student=await host(),other=await host(),visitor=await login();
  const original=await catalog("original"),pending=await catalog("original");
  const accountId=randomUUID(),publicationId=randomUUID(),subjectDigest=randomBytes(32).toString("hex");
  await db.owner.query(`INSERT INTO creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile)
    VALUES($1,'school','School','Personal','complete',true)`,[accountId]);
  await db.owner.query("INSERT INTO account_presentation(account_id) VALUES($1)",[accountId]);
  await db.owner.query("INSERT INTO profile_editions(account_id,publication_id,revision,status,source_ref) VALUES($1,$2,1,'published',gen_random_uuid())",[accountId,publicationId]);
  await db.owner.query("INSERT INTO claim_authorities(account_id,publication_id,issuer,subject_digest) VALUES($1,$2,'fixture',$3)",[accountId,publicationId,Buffer.from(subjectDigest,"hex")]);
  for(const [target,status] of [[original.targetId,"assigned"],[pending.targetId,"proposed"]]){
    await db.owner.query(`INSERT INTO experience_assignments(entity_id,provider_id,status,source_ref)
      SELECT entity_id,$2,$3,'review' FROM experience_entity_details WHERE target_id=$1`,[target,accountId,status]);
  }
  const offer=await saveOffering(other.actor,draft,randomUUID(),db.runtime);
  const rec=await recommendExperience(student.actor,{subject:original,list:{title:"Courses"},requestId:randomUUID()},db.runtime);
  expect((await db.owner.query("SELECT count(*)::int AS n FROM experience_offerings WHERE account_id=$1",[student.accountId])).rows[0].n).toBe(0);
  const managed={...draft,managedTargetId:original.targetId};
  await expect(saveOffering(student.actor,managed,randomUUID(),db.runtime)).rejects.toMatchObject({code:"NOT_FOUND"});
  const issuer="fixture";
  const opened=await claim(db.runtime,{issuer,resolve:async()=>null},visitor,randomUUID(),
    {op:"open",body:{publicationId,revision:1,handle:"school"}});
  if(!("id" in opened)) throw Error("Expected pending claim");
  const proof={issuer,subjectDigest,accountId,publicationId,revision:1,claimId:opened.id,userId:visitor.userId,
    purpose:"profile-claim" as const,proofId:randomUUID(),issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+240000).toISOString()};
  await expect(claim(db.runtime,{issuer,resolve:async()=>proof},visitor,randomUUID(),
    {op:"complete",id:opened.id,proofRef:randomBytes(32).toString("base64url")})).resolves.toMatchObject({state:"approved"});
  const session=await (await auth.$context).internalAdapter.createSession(visitor.userId,false);
  const actor={...visitor,sessionId:session.id,sessionVersion:2};
  expect((await listOfferings(db.runtime,actor)).managed.map(x=>x.targetId)).toEqual([original.targetId]);
  const key=randomUUID();
  const own=await saveOffering(actor,managed,key,db.runtime);
  expect((await listOfferings(db.runtime,actor)).managed).toEqual([]);
  await expect(readOffering(db.runtime,actor,offer.offeringId)).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(readOffering(db.runtime,other.actor,offer.offeringId)).resolves.toMatchObject(offer);
  await expect(readOffering(db.runtime,student.actor,own.offeringId)).rejects.toMatchObject({code:"NOT_FOUND"});
  expect((await db.owner.query("SELECT FROM live_endorsements WHERE recommendation_id=$1 AND target_id=$2",[rec.recommendationId,original.targetId])).rowCount).toBe(1);
  await db.owner.query("UPDATE experience_assignments SET status='disputed' WHERE provider_id=$1",[accountId]);
  await expect(readOffering(db.runtime,actor,own.offeringId)).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(saveOffering(actor,managed,key,db.runtime)).rejects.toMatchObject({code:"NOT_FOUND"});
});

async function asset(accountId:string){
  const id=randomUUID();
  await db.owner.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
    VALUES($1,$2,'recommendation','ready','image/png',512,decode(repeat('ab',32),'hex'),now())`,[id,accountId]);
  await db.owner.query(`INSERT INTO media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
    VALUES($1,'original','local',$2,'image/png',512,decode(repeat('ab',32),'hex'))`,[id,"local/"+accountId+"/"+id]);
  return id;
}

it("reorder_preserves_stop_photo",async()=>{
  const {saveOffering,readOffering}=await service();
  const {actor,accountId}=await host();
  const mediaId=await asset(accountId),coverId=await asset(accountId),locationId=randomUUID();
  const steps=[{id:randomUUID(),title:"Start",locationId,mediaId},{id:randomUUID(),title:"Finish"}];
  const base=await catalog("shared");
  const input={...draft,base,summary:"Host override",steps,coverId,locations:[{id:locationId,kind:"stop",name:"Ridge"}]};
  const key=randomUUID();
  const offer=await saveOffering(actor,input,key,db.runtime);
  expect(await saveOffering(actor,input,key,db.runtime)).toEqual(offer);
  await db.owner.query("UPDATE experience_entity_details SET summary='New catalog description' WHERE target_id=$1",[base.targetId]);
  const edit={...input,steps:steps.slice().reverse(),expectedRevision:offer.revision};
  const saved=await saveOffering(actor,edit,randomUUID(),db.runtime,offer.offeringId);
  expect(saved).toEqual({...offer,revision:offer.revision+1});
  await expect(saveOffering(actor,edit,randomUUID(),db.runtime,offer.offeringId)).rejects.toMatchObject({code:"CONFLICT"});
  const read=async()=>(await readOffering(db.runtime,actor,offer.offeringId)).draft;
  expect(await read()).toMatchObject({...edit,expectedRevision:saved.revision});
  await db.owner.query("UPDATE experience_media SET revoked_at=now() WHERE parent_id=$1",[offer.targetId]);
  await expect(saveOffering(actor,{...edit,expectedRevision:saved.revision},randomUUID(),db.runtime,offer.offeringId))
    .rejects.toMatchObject({code:"INVALID_INPUT"});
  const sanitized=await read();
  expect(sanitized.expectedRevision).toBe(saved.revision);
  expect(sanitized.coverId).toBeUndefined();
  expect(sanitized.steps?.[1].mediaId).toBeUndefined();
});

it("uses reviewed artwork for all eight families and validates duration",async()=>{
  const {saveOffering,readOffering}=await service();
  const {actor}=await host();
  for(const family of ["outdoor","tours","food","classes","wellness","visits","events","nature"]){
    const offer=await saveOffering(actor,{...draft,family},randomUUID(),db.runtime);
    expect((await readOffering(db.runtime,actor,offer.offeringId)).artwork).toBe("experience/"+family);
  }
  for(const invalid of [{extraMinutes:10},{durationQty:1,durationUnit:"hour",extraMinutes:60},{durationQty:0,durationUnit:"day"}]){
    await expect(saveOffering(actor,{...draft,...invalid},randomUUID(),db.runtime)).rejects.toMatchObject({code:"INVALID_INPUT"});
  }
});


it("drops an archived list from packing without losing text or blocking edits",async()=>{
  const {saveOffering,readOffering}=await service();
  const {actor,accountId}=await host();
  const {rows:[list]}=await db.owner.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,'products','Gear','gear',0) RETURNING id",[accountId]);
  const {rows:[target]}=await db.owner.query("SELECT id FROM content_targets WHERE collection_id=$1",[list.id]);
  const input={...draft,packing:[{label:"Boots",targetId:target.id}]};
  const offer=await saveOffering(actor,input,randomUUID(),db.runtime);
  const read=async()=> (await readOffering(db.runtime,actor,offer.offeringId)).draft;
  expect((await read()).packing).toEqual(input.packing);
  await db.owner.query("UPDATE collections SET archived_at=now() WHERE id=$1",[list.id]);
  const resumed=await read();
  expect(resumed.packing).toEqual([{label:"Boots"}]);
  await expect(saveOffering(actor,resumed,randomUUID(),db.runtime,offer.offeringId)).resolves.toMatchObject({revision:2});
});
it("rejects attachment when the original object is missing",async()=>{
  const {saveOffering}=await service();
  const {actor,accountId}=await host();
  const coverId=await asset(accountId);
  await db.owner.query("DELETE FROM media_objects WHERE media_id=$1",[coverId]);
  await expect(saveOffering(actor,{...draft,coverId},randomUUID(),db.runtime)).rejects.toMatchObject({code:"INVALID_INPUT"});
});

it("isolates drafts, limits credits and removes private plans on terminal deletion",async()=>{
  const {saveOffering,readOffering}=await service();
  const {actor,accountId}=await host(), other=await host();
  const pool=db.owner;
  const input={...draft,steps:[{id:randomUUID(),title:"First stop"}],packing:[{label:"Water"}]};
  const offer=await saveOffering(actor,input,randomUUID(),db.runtime);
  await expect(readOffering(db.runtime,other.actor,offer.offeringId)).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(saveOffering(other.actor,{...input,expectedRevision:1},randomUUID(),db.runtime,offer.offeringId))
    .rejects.toMatchObject({code:"NOT_FOUND"});
  await pool.query("INSERT INTO public_credits(subject_id,profile_id,role) VALUES($1,$2,'host')",[offer.targetId,other.accountId]);
  const credits=async()=> (await db.runtime.query("SELECT FROM public_credits WHERE subject_id=$1",[offer.targetId])).rowCount;
  expect(await credits()).toBe(0);
  await pool.query("UPDATE public_credits SET accepted_at=now() WHERE subject_id=$1",[offer.targetId]);
  expect(await credits()).toBe(1);
  await pool.query("UPDATE public_credits SET revoked_at=now() WHERE subject_id=$1",[offer.targetId]);
  expect(await credits()).toBe(0);
  const revision = (await pool.query<{revision: string}>("SELECT revision::text FROM creator_accounts WHERE id=$1", [accountId])).rows[0].revision;
  const receipt = (await pool.query(
    `INSERT INTO application_command_receipts(account_id,operation,idempotency_key_hash,request_hash,response)
     VALUES($1,'account.delete',$2,$3,'{}'::jsonb) RETURNING id`,
    [accountId, randomBytes(32), randomBytes(32)])).rows[0].id as string;
  const feedback = (await pool.query(
    "INSERT INTO deletion_feedback(account_id,reason) VALUES($1,'integration purge') RETURNING id", [accountId])).rows[0].id as string;
  const operation = (await pool.query(
    `INSERT INTO account_lifecycle_operations(account_id,kind,state,expected_revision,receipt_id,feedback_id)
     VALUES($1,'delete','running',$2,$3,$4) RETURNING id`,
    [accountId, revision, receipt, feedback])).rows[0].id as string;
  await pool.query("UPDATE creator_accounts SET status='pending_deletion',deletion_requested_at=now()-interval '31 days' WHERE id=$1", [accountId]);
  await pool.query("SELECT purge_explorers_account_content($1,$2)", [accountId, operation]);
  expect((await pool.query("SELECT FROM content_targets WHERE id=$1",[offer.targetId])).rowCount).toBe(0);
  expect((await pool.query("SELECT FROM experience_steps WHERE parent_id=$1",[offer.targetId])).rowCount).toBe(0);
  expect((await pool.query("SELECT FROM packing_items WHERE parent_id=$1",[offer.targetId])).rowCount).toBe(0);
});

it("keeps the exact product membership and checks linked Places",async()=>{
  const {saveOffering,readOffering}=await service();
  const {actor,accountId}=await host();
  const {owner}=db;
  async function linked(category:string,kind:string) {
    const list=(await owner.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,$2,$2,$2,0) RETURNING id",[accountId,category])).rows[0].id;
    const entity=(await owner.query("INSERT INTO entities(kind,title,origin) VALUES($1,'Sample','manual') RETURNING id",[kind])).rows[0].id;
    const rec=(await owner.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES ($1,$2,$3) RETURNING id",[accountId,category,entity])).rows[0].id;
    await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,$4,0)",[list,rec,accountId,category]);
    const target=(await owner.query("SELECT id FROM content_targets WHERE recommendation_id=$1",[rec])).rows[0].id;
    return {list,entity,rec,target};
  }
  const product=await linked("products","product"),place=await linked("places","place");
  const row={label:"Boots",targetId:product.target,collectionId:product.list};
  const location={id:randomUUID(),name:"Shop",kind:"venue",placeId:place.entity};
  const input={...draft,packing:[row],locations:[location]};
  await expect(saveOffering(actor,{...input,packing:[{...row,collectionId:place.list}]},randomUUID(),db.runtime))
    .rejects.toMatchObject({code:"INVALID_INPUT"});
  const offer=await saveOffering(actor,input,randomUUID(),db.runtime);
  const read=async()=> (await readOffering(db.runtime,actor,offer.offeringId)).draft;
  expect(await read()).toMatchObject(input);
  await owner.query("DELETE FROM collection_items WHERE account_id=$1",[accountId]);
  const resumed=await read();
  expect(resumed.packing).toEqual([{label:"Boots"}]);
  expect(resumed.locations?.[0].placeId).toBeUndefined();
});
