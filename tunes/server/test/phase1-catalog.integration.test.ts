import { MediaService, MediaUnavailable } from "../application/media";
import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { phaseDatabase } from "./phase1/database";
import { ensureInitialAccount } from "../auth/initialAccount";
import { searchCatalog, resolveSubject, searchProviders, resolvePersonProfile } from "../application/phase1/catalog";
import { providerSuggestion, catalogQuery } from "../../shared/phase1/catalog";

const actor = { userId: randomUUID(), sessionId: randomUUID(), sessionVersion: 1 };

it("limits Host to reviewed shared activities and checks the live selection on save", async () => {
  const db = await phaseDatabase();
  try {
    const {owner, runtime} = db;
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    const search = (q:string, intent:"host"|"recommend"="host", cursor?:string) =>
      searchCatalog(runtime, actor, {intent,q,cursor});
    expect(await search("")).toEqual({items:[],nextCursor:null});
    async function create(title:string, form="shared", approved=true) {
      const {rows:[{id}]} = await owner.query(
        "INSERT INTO entities(kind,title,origin) VALUES('experience',$1,'manual') RETURNING id",[title]);
      const {rows:[{target_id}]} = await owner.query(`INSERT INTO experience_entity_details
        (entity_id,family,form,reusable,approved_at,source_ref,summary)
        VALUES ($1,'outdoor',$2,$2='shared',CASE WHEN $3 THEN now() END,'review/test','Reviewed')
        RETURNING target_id`,[id,form,approved]);
      return {id,targetId:target_id};
    }
    const trail = await create("Hampta Pass");
    await owner.query(`INSERT INTO experience_terms(entity_id,locale,role,normalized,label,source_ref)
      VALUES ($1,'en','alias','hamta','Hamta','review/test')`,[trail.id]);
    await create("Hampta private course","shared",false);
    const program = await create("Hampta provider program","original");
    const {rows:[provider]} = await owner.query(`INSERT INTO creator_accounts
      (handle,display_name,onboarding_status,public_profile,account_type) VALUES('studio','Studio','complete',true,'Business') RETURNING id`);
    await owner.query(`INSERT INTO experience_assignments(entity_id,provider_id,status,source_ref)
      VALUES ($1,$2,'assigned','review/test')`,[program.id,provider.id]);
    await owner.query(`UPDATE experience_entity_details SET artwork_key='hampta-pass',artwork_version=1,
      rights_ref='review/test' WHERE entity_id=$1`,[program.id]);
    const {rows:[image]} = await owner.query(`INSERT INTO media_assets
      (account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,'experience','ready','image/png',512,$2,now()) RETURNING id`,[provider.id,createHash('sha256').update(Buffer.alloc(512)).digest()]);
    await owner.query(`INSERT INTO experience_media
      (parent_id,slot,position,account_id,media_id,rights_ref,approved_at,reuse_allowed)
      VALUES($1,'cover',0,$2,$3,'review/test',now(),true)`,[program.targetId,provider.id,image.id]);
    const artwork = async () => (await search("provider program","recommend")).items[0].artwork;
    expect(await artwork()).toBe("hampta-pass");
    await owner.query(`INSERT INTO media_objects
      (media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      SELECT id,'original','local','local/'||account_id||'/'||id,mime_type,byte_size,content_sha256 FROM media_assets WHERE id=$1`,[image.id]);
    expect((await search("provider program","recommend")).items[0]).toMatchObject({
      artwork:"media/"+image.id, fallbackArtwork:"hampta-pass",
    });
    let revoke=false;
    const media = new MediaService(runtime,{environment:"local",put:async()=>{},delete:async()=>{},get:async()=>{
      if(revoke) await owner.query("UPDATE experience_media SET revoked_at=now() WHERE media_id=$1",[image.id]);
      return Buffer.alloc(512);
    }});
    const fetchCover=(targetId:string)=>media.resolveMediaContent(null,image.id,{targetId,actor,experienceCatalog:true});
    await expect(fetchCover(trail.targetId)).rejects.toBeInstanceOf(MediaUnavailable);
    expect((await fetchCover(program.targetId)).publicAttachment).toBe(false);
    revoke=true;
    await expect(fetchCover(program.targetId)).rejects.toBeInstanceOf(MediaUnavailable);
    expect(await artwork()).toBe("hampta-pass");
    await create("Hampta owned original","original");
    for (const q of ["Hamta","hampta","HAM"]) {
      const {items} = await search(q);
      expect(items.map(i=>i.targetId)).toEqual([trail.targetId]);
      expect(items[0]).toMatchObject({family:"outdoor",artwork:"experience/outdoor",defaults:{summary:"Reviewed"}});
    }
    await owner.query("UPDATE entities SET title='Unreviewed change' WHERE id=$1",[trail.id]);
    expect((await search("Hampta")).items[0].title).toBe("Hampta Pass");
    expect((await search("Unreviewed")).items).toEqual([]);
    const programs = (await search("hampta","recommend")).items;
    expect(programs).toHaveLength(3);
    expect(programs.filter(p=>p.targetId!==trail.targetId).every(p=>!p.defaults)).toBe(true);
    expect((await search("%")).items).toEqual([]);
    const tx = await runtime.connect();
    const selection = {targetId:trail.targetId,expectedRevision:1};
    try {
      await expect(resolveSubject(tx,actor,{targetId:program.targetId,expectedRevision:2},"host"))
        .rejects.toMatchObject({code:"NOT_FOUND"});
      expect(await resolveSubject(tx,actor,selection,"host")).toEqual({
        targetId:trail.targetId,activityId:trail.id,kind:"entity"});
      await owner.query("UPDATE experience_entity_details SET summary='Changed' WHERE entity_id=$1",[trail.id]);
      await expect(resolveSubject(tx,actor,selection,"host")).rejects.toMatchObject({code:"CONFLICT"});
      await owner.query("UPDATE experience_families SET active=false WHERE code='outdoor'");
      expect((await search("hamta")).items).toEqual([]);
      await expect(resolveSubject(tx,actor,{...selection,expectedRevision:2},"host")).rejects.toMatchObject({code:"NOT_FOUND"});
    } finally { tx.release(); }
    await owner.query("UPDATE experience_families SET active=true WHERE code='outdoor'");
    await expect(owner.query("UPDATE experience_entity_details SET family='missing' WHERE entity_id=$1",[trail.id]))
      .rejects.toMatchObject({code:"23503"});
    await owner.query("UPDATE experience_families SET art_version=99 WHERE code='outdoor'");
    expect((await search("hamta")).items[0].artwork).toBe("experience/generic");
    const unsupported=(await search("provider program","recommend")).items[0];
    expect(unsupported.artwork).toBe("hampta-pass");
    expect(unsupported.familyArtwork).toBeUndefined();
    const duplicate = await create("Duplicate");
    await owner.query("UPDATE experience_entity_details SET family='food' WHERE entity_id=$1",[duplicate.id]);
    await create("Duplicate");
    expect((await search("Duplicate")).items.map(i=>i.family).sort()).toEqual(["food","outdoor"]);
    for (let i=0;i<19;i++) await create("Duplicate");
    const page = await search("Duplicate");
    expect(page.items).toHaveLength(20);
    const tail = await search("Duplicate","host",page.nextCursor!);
    expect(tail.nextCursor).toBeNull();
    expect(new Set([...page.items,...tail.items].map(i=>i.targetId)).size).toBe(21);
  } finally { await db.close(); }
},60000);

