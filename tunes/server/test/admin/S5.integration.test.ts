import { createHash, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { AnalyticsService } from "../../application/analytics";
import { PostgresPublicProfileGateway } from "../../publicProfile/postgresPublicProfileGateway";
import { PublicProfileService } from "../../publicProfile/publicProfileService";
import { setupExplorersPublicProfileRoutes } from "../../routes/explorersPublicProfileRoutes";
import { setupExplorersSharePageRoutes, SharePageService } from "../../routes/explorersSharePageRoutes";
import { setupExplorersSeoRoutes } from "../../routes/explorersSeoRoutes";
import { workspaceDatabase } from "./workspaceDatabase";

const env = workspaceDatabase();
const first = randomUUID(), second = randomUUID(), item = randomUUID(), guide = randomUUID();
const shell = "/api/explorers/v1/profiles/river-club";
type Kind = "list" | "profile" | "guide" | "recommendation";

// Use the normal receipt transitions and constraints. No administrative HTTP
// service is started. The fixture never enables a moderation command.
async function receipt(kind: Kind, subject: string, selected?: string) {
  const { db, fixture: { founder } } = env();
  const { rows: [action] } = await db.query(`INSERT INTO ops.actions
    (actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,
    request_digest,preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,
    target_type,target_id,subject_uuid,expected_target_version,selected_hold_id,selected_hold_version)
    VALUES ($1,1,$2,1,gen_random_uuid(),1,sha256('fixture'),'synthetic',$3,'fixture',
    gen_random_uuid(),now()+interval '5 minutes',$4,$5::uuid::text,$5::uuid,'v1',$6,
    CASE WHEN $6::uuid IS NOT NULL THEN 1 END) RETURNING id`,
    [founder.grantId,founder.sessionId,selected ? "restore" : "hide",kind,subject,selected]);
  await db.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=clock_timestamp(),
    verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) WHERE id=$1`,[action.id]);
  await db.query(`UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),
    outcome_code='fixture',preview_ciphertext=NULL WHERE id=$1`,[action.id]);
  return action.id;
}

async function hide(kind: Kind, subject: string) {
  const { db, fixture } = env();
  const action = await receipt(kind,subject);
  const { rows: [hold] } = await db.query(`INSERT INTO ops.visibility_holds
    (target_type,target_id,owner_account_id,imposed_by_action_id,reason_code,owner_notice_code,imposed_at,review_due_at)
    VALUES ($1,$2,$3,$4,'synthetic','synthetic',now()-interval '3 days',now()-interval '1 day') RETURNING id`,
    [kind,subject,fixture.linked,action]);
  return async () => {
    const reverse = await receipt(kind,subject,hold.id);
    await db.query("UPDATE ops.visibility_holds SET released_at=now(),released_by_action_id=$1 WHERE id=$2",[reverse,hold.id]);
  };
}

function replica() {
  const app = express();
  setupExplorersSeoRoutes(app,env().guest);
  setupExplorersPublicProfileRoutes(app,new PublicProfileService(new PostgresPublicProfileGateway(env().guest)));
  return request(app);
}

describe.sequential("S5 guest visibility with the founder service stopped", () => {
  beforeEach(async () => {
    const {db,fixture:{linked}} = env();
    await db.query("INSERT INTO account_presentation(account_id) VALUES($1)",[linked]);
    await db.query("INSERT INTO account_handle_holds(handle_key,account_id,held_until) VALUES ('earlier-club',$1,now()+interval '2 days')",[linked]);
    await db.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES ($1,'books',true,0),($1,'guides',true,1)",[linked]);
    await db.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($2,$1,'books','River reading','river-reading',0,'public','published'),
             ($3,$1,'books','Second shelf','second-shelf',1,'public','published'),
             ($4,$1,'guides','River trail','river-trail',0,'public','published')`,[linked,first,second,guide]);
    await db.query("INSERT INTO guide_collection_details(collection_id,account_id) VALUES($1,$2)",[guide,linked]);
    const entity = randomUUID();
    await db.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','River journeys','manual')",[entity]);
    await db.query("INSERT INTO recommendations(id,account_id,entity_id,category,publication_state) VALUES ($1,$2,$3,'books','published')",[item,linked,entity]);
    await db.query(`INSERT INTO collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0),($4,$2,$3,'books',0)`,[first,linked,item,second]);
  });

  it("rejects warmed conditional shell, alias and both sitemap paths on two API instances", async () => {
    const { guest, fixture } = env();
    const apps = [replica(),replica()];
    const gateway = new PostgresPublicProfileGateway(guest);
    expect(await gateway.resolveHandleRedirect("earlier-club")).toBe("river-club");
    const oldTags = [];
    for (const app of apps) {
      const page = await app.get(shell).expect(200);
      expect(page.text).toContain("River Club");
      expect(page.headers.etag).toBeTruthy();
      oldTags.push(page.headers.etag);
      expect((await app.get("/sitemap.xml").expect(200)).text).toContain("river-club");
    }
    const restore = await hide("profile",fixture.linked);
    expect(await gateway.resolveHandleRedirect("earlier-club")).toBeUndefined();
    for (const [i,app] of apps.entries()) {
      const denied = await app.get(shell).set("If-None-Match",oldTags[i]).expect(404);
      expect(denied.text).not.toContain("River Club");
      await app.get("/api/explorers/v1/profiles/earlier-club").expect(404);
      for (const path of ["/sitemap.xml","/api/explorers-sitemap.xml"])
        expect((await app.get(path).expect(200)).text).not.toContain("river-club");
    }
    await restore();
    await apps[1].get(shell).expect(200);
  });

  it("keeps the public grant read-only and never grants access to the private schema", async () => {
    const {guest} = env();
    for (const view of ["guest_creator_accounts","guest_collections","guest_recommendations"]) {
      expect((await guest.query(`SELECT has_table_privilege(current_user,$1,'SELECT') AS readable,
        has_table_privilege(current_user,$1,'UPDATE,INSERT,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS mutable,
        has_schema_privilege(current_user,'ops','USAGE,CREATE') AS private`,["public."+view])).rows)
        .toEqual([{readable:true,mutable:false,private:false}]);
    }
    await expect(guest.query("SELECT * FROM ops.visibility_holds")).rejects.toMatchObject({code:"42501"});
  });

  it("keeps a second parent, blocks an overdue hold and respects owner edits on release", async () => {
    const {db,guest,fixture} = env();
    async function visible() {
      const result = await guest.query(`SELECT id FROM public.guest_collections WHERE account_id=$1
        UNION ALL SELECT id FROM public.guest_recommendations WHERE account_id=$1`,[fixture.linked]);
      const diagnosed = await db.query("SELECT item_id AS id FROM ops.admin_content_state($1) WHERE guest_visible",[fixture.linked]);
      const ids = result.rows.map(row=>row.id).sort();
      expect(ids).toEqual(diagnosed.rows.map(row=>row.id).sort());
      return ids;
    }
    expect(await visible()).toEqual([first,second,guide,item].sort());
    const restoreFirst = await hide("list",first);
    expect(await visible()).toEqual([second,guide,item].sort());
    const restoreSecond = await hide("list",second);
    expect(await visible()).toEqual([guide]);
    await hide("guide",guide);
    expect(await visible()).toEqual([]);
    await db.query("UPDATE collections SET visibility='private' WHERE id=$1",[first]);
    await restoreFirst();
    expect(await visible()).toEqual([]);
    await restoreSecond();
    expect(await visible()).toEqual([second,item].sort());
    const restoreItem = await hide("recommendation",item);
    expect(await visible()).toEqual([second]);
    await restoreItem();
    expect(await visible()).toEqual([second,item].sort());
  });

  it("rejects a cross-account or wrong-kind hold and permits release after deleting a parent", async () => {
    const {db,fixture} = env();
    await expect(hide("profile",fixture.disconnected)).rejects.toMatchObject({code:"23514"});
    await expect(hide("guide",first)).rejects.toMatchObject({code:"23514"});
    await expect(hide("list",guide)).rejects.toMatchObject({code:"23514"});
    await expect(hide("recommendation",randomUUID())).rejects.toMatchObject({code:"23514"});
    const release = await hide("list",first);
    await db.query("DELETE FROM collection_items WHERE collection_id=$1",[first]);
    await db.query("DELETE FROM collections WHERE id=$1",[first]);
    await release();
    expect((await db.query("SELECT id FROM guest_collections WHERE id=$1",[first])).rows).toEqual([]);
  });

  it("keeps a shared recommendation searchable only while an eligible parent remains", async () => {
    const {guest} = env();
    const config = resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
      EXPLORERS_AUTH_SECRET:"synthetic-visibility-".repeat(3),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
    const app = request(createCanonicalApp(guest, config).app);
    const category = shell+"/recommendations/books";
    const collections = "/api/explorers/v1/public/profiles/river-club/collections/books";
    const entry = (slug:string) => collections+"/"+slug+"/recommendations/"+item;
    const search = () => app.get("/api/explorers/v1/public/recommendations/search")
      .query({category:"books",query:"journeys"}).expect(200);
    expect((await search()).body.items).toHaveLength(1);
    await app.get(entry("river-reading")).expect(200);
    await app.get(category+"/river-reading").expect(200);
    const old = await app.get(category).expect(200);
    expect(old.text).toContain("River reading");
    await hide("list",first);
    const changed = await app.get(category).set("If-None-Match",old.headers.etag).expect(200);
    expect(changed.text).not.toContain("River reading");
    expect(changed.text).toContain("Second shelf");
    expect((await app.get(collections).expect(200)).text).not.toContain("river-reading");
    await app.get(category+"/river-reading").expect(404);
    await app.get(entry("river-reading")).expect(404);
    await app.get(entry("second-shelf")).expect(200);
    expect((await search()).body.items).toHaveLength(1);
    await hide("recommendation",item);
    await app.get(entry("second-shelf")).expect(404);
    expect((await search()).body.items).toHaveLength(0);
    expect((await app.get(category).expect(200)).text).not.toContain("River journeys");
  });

  it("blocks a profile across all eight categories while another author's copy stays public", async () => {
    const {db,guest,fixture:{linked}} = env();
    const categories = ["books","guides","movies","people","games","places","products","apps"];
    await db.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
      SELECT $1,category,true,ordinality+1 FROM unnest($2::text[]) WITH ORDINALITY AS rest(category,ordinality)`,
      [linked,categories.slice(2)]);
    const author = randomUUID(), shelf = randomUUID(), copy = randomUUID();
    await db.query(`INSERT INTO creator_accounts(id,handle,display_name,account_type,public_profile,onboarding_status)
      VALUES ($1,'another-club','Another Club','Creator',true,'complete')`,[author]);
    await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[author]);
    await db.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES ($1,'books',true,0)",[author]);
    await db.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($1,$2,'books','Independent shelf','other',0,'public','published')`,[shelf,author]);
    await db.query(`INSERT INTO recommendations(id,account_id,category,entity_id,publication_state)
      SELECT $1,$2,'books',entity_id,'published' FROM recommendations WHERE id=$3`,[copy,author,item]);
    await db.query(`INSERT INTO collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0)`,[shelf,author,copy]);

    const config = resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
      EXPLORERS_AUTH_SECRET:"synthetic-visibility-".repeat(3),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
    const app = request(createCanonicalApp(guest,config).app);
    const pages = categories.map(category=>"/api/explorers/v1/public/profiles/river-club/collections/"+category);
    for (const page of pages) await app.get(page).expect(200);
    await hide("recommendation",item);
    const shared = () => guest.query("SELECT id FROM guest_recommendations WHERE id=ANY($1::uuid[])",[[item,copy]]);
    expect((await shared()).rows).toEqual([{id:copy}]);
    await hide("profile",linked);
    for (const page of pages) await app.get(page).expect(404);
    for (const category of categories) await app.get(shell+"/recommendations/"+category).expect(404);
    expect((await shared()).rows).toEqual([{id:copy}]);
    await app.get("/api/explorers/v1/public/profiles/another-club/collections/books/other/recommendations/"+copy).expect(200);
  });

  it("restoring one of two independent holds keeps the other in effect", async () => {
    const {guest,db,fixture} = env();
    const a = await hide("list",first), b = await hide("list",first);
    expect((await db.query("SELECT guest_visible FROM ops.admin_content_state($1) WHERE item_id=$2",
      [fixture.linked,first])).rows).toEqual([{guest_visible:false}]);
    const read = () => guest.query("SELECT id FROM public.guest_collections WHERE id=$1",[first]);
    await a();
    expect((await read()).rows).toEqual([]);
    await b();
    expect((await read()).rows).toEqual([{id:first}]);
  });

  it("resolves printed single-list map links by title and slug, then clears their previews", async () => {
    const {guest,db,fixture:{linked}} = env();
    const id = randomUUID();
    await db.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES ($1,'places',true,2)",[linked]);
    await db.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($1,$2,'places','Old Town','old-town',0,'public','published')`,[id,linked]);
    const app = express();
    setupExplorersSharePageRoutes(app,new SharePageService(guest,"https://example.invalid"));
    const preview = (path:string) => request(app).get("/api/explorers/v1/share-page")
      .set("x-explorers-path","/river-club/places/"+path);
    const paths = ["Old%20Town/placesmap","old-town/placesmap","old-town/map"];
    for (const path of paths) expect((await preview(path).expect(200)).text).toContain("Old Town");
    await hide("list",id);
    for (const path of paths) expect((await preview(path).expect(404)).text).not.toMatch(/Old Town|River Club|old-town/);
    await preview("map").expect(200);
  });

  it("rechecks a shared cover before bytes, ranges, HEAD and 304 and removes share metadata", async () => {
    const {guest,db,fixture:{linked}} = env();
    const media = randomUUID(), key = "local/"+linked+"/"+media;
    const bytes = Buffer.from("synthetic-cover"), hash = createHash("sha256").update(bytes).digest();
    await db.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,'collection','ready','image/png',$3,$4,now())`,[media,linked,bytes.length,hash]);
    await db.query(`INSERT INTO media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      VALUES($1,'original','local',$2,'image/png',$3,$4)`,[media,key,bytes.length,hash]);
    await db.query(`INSERT INTO collection_media(collection_id,account_id,slot,media_id)
      VALUES($1,$3,'cover',$4),($2,$3,'cover',$4)`,[first,second,linked,media]);

    let duringRead: (()=>Promise<void>) | undefined;
    const config = resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
      EXPLORERS_AUTH_SECRET:"synthetic-visibility-".repeat(3),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
    const app = request(createCanonicalApp(guest,config,{mediaStorage:{
      environment:"local", async put(){throw Error("read only");}, async delete(){throw Error("read only");},
      async get(path){if(path!==key) throw Error("unknown object"); await duringRead?.(); return bytes;},
    }}).app);
    const share = () => app.get("/api/explorers/v1/share-page").set("x-explorers-path","/river-club/books/river-reading");
    const url = "/api/explorers/v1/media/"+media+"/content";
    const tag = (await app.get(url).expect(200)).headers.etag;
    expect((await share().expect(200)).text).toContain("River reading");
    await app.get(url).set("If-None-Match",tag).expect(304);
    await hide("list",first);
    expect((await share().expect(404)).text).not.toMatch(/River reading|river-reading|River Club/);
    expect((await app.get(url).expect(200)).body).toEqual(bytes);
    duringRead = async () => { await hide("list",second); };
    await app.get(url).set("If-None-Match",tag).expect(404);
    duringRead = undefined;
    await app.head(url).set("If-None-Match",tag).expect(404);
    const denied = await app.get(url).set("range","bytes=0-5").expect(404);
    expect(denied.headers.etag).toBeUndefined();
    expect(denied.text).not.toContain("synthetic-cover");
  });

  it("waits for a concurrent hide before accepting analytics on the same account", async () => {
    const {db,guest,fixture} = env();
    const action = await receipt("list",first);
    const writer = await db.connect();
    let event: ReturnType<AnalyticsService["recordAnalyticsEvent"]> | undefined;
    try {
      await writer.query("BEGIN");
      await writer.query(`INSERT INTO ops.visibility_holds
        (target_type,target_id,owner_account_id,imposed_by_action_id,reason_code,owner_notice_code,review_due_at)
        VALUES('list',$1,$2,$3,'synthetic','synthetic',now()+interval '1 day')`,[first,fixture.linked,action]);
      const pid = (await writer.query("SELECT pg_backend_pid() AS id")).rows[0].id;
      event = new AnalyticsService(guest).recordAnalyticsEvent({consent:true,eventId:"event-"+randomUUID(),
        accountId:fixture.linked,locationId:first,event:{type:"view",page:"public-books",
        timestamp:new Date().toISOString(),canonicalPath:"/river-club/books/river-reading"}},{requestId:randomUUID()});
      void event.catch(()=>undefined);
      await expect.poll(async () => (await db.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) AS waiting`,[pid])).rows[0].waiting,
        {timeout:4000}).toBe(true);
      await writer.query("COMMIT");
      await expect(event).rejects.toMatchObject({status:404});
      expect((await guest.query("SELECT count(*)::int n FROM analytics_events WHERE account_id=$1",[fixture.linked])).rows).toEqual([{n:0}]);
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      await event?.catch(()=>undefined);
    }
  });

  it("refuses fresh analytics for a hidden parent and retains history", async () => {
    const {guest,fixture} = env();
    const service = new AnalyticsService(guest);
    const record = () => service.recordAnalyticsEvent({consent:true,eventId:"event-"+randomUUID(),
      accountId:fixture.linked,locationId:first,event:{type:"view",page:"public-books",
        timestamp:new Date().toISOString(),canonicalPath:"/river-club/books/river-reading"}},{requestId:randomUUID()});
    expect((await record()).status).toBe("accepted");
    await hide("list",first);
    await expect(record()).rejects.toMatchObject({status:404});
    expect((await guest.query("SELECT count(*)::int n FROM analytics_events WHERE account_id=$1",[fixture.linked])).rows).toEqual([{n:1}]);
  });
});
