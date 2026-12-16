import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { createAdminContext } from "../../admin/context";
import { createAdminPool } from "../../admin/db";
import { provisionAdminRoles } from "../../db/adminRoles";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { seedAdminScenario } from "./fixtures";
import {
  configureRecordReads, lookup, readRecord, readActivity, openInspection, closeInspection,
  readContent, readDetail, readPrivateProfile, publicView, readAvatar,
} from "../../admin/lookup";

const dbName = "admin_records_" + randomUUID().replaceAll("-", "");
const role = "synthetic_records_" + process.pid;
const origin = "https://read-test.invalid";
const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
const cluster = new pg.Pool({connectionString: target.href, max: 1});
let db: pg.Pool, reader: pg.Pool;
let seeded: Awaited<ReturnType<typeof seedAdminScenario>>;
const list = randomUUID(), draft = randomUUID(), item = randomUUID(), guide = randomUUID();
const standalone = "reader-without-account";
let readerCreated = false, creatorCreated = false;

function context() {
  return createAdminContext(reader, {
    ...seeded.founder, requestId: randomUUID(), now: new Date(), signal: AbortSignal.timeout(20_000),
  });
}

describe.sequential("R1-R4 and S4 audited read projections through a real reader login", () => {
  beforeAll(async () => {
    configureRecordReads({publicOrigin: origin, privateInspection: true});
    await cluster.query("CREATE DATABASE " + dbName);
    const url = new URL(target);
    url.pathname = "/" + dbName;
    db = new pg.Pool({connectionString: url.href});
    await migrateMusicDatabase(db);
    const password = randomBytes(32).toString("base64url");
    await provisionMusicRuntimeLogin(db, {loginRole: role, password: randomBytes(32).toString("base64url")});
    creatorCreated = true;
    const owner = await db.connect();
    try {
      await provisionAdminRoles(owner);
      seeded = await seedAdminScenario(owner, () => new Date(Date.now() - 1000));
    } finally { owner.release(); }
    await db.query("CREATE ROLE ops_reader_login LOGIN INHERIT PASSWORD '" + password + "'");
    readerCreated = true;
    await db.query("GRANT ops_reader TO ops_reader_login");
    url.username = "ops_reader_login";
    url.password = password;
    reader = createAdminPool(url.href, "interactive");
    const account = seeded.linked;
    await db.query("INSERT INTO public.auth_user(id,name,email) VALUES($1,'Standalone','standalone@example.invalid')", [standalone]);
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)", [account]);
    await db.query("UPDATE public.creator_accounts SET mobile_number='Restricted phone' WHERE id=$1", [account]);
    await db.query(`INSERT INTO public.account_handle_holds(handle_key,account_id,held_until)
       VALUES ('river-old',$1,now()+interval '10 days')`, [account]);
    await db.query(`INSERT INTO public.account_category_settings(account_id,category,is_public,display_order)
      VALUES ($1,'books',true,0),($1,'guides',true,1)`, [account]);
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($2,$1,'books','Leisure reads','leisure-reads',0,'public','published'),
             ($3,$1,'books','Confidential draft','private-slug',1,'private','draft'),
             ($4,$1,'guides','Field guide','short-stay',0,'public','published')`, [account,list,draft,guide]);
    await db.query("INSERT INTO public.guide_collection_details(collection_id,account_id) VALUES($1,$2)", [guide,account]);
    const entity = randomUUID();
    await db.query("INSERT INTO public.entities(id,kind,title,origin) VALUES($1,'book','Water','manual')", [entity]);
    await db.query(`INSERT INTO public.recommendations(id,account_id,entity_id,category,publication_state)
      VALUES ($1,$2,$3,'books','published')`, [item,account,entity]);
    await db.query(`INSERT INTO public.collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0),($4,$2,$3,'books',0)`, [list,account,item,draft]);
    await db.query(`INSERT INTO ops.account_history(source_namespace,source_event_ref,actor,event_type,user_scope_ref,occurred_at,erase_after)
      VALUES ('synthetic',gen_random_uuid(),'system','sign_in',sha256(convert_to('user:' || $1::text,'UTF8')),now(),now()+interval '30 days')`,
      [seeded.creator]);
  }, 120_000);

  afterAll(async () => {
    await reader?.end();
    await db?.end();
    await cluster.query("DROP DATABASE IF EXISTS " + dbName);
    if (readerCreated) await cluster.query("DROP ROLE ops_reader_login");
    if (creatorCreated) await cluster.query("DROP ROLE " + role);
    await cluster.end();
  });

  it("resolves normalized linked logins, prior handles and empty signups without saving search input", async () => {
    const ctx = context();
    const byEmail = await lookup(ctx, {query:" RIVER-CLUB@example.invalid "});
    expect(byEmail.accounts.items[0]).toMatchObject({id:seeded.linked, type:"Business",
      manager:{id:seeded.creator,email:"river-club@example.invalid"}});
    expect(byEmail.users.items[0]?.id).toBe(seeded.creator);
    const logs = (await db.query("SELECT * FROM ops.audit_events WHERE request_id=$1", [ctx.requestId])).rows;
    expect(logs.some(row => row.event_type === "directory_read")).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("example.invalid");
    const link = await lookup(context(), {query:origin + "/river-old/books/leisure-reads?utm_medium=qr_code"});
    expect(link.accounts.items[0]).toMatchObject({id:seeded.linked,matchedBy:"prior_handle"});
    expect(link.content.items.map(row => row.id)).toEqual([list]);
    const all = await lookup(context(), {query:""});
    expect(all.users.items.find(row => row.id===standalone)?.accounts).toEqual([]);
    expect(all.accounts.items.find(row => row.id===seeded.disconnected)?.managerState).toBe("disconnected");
    expect(all.accounts.items.find(row => row.id===seeded.unclaimed)?.managerState).toBe("unknown");
    expect((await lookup(context(), {query:"Ri"})).accounts.items).toHaveLength(0);
    expect(JSON.stringify(all)).not.toMatch(/Restricted phone|Confidential draft|private-slug/);
  });

  it("keeps sign-in facts user-only, omits hidden contacts and reports incomplete coverage", async () => {
    const account = await readRecord(context(),"account",seeded.linked);
    expect(account.counts).toEqual({lists:2,guides:1,recommendations:1});
    expect(JSON.stringify(account)).not.toContain("Restricted phone");
    expect(account.activity.coverage).toBe("partial");
    expect(account.activity.items.find(row => row.event==="sign_in")).toBeUndefined();
    const history = await readActivity(context(),"user",seeded.creator,{event:"sign_in"});
    expect(history.items).toHaveLength(1);
    expect((await readRecord(context(),"user",standalone)).activity.items).toEqual([]);
    await expect(readRecord(context(),"account",randomUUID())).rejects.toMatchObject({status:404});
  });

  it("limits inspection to the correct account, records each private disclosure and revokes on close", async () => {
    const account = await readRecord(context(), "account", seeded.linked);
    expect(account.categoryCounts).toMatchObject({books:2,guides:1});
    const guest = await readContent(context(), {accountId: seeded.linked});
    expect(guest.categoryCounts).toMatchObject({books:2,guides:1});
    expect(guest.restrictedCount).toBe(1);
    expect(JSON.stringify(guest)).not.toContain(draft);
    const standalone = await readContent(context(), {accountId:seeded.linked,category:"books",standalone:true});
    expect(standalone.items).toEqual([]);
    const children = await readContent(context(), {accountId:seeded.linked,parentId:list});
    expect(children.items).toMatchObject([{id:item,title:"Water",version:"1"}]);
    expect((await readContent(context(), {accountId:seeded.linked,parentId:draft})).items).toEqual([]);
    await expect(readDetail(context(), {accountId:seeded.disconnected,type:"list",id:list,version:"1"}))
      .rejects.toMatchObject({status:404});
    const {id} = await openInspection(context(), seeded.linked, "support");
    expect(await readPrivateProfile(context(), id)).toMatchObject({mobileNumber:"Restricted phone"});
    const ctx = context();
    const scope = {inspectionId:id,accountId:seeded.linked};
    const page = await readContent(ctx, scope);
    expect(page.categoryCounts).toMatchObject({books:3,guides:1});
    expect(page.items.find(row => row.id===draft)?.title).toBe("Confidential draft");
    const audit = await db.query(`SELECT reason_code FROM ops.audit_events
      WHERE request_id=$1 AND event_type='private_item_read' AND target_ref=$2`, [ctx.requestId,draft]);
    expect(audit.rows).toEqual([{reason_code:"support"}]);
    await expect(readContent(context(),{...scope,accountId:seeded.disconnected})).rejects.toMatchObject({status:403});
    const childCtx = context();
    expect((await readContent(childCtx,{...scope,parentId:draft})).items.map(row=>row.id)).toEqual([item]);
    const childAudit = await db.query(`SELECT target_ref FROM ops.audit_events
      WHERE request_id=$1 AND event_type='private_item_read'`, [childCtx.requestId]);
    expect(childAudit.rows).toEqual([{target_ref:item}]);
    await closeInspection(context(),id);
    await expect(readPrivateProfile(context(),id)).rejects.toMatchObject({status:403});
    await expect(readDetail(context(),{type:"list",id:draft,version:"1"})).rejects.toMatchObject({status:404});
    expect((await readActivity(context(),"account",seeded.linked,{event:"inspection_opened"})).items).toHaveLength(1);
  });

  it("does not disclose a batch when a single private item audit fails", async () => {
    const scope = await openInspection(context(),seeded.linked,"diagnosis");
    await db.query(`ALTER TABLE ops.audit_events ADD CONSTRAINT synthetic_failure
      CHECK (event_type <> 'private_item_read') NOT VALID`);
    const ctx = context();
    try {
      await expect(readContent(ctx, {accountId:seeded.linked,inspectionId:scope.id})).rejects.toMatchObject({status:503});
      expect((await db.query("SELECT id FROM ops.audit_events WHERE request_id=$1", [ctx.requestId])).rowCount).toBe(0);
    } finally {
      await db.query("ALTER TABLE ops.audit_events DROP CONSTRAINT synthetic_failure");
      await closeInspection(context(),scope.id);
    }
  });

  it("does not return an avatar after guest visibility changes during storage I/O", async () => {
    const mediaId = randomUUID(), accountId = seeded.linked;
    const bytes = Buffer.from("89504e470d0a1a0a","hex");
    const digest = createHash("sha256").update(bytes).digest();
    await db.query(`INSERT INTO public.media_assets (id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES ($1,$2,'profile','ready','image/png',8,$3,now())`, [mediaId,accountId,digest]);
    await db.query(`INSERT INTO public.media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      VALUES ($1,'original','local',$2,'image/png',8,$3)`,[mediaId,"local/"+accountId+"/"+mediaId,digest]);
    await db.query("INSERT INTO public.profile_media(account_id,slot,media_id) VALUES($1,'profile',$2)",[accountId,mediaId]);
    configureRecordReads({publicOrigin:origin,privateInspection:true,media:{environment:"local",async get(){
      await db.query("UPDATE public.creator_accounts SET public_profile=false WHERE id=$1",[accountId]);
      return bytes;
    }}});
    try {
      const found=await lookup(context(),{query:"@river-club"});
      expect(found.accounts.items[0].avatarId).toBe(mediaId);
      expect(found.users.items[0].avatarId).toBe(mediaId);
      await expect(readAvatar(context(),{accountId,mediaId})).rejects.toMatchObject({status:404});
      expect(JSON.stringify(await lookup(context(),{query:"@river-club"}))).not.toContain(mediaId);
    } finally {
      await db.query("UPDATE public.creator_accounts SET public_profile=true WHERE id=$1",[accountId]);
      configureRecordReads({publicOrigin:origin,privateInspection:true});
    }
  });

  it("keeps public preview independent, resolves the eligible parent and rejects stale revisions", async () => {
    const scope = await openInspection(context(),seeded.linked,"support");
    const hidden = await publicView(context(),{type:"list",id:draft,version:"1"});
    expect(hidden).toMatchObject({guestVisible:false,url:null,qrUrl:null,preview:null});
    expect(JSON.stringify(hidden)).not.toMatch(/Confidential draft|private-slug/);
    await expect(readPrivateProfile(context(),scope.id)).rejects.toMatchObject({status:403});
    const book = await publicView(context(),{type:"recommendation",id:item,version:"1"});
    expect(book).toMatchObject({url:origin+"/river-club/books/leisure-reads",eligibleParents:[list],guestVisible:true});
    expect(book.checks.find(check=>check.key==="sample")?.result).toBe("passed");
    expect((await publicView(context(),{type:"guide",id:guide,version:"1"})).qrUrl)
      .toBe(origin+"/river-club/guides/short-stay?utm_source=qr_code_scan&utm_medium=qr_code");
    await expect(publicView(context(),{type:"list",id:list,version:"2"})).rejects.toMatchObject({status:409});
    expect((await db.query("SELECT count(*)::int n FROM public.analytics_events")).rows[0].n).toBe(0);
    expect((await db.query("SELECT count(*)::int n FROM public.sample_seeding_receipts")).rows[0].n).toBe(0);
  });

  it("one login with two memberships exposes both records without granting a second binding", async () => {
    const second = randomUUID();
    await db.query(`INSERT INTO public.creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile)
      VALUES ($1,'river-studio','River Studio','Creator','complete',false)`,[second]);
    await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)",[second,seeded.creator]);
    const user = await readRecord(context(),"user",seeded.creator);
    expect(user.id).toBe(seeded.creator);
    expect(new Set(user.accounts.map(a=>a.id))).toEqual(new Set([seeded.linked,second]));
    expect((await db.query("SELECT account_id FROM public.initial_account_bindings WHERE user_id=$1",[user.id])).rows)
      .toEqual([{account_id:seeded.linked}]);
    for(const account of user.accounts) {
      expect(await readRecord(context(),"account",account.id)).toMatchObject({managerState:"conflict",manager:null});
    }
  });

  it("keeps every real category navigable without exposing its private draft", async () => {
    const owner = randomUUID();
    const categories = ["places","guides","movies","books","games","apps","products","people"] as const;
    await db.query(`INSERT INTO public.creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile)
      VALUES($1,'eight-categories','Eight categories','Creator','complete',true)`,[owner]);
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[owner]);
    const fixtures = [];
    for (const [position,category] of categories.entries()) {
      const visible = randomUUID(), hidden = randomUUID();
      const type = category==="guides" ? "guide" : "list";
      await db.query(`INSERT INTO public.account_category_settings(account_id,category,is_public,display_order)
        VALUES($1,$2,true,$3)`,[owner,category,position]);
      await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
        VALUES($1,$3,$4,'Visible '||$4,$4||'-public',0,'public','published'),
          ($2,$3,$4,'Confidential '||$4,$4||'-private',1,'private','draft')`,[visible,hidden,owner,category]);
      if (type==="guide") await db.query(`INSERT INTO public.guide_collection_details(collection_id,account_id)
        VALUES($1,$3),($2,$3)`,[visible,hidden,owner]);
      fixtures.push({category,type,visible,hidden} as const);
    }
    const profile = await readRecord(context(),"account",owner);
    expect(profile.categoryCounts).toEqual(Object.fromEntries(categories.map(category=>[category,1])));
    for (const {category,type,visible,hidden} of fixtures) {
      const page = await readContent(context(),{accountId:owner,category,type,sort:"title",direction:"asc"});
      expect(page.items.map(item=>item.id),category).toEqual([visible]);
      const detail = await readDetail(context(),{accountId:owner,type,id:visible,version:page.items[0].version});
      expect(detail).toMatchObject({id:visible,category,type,guestVisible:true});
      await expect(readDetail(context(),{accountId:owner,type,id:hidden,version:"1"}))
        .rejects.toMatchObject({status:404});
    }
  });

  it("counts a shared recommendation once and keeps a standalone recommendation inspection-only", async () => {
    const accountId = seeded.linked;
    const secondList = randomUUID(), looseBook = randomUUID(), looseEntity = randomUUID();
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($1,$2,'books','Second public list','second-public-list',2,'public','published')`, [secondList,accountId]);
    await db.query(`INSERT INTO public.collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0)`, [secondList,accountId,item]);
    await db.query("INSERT INTO public.entities(id,kind,title,origin) VALUES($1,'book','Unfiled book','manual')", [looseEntity]);
    await db.query(`INSERT INTO public.recommendations(id,account_id,entity_id,category,publication_state)
      VALUES ($1,$2,$3,'books','published')`, [looseBook,accountId,looseEntity]);

    const filter = {accountId,category:"books",type:"recommendation"} as const;
    expect((await readRecord(context(),"account",accountId)).categoryCounts).toMatchObject({books:3,guides:1});
    const publicRows = await readContent(context(),filter);
    expect(publicRows.items.map(row=>row.id)).toEqual([item]);
    expect((await readContent(context(),{...filter,standalone:true})).items).toEqual([]);
    for (const parentId of [list,secondList]) {
      const children = await readContent(context(),{...filter,parentId});
      expect(children.items).toMatchObject([{id:item,version:publicRows.items[0].version,size:2}]);
    }
    const itemTarget = {accountId,id:item,type:"recommendation",version:publicRows.items[0].version} as const;
    const publicDetail = await readDetail(context(),itemTarget);
    const publicParents = [list,secondList].sort();
    expect(publicDetail.parents.map(parent=>parent.id)).toEqual(publicParents);
    await expect(readDetail(context(),{...itemTarget,version:"999"})).rejects.toMatchObject({status:409});
    const expectedPath = publicParents[0]===list ? "leisure-reads" : "second-public-list";
    const url = origin + "/river-club/books/" + expectedPath;
    expect(await publicView(context(),{id:item,type:"recommendation",version:itemTarget.version})).toMatchObject({
      guestVisible:true,eligibleParents:publicParents,url,
      qrUrl:url+"?utm_source=qr_code_scan&utm_medium=qr_code",
    });

    const {id:inspectionId} = await openInspection(context(),accountId,"support");
    try {
      const scoped = await readContent(context(),{...filter,inspectionId,standalone:true});
      expect(scoped.categoryCounts).toMatchObject({books:5,guides:1});
      expect(scoped.items).toMatchObject([{id:looseBook,version:"1",guestVisible:false}]);
      const target = {accountId,id:looseBook,type:"recommendation",version:scoped.items[0].version} as const;
      const privateRead = context();
      expect(await readDetail(privateRead,{...target,inspectionId})).toMatchObject({id:looseBook,parents:[]});
      expect((await db.query(`SELECT target_ref FROM ops.audit_events
        WHERE event_type='private_item_read' AND request_id=$1`,[privateRead.requestId])).rows)
        .toEqual([{target_ref:looseBook}]);
      await expect(readDetail(context(),target)).rejects.toMatchObject({status:404});
      expect(await publicView(context(),{id:looseBook,type:"recommendation",version:target.version})).toMatchObject({guestVisible:false,url:null,qrUrl:null,preview:null});
    } finally {
      await closeInspection(context(),inspectionId);
    }
    await expect(readContent(context(),{...filter,inspectionId,standalone:true})).rejects.toMatchObject({status:403});
  });

  it("binds stable paging across equal dates to the query, sort and direction", async () => {
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state,updated_at)
      SELECT gen_random_uuid(),$1,'books','Equal date ' || n,'equal-date-' || n,10+n,'public','published','2026-12-13T00:00:00Z'
      FROM generate_series(1,27) n`, [seeded.linked]);
    const filters = {accountId:seeded.linked, category:"books", type:"list", query:"Equal date", sort:"updated", direction:"asc"} as const;
    const first = await readContent(context(),filters);
    expect(first.items).toHaveLength(25);
    expect(first.next).toBeTruthy();
    const next = await readContent(context(),{...filters,cursor:first.next!});
    expect(next.items).toHaveLength(2);
    await expect(readContent(context(),{...filters,cursor:first.next!.replace(/^25/,"50")}))
      .rejects.toMatchObject({status:422});
    const ids = [...first.items,...next.items].map(row=>row.id);
    expect(ids).toEqual([...new Set(ids)].sort());
    await expect(readContent(context(),{...filters,cursor:first.next!,direction:"desc"})).rejects.toMatchObject({status:422});
    await expect(readContent(context(),{...filters,cursor:first.next!,query:"Other date"})).rejects.toMatchObject({status:422});
    const title = await readContent(context(),{...filters,sort:"title",direction:"desc"});
    expect(title.items[0]?.title).toBe("Equal date 9");
  });
});
