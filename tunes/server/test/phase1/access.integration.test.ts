import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { phaseDatabase } from "./database";
import { createOwnerFixture } from "../explorers/ownerFixture";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { resolveExplorersAuthConfig } from "../../auth/betterAuth";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET: "m22-integration-secret-".repeat(4),
  GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture",
});
const base = "/api/explorers/v1/targets/";
describe.sequential("M2.2 policy and compatibility", () => {
  let db: Awaited<ReturnType<typeof phaseDatabase>>;
  let server: ReturnType<typeof createCanonicalApp>;
  let owner: Awaited<ReturnType<typeof createOwnerFixture>>, editor: typeof owner;
  const list = randomUUID(), book = randomUUID(), rec = randomUUID();
  const mode = (value: string) => db.owner.query("UPDATE phase1_policy_state SET mode=$1", [value]);
  beforeAll(async () => {
    db = await phaseDatabase();
    server = createCanonicalApp(db.runtime,config,{accessRehearsal:true});
    owner = await createOwnerFixture(db.owner,server,config.secret,"owner");
    editor = await createOwnerFixture(db.owner,server,config.secret,"editor");
    await db.owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[owner.accountId]);
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[owner.accountId]);
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state) VALUES($1,$2,'books','Reads','reads',1,'public','published')",[list,owner.accountId]);
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','One','manual')",[book]);
    await db.owner.query("INSERT INTO recommendations(id,account_id,entity_id,category) VALUES($1,$2,$3,'books')",[rec,owner.accountId,book]);
    await db.owner.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",[list,rec,owner.accountId]);
  },60_000);
  afterAll(async () => {await db?.close();});
  const preview = (cookie=owner.cookie) => request(server.app).get(base+"collection/"+list+"/access").set("Cookie",cookie);
  const patch = (id:string, cookie=owner.cookie, key=randomUUID()) => request(server.app).patch(base+id+"/access")
    .set("Cookie",cookie).set("Origin",config.baseURL).set("Idempotency-Key",key);
  it("resume_backfill_under_contention leaves legacy rows untouched by default and never overwrites a concurrent edit",async()=>{
    await mode("mirror");
    const {backfill}=await import("../../../scripts/phase1-access-backfill");
    expect((await backfill(db.owner)).dryRun).toBe(true);
    expect((await db.owner.query("SELECT * FROM content_targets")).rowCount).toBe(0);
    const options={rehearsal:true,batchSize:1};
    await backfill(db.owner,{...options,maxBatches:1});
    const late=randomUUID();
    const writer=await db.owner.connect();
    let waiting=false;
    let work:ReturnType<typeof backfill>|undefined;
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM collections WHERE id=$1 FOR UPDATE",[list]);
      work=backfill(db.owner,options);
      // Observe an actual wait rather than relying on the timing of two promises.
      for (let attempt=0;attempt<80 && !waiting;attempt++) {
        const {rows:[row]}=await writer.query(`SELECT EXISTS(SELECT FROM pg_locks
          WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`);
        waiting=row.waiting;
        if (!waiting) await new Promise(resolve=>setTimeout(resolve,10));
      }
      await writer.query("UPDATE collections SET title='Changed while locked' WHERE id=$1",[list]);
      await writer.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Later','later',2)",[late,owner.accountId]);
      await writer.query("UPDATE collections SET archived_at=now() WHERE id=$1",[late]);
      await writer.query("UPDATE recommendations SET note=NULL,revision=revision+1 WHERE id=$1",[rec]);
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
    }
    const result=await work;
    expect(waiting).toBe(true);
    expect((await db.owner.query("SELECT title FROM collections WHERE id=$1",[list])).rows[0].title).toBe("Changed while locked");
    expect(result).toMatchObject({done:true,unmatched:0,differences:0,exceptions:0});
    expect((await backfill(db.owner,options)).processed).toBe(0);
    expect((await db.owner.query("SELECT count(*)::int n FROM content_targets")).rows[0].n).toBe(6);
    await mode("enforce");
    await db.runtime.query("DELETE FROM collections WHERE id=$1",[late]);
    expect((await db.owner.query("SELECT 1 FROM content_targets WHERE collection_id=$1",[late])).rowCount).toBe(0);
  });
  it("scopes the private preview and access command, checks origin, stale writes and replay",async()=>{
    const normal=createCanonicalApp(db.runtime,config);
    await request(normal.app).get(base+"collection/"+list+"/access").set("Cookie",owner.cookie).expect(404);
    await preview(editor.cookie).expect(404);
    const view=await preview().expect(200);
    expect(view.headers["cache-control"]).toContain("no-store");
    expect(view.body).toMatchObject({audience:"public",collectionId:list,ownerId:owner.accountId,
      connections:[{title:"One",canChangeVisibility:true,canRemove:false}]});
    const {revision,targetId}=view.body;
    const body={expectedRevision:revision,audience:"invited",published:false};
    await patch(targetId,editor.cookie).send(body).expect(404);
    await patch(targetId).set("Origin","https://other.invalid").send(body).expect(403);
    await patch(targetId).send({...body,accountId:owner.accountId}).expect(422);
    await patch(targetId).send({...body,extra:"x".repeat(70000)}).expect(413);
    const key=randomUUID();
    const response=await patch(targetId,owner.cookie,key).send(body).expect(200);
    expect(response.body).toMatchObject({audience:"invited",published:false});
    await patch(targetId,owner.cookie,key).send(body).expect(200);
    await patch(targetId).send(body).expect(409);
    expect((await db.owner.query("SELECT visibility,publication_state FROM collections WHERE id=$1",[list])).rows[0])
      .toEqual({visibility:"private",publication_state:"draft"});
  });
  it("legacy_update_preserves_invited and refuses an ambiguous publish",async()=>{
    await db.runtime.query("UPDATE collections SET title='New',revision=revision+1 WHERE id=$1",[list]);
    expect((await preview().expect(200)).body.audience).toBe("invited");
    await expect(db.runtime.query("UPDATE collections SET visibility='public',publication_state='published' WHERE id=$1",[list])).rejects.toMatchObject({code:"P4090"});
    expect((await preview().expect(200)).body.audience).toBe("invited");
  });
  it("invited_draft needs a live editor grant on that exact target",async()=>{
    const {authorize}=await import("../../application/phase1/access");
    const {targetId}= (await preview().expect(200)).body;
    const actor={...editor,sessionVersion:1};
    const invitation=randomUUID();
    await db.owner.query(`INSERT INTO invitations(id,target_id,role,address_digest,key_version,expires_at,state,accepted_by)
      VALUES ($1,$2,'editor',$3,1,now()+interval '1 hour','accepted',$4)`,[invitation,targetId,randomBytes(32),editor.userId]);
    const decision=()=>authorize(db.runtime,actor,targetId,"edit",{scoped:true});
    expect((await decision()).allowed).toBe(false);
    await db.owner.query("INSERT INTO access_grants(invitation_id,target_id,user_id,role) VALUES($1,$2,$3,'editor')",[invitation,targetId,editor.userId]);
    expect(await decision()).toMatchObject({allowed:true,capabilities:{edit:true,manage:false}});
    expect((await authorize(db.runtime,actor,targetId,"read",{})).allowed).toBe(false);
    expect((await authorize(db.runtime,actor,targetId,"edit",{})).allowed).toBe(false);
    await db.owner.query("UPDATE access_grants SET revoked_at=now() WHERE invitation_id=$1",[invitation]);
    expect((await decision()).allowed).toBe(false);
  });
  it("legacy explicit hide cannot silently retain a live invitation, while title edits can",async()=>{
    const {ExplorersRecommendationRepository}=await import("../../repositories/explorersRecommendationRepository");
    const repo=new ExplorersRecommendationRepository(db.runtime);
    const row=(await db.runtime.query("SELECT revision FROM collections WHERE id=$1",[list])).rows[0];
    await expect(repo.updateCollection(owner.accountId,list,Number(row.revision),
      {visibility:"private",publicationState:"draft"},randomUUID())).rejects.toMatchObject({status:409});
    await repo.updateCollection(owner.accountId,list,Number(row.revision),{title:"Owner edit"},randomUUID());
    expect((await preview().expect(200)).body.audience).toBe("invited");
  });
  it("invalidates a stale Guide preview for a day edit and shows blocked category connections",async()=>{
    const guide=randomUUID();
    await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order)
      VALUES($1,$2,'guides','Private itinerary','private-itinerary',1)`,[guide,owner.accountId]);
    const read=()=>request(server.app).get(base+"collection/"+guide+"/access").set("Cookie",owner.cookie);
    const stale=(await read().expect(200)).body;
    const section=(await db.runtime.query(`INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,blocks)
      VALUES($1,$2,0,'guide-section-blocks/v2','A private day','{"items":[]}') RETURNING id`,[guide,owner.accountId])).rows[0].id;
    await patch(stale.targetId).send({expectedRevision:stale.revision,audience:"public"}).expect(409);
    await db.owner.query("UPDATE account_category_settings SET is_public=false WHERE account_id=$1 AND category='guides'",[owner.accountId]);
    const fresh=(await read().expect(200)).body;
    const response=await patch(fresh.targetId).send({expectedRevision:fresh.revision,audience:"public"}).expect(200);
    expect(response.body).toMatchObject({audience:"public",published:true,publiclyVisible:false});
    await db.runtime.query(`INSERT INTO collection_list_links(account_id,host_category,host_collection_id,linked_category,linked_collection_id,display_order)
      VALUES($1,'books',$2,'guides',$3,0)`,[owner.accountId,list,guide]);
    expect((await preview().expect(200)).body.connections).toContainEqual(expect.objectContaining({
      targetId:fresh.targetId,canChangeVisibility:false,canRemove:true}));
    await db.owner.query("DELETE FROM resource_access WHERE target_id=$1",[fresh.targetId]);
    await expect(db.runtime.query("UPDATE guide_sections SET title='New day' WHERE id=$1",[section])).rejects.toMatchObject({code:"P4090"});
    await db.owner.query("DELETE FROM collections WHERE id=$1",[guide]);
  });
  it("checks every policy after resume, quarantines hidden mismatches, and clears corrected exceptions",async()=>{
    const {backfill}=await import("../../../scripts/phase1-access-backfill");
    await mode("mirror");
    const options={rehearsal:true,batchSize:1};
    const draft=randomUUID();
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Draft','draft',8)",[draft,owner.accountId]);
    const mutate=(value:boolean)=>db.owner.query(`UPDATE resource_access SET audience=CASE WHEN $2 THEN 'public' ELSE 'private' END,
      published_at=CASE WHEN $2 THEN now() END WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)`,[draft,value]);
    try {
      await mutate(true);
      expect(await backfill(db.owner,options)).toMatchObject({done:false,exceptions:1,processed:0});
      expect((await db.owner.query("SELECT parent_id FROM phase1_policy_exceptions")).rows).toEqual([{parent_id:draft}]);
      await mutate(false);
      expect(await backfill(db.owner,options)).toMatchObject({done:true,exceptions:0});
      await db.runtime.query("DELETE FROM collection_items WHERE recommendation_id=$1",[rec]);
      expect(await backfill(db.owner,options)).toMatchObject({done:true,exceptions:0,detached:1});
      await db.runtime.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",[list,rec,owner.accountId]);
      expect(await backfill(db.owner,options)).toMatchObject({done:true,exceptions:0,detached:0});
    } finally {
      await db.owner.query("DELETE FROM collections WHERE id=$1",[draft]);
      await mode("enforce");
    }
  });
  it("limits a share link to the current published target and invalidates it on a change",async()=>{
    const {authorize}=await import("../../application/phase1/access");
    const {targetId,revision}=(await preview().expect(200)).body;
    const link=await patch(targetId).send({expectedRevision:revision,audience:"link"}).expect(200);
    const linkDigest=randomBytes(32);
    await db.owner.query("INSERT INTO share_links(target_id,digest,key_version) VALUES ($1,$2,1)",[targetId,linkDigest]);
    expect((await authorize(db.runtime,null,targetId,"read",{linkDigest})).allowed).toBe(true);
    expect((await authorize(db.runtime,null,targetId,"read",{linkDigest:randomBytes(32)})).allowed).toBe(false);
    expect((await authorize(db.runtime,null,targetId,"edit",{linkDigest,scoped:true})).allowed).toBe(false);
    await db.runtime.query("UPDATE collections SET title='Edited' WHERE id=$1",[list]);
    expect((await preview().expect(200)).body).toMatchObject({audience:"link",published:true});
    await patch(targetId).send({expectedRevision:link.body.revision,audience:"private"}).expect(409);
    const fresh=(await preview()).body;
    await patch(targetId).send({expectedRevision:fresh.revision,audience:"private"}).expect(200);
    expect((await authorize(db.runtime,null,targetId,"read",{linkDigest})).allowed).toBe(false);
    await expect(db.runtime.query("UPDATE collections SET visibility='public' WHERE id=$1",[list])).rejects.toMatchObject({code:"P4090"});
    expect((await db.owner.query("SELECT revoked_at FROM share_links WHERE target_id=$1",[targetId])).rows[0].revoked_at).toBeTruthy();
  });
  it("requires the exact public membership and rejects a missing policy after cutover",async()=>{
    const {authorize}=await import("../../application/phase1/access");
    const {targetId,revision,connections:[edge]}=(await preview().expect(200)).body;
    await patch(targetId).send({expectedRevision:revision,audience:"public",connections:[
      {targetId:edge.targetId,expectedRevision:edge.revision,action:"remove"}]}).expect(409);
    expect((await preview()).body.audience).toBe("private");
    const command={expectedRevision:revision,audience:"public",connections:[
      {targetId:edge.targetId,expectedRevision:edge.revision,action:"change-visibility"}]};
    const outcomes=await Promise.all([patch(targetId).send(command),patch(targetId).send(command)]);
    expect(outcomes.map(x=>x.status).sort()).toEqual([200,409]);
    const check=(collectionId?:string)=>authorize(db.runtime,null,edge.targetId,"read",{collectionId});
    expect((await check(list)).allowed).toBe(true);
    expect((await check(randomUUID())).allowed).toBe(false);
    expect((await check()).allowed).toBe(false);
    await db.owner.query("DELETE FROM resource_access WHERE target_id=$1",[edge.targetId]);
    expect((await check(list)).allowed).toBe(false);
    await expect(db.runtime.query("UPDATE recommendations SET note=NULL WHERE id=$1",[rec])).rejects.toMatchObject({code:"P4090"});
  });
  it("keeps disabled Experience lists out of generic access previews even for owners",async()=>{
    const hidden=randomUUID();
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'experiences','Trips','trips',0)",[hidden,owner.accountId]);
    const url=base+"collection/"+hidden+"/access";
    await request(server.app).get(url).set("Cookie",owner.cookie).expect(404);
    await request(server.app).get(url).set("Cookie",editor.cookie).expect(404);
  });
});