it("uses reviewed, revocable public associations for venues and People", async () => {
  const db = await phaseDatabase();
  try {
    const {owner,runtime} = db;
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    async function account(handle:string, visible=true) {
      const user = randomUUID();
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Owner',$2)",[user,user+"@example.invalid"]);
      const {accountId} = await ensureInitialAccount(owner,user);
      await owner.query(`UPDATE creator_accounts SET handle=$2,display_name='Maya',onboarding_status='complete',
        public_profile=$3 WHERE id=$1`,[accountId,handle,visible]);
      return accountId;
    }
    const first = await account("mayaa");
    await account("mayab");
    await account("mayac",false);
    const search = (q:string) => searchProviders(runtime,actor,{q});
    expect((await search("Maya")).items.map(i=>i.handle).sort()).toEqual(["mayaa","mayab"]);
    const {rows:[person,place]} = await owner.query(`INSERT INTO entities(kind,title,origin)
      VALUES ('person','Maya','manual'),('place','Studio','manual') RETURNING id`);
    const resolve = () => resolvePersonProfile(runtime,person.id);
    expect(await resolve()).toBeNull();
    const match = (kind:string) => owner.query(`INSERT INTO person_profile_matches
      (person_id,account_id,evidence_kind,evidence_ref,accepted_at) VALUES ($1,$2,$3,'review/test',now())`,
      [person.id,first,kind]);
    await expect(match("handle")).rejects.toMatchObject({code:"23514"});
    await match("verified_subject");
    await owner.query(`INSERT INTO place_profile_matches(place_id,account_id,evidence_ref,accepted_at)
      VALUES ($1,$2,'review/test',now())`,[place.id,first]);
    expect(await resolve()).toEqual({profileId:first,name:"Maya",handle:"mayaa"});
    expect((await search("Studio")).items).toEqual([{profileId:first,name:"Maya",handle:"mayaa",venue:"Studio"}]);
    await owner.query("UPDATE person_profile_matches SET revoked_at=now()");
    await owner.query("UPDATE place_profile_matches SET revoked_at=now()");
    expect(await resolve()).toBeNull();
    expect((await search("Studio")).items).toEqual([]);
  } finally { await db.close(); }
},60000);

it("keeps suggestions separate from profile identity and rejects unbounded queries",()=>{
  expect(providerSuggestion.safeParse({kind:"manual",value:"Maya",profileId:randomUUID()}).success).toBe(false);
  expect(providerSuggestion.safeParse({kind:"maps",value:"javascript:alert()"}).success).toBe(false);
  expect(catalogQuery.safeParse({q:"a".repeat(121),intent:"host"}).success).toBe(false);
  expect(catalogQuery.safeParse({q:"",intent:"host",cursor:"abc"}).success).toBe(false);
});
