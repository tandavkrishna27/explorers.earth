import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdminContext } from "../../admin/context";
import { createAdminPool } from "../../admin/db";
import { analytics, geography, operations, today } from "../../admin/metrics";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionAdminRoles } from "../../db/adminRoles";
import { seedAdminScenario } from "./fixtures";

const database = "metrics_" + process.pid;
let cluster: pg.Pool, owner: pg.Pool, reader: pg.Pool;
let seed: Awaited<ReturnType<typeof seedAdminScenario>>;
let instant: Date;
let created = false;
const runtime = "metrics_fixture_" + process.pid;
let runtimeCreated = false;
function context(tokenDigest = seed.founder.tokenDigest) {
  return createAdminContext(reader, {...seed.founder, tokenDigest, now: instant,
    requestId: randomUUID(), signal: new AbortController().signal});
}

describe.sequential("M1–M5 restricted reports", () => {
  beforeAll(async () => {
    const url = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
    cluster = new pg.Pool({connectionString:url.href,max:1});
    await cluster.query("CREATE DATABASE " + database);
    url.pathname = "/" + database;
    owner = new pg.Pool({connectionString:url.href,max:2});
    await migrateMusicDatabase(owner);
    await provisionMusicRuntimeLogin(owner,{loginRole:runtime,password:randomBytes(32).toString("base64url")});
    runtimeCreated = true;
    const db = await owner.connect();
    try {
      await provisionAdminRoles(db);
      const secret = randomBytes(24).toString("hex");
      await db.query("CREATE ROLE ops_reader_login LOGIN INHERIT PASSWORD '" + secret + "'");
      created = true;
      await db.query("GRANT ops_reader TO ops_reader_login");
      url.username = "ops_reader_login";
      url.password = secret;
      reader = createAdminPool(url.href,"interactive");
      seed = await seedAdminScenario(db, () => new Date(Date.now()-1200));
      instant = new Date();
      const start = new Date(instant);
      start.setUTCHours(0,0,0,0);
      const prev = new Date(start.valueOf() - 86_400_000);
      await db.query(`INSERT INTO public.analytics_events
        (account_id, client_event_id,event_type,page,category,occurred_at,canonical_path,utm,country_code,consent_version)
        SELECT $1,'same-key-'||n, CASE WHEN n=21 THEN 'click' WHEN n=22 THEN 'interaction' ELSE 'view' END,
          'public-guides','guides',CASE WHEN n=23 THEN $3::timestamptz ELSE $2::timestamptz END,
          '/private-marker',CASE WHEN n<=5 THEN '{"utm_source":"qr_code_scan","utm_medium":"qr_code"}'::jsonb
                                WHEN n=6 THEN '{"utm_source":"qr_code_scan"}'::jsonb ELSE '{}'::jsonb END,
          CASE WHEN n<=10 THEN 'IN' WHEN n<=16 THEN 'GB' WHEN n=17 THEN 'FR' WHEN n=18 THEN 'JP' END,'v1'
        FROM generate_series(1,23) n`,[seed.linked,prev,start]);
      await db.query(`INSERT INTO public.analytics_events
        (account_id,client_event_id,event_type,page,category,occurred_at,canonical_path,consent_version)
        VALUES ($1,'same-key-1','view','public-books','books',$3,'/books','v1'),
          ($2,'same-key-1','view','public-guides','guides',$3,'/guides','v1')
        ON CONFLICT (account_id,client_event_id) DO NOTHING`, [seed.emptySignup.accountId,seed.linked,prev]);
      await db.query("INSERT INTO public.account_presentation(account_id) VALUES ($1)",[seed.linked]);
      await db.query(`INSERT INTO public.account_category_settings (account_id,category,is_public,display_order)
        VALUES ($1,'books',true,0)`,[seed.linked]);
      await db.query(`WITH e AS (INSERT INTO public.entities(kind,title,origin) VALUES ('book','Book','manual') RETURNING id),
        r AS (INSERT INTO public.recommendations(account_id,category,entity_id,publication_state)
          SELECT $1,'books',id,'published' FROM e RETURNING id),
        c AS (INSERT INTO public.collections(account_id,category,title,slug,visibility,publication_state,display_order)
          SELECT $1,'books','Collection '||n, 'collection-'||n,'public','published',n FROM generate_series(1,2)n RETURNING id)
        INSERT INTO public.collection_items(collection_id,recommendation_id,account_id,category,display_order)
        SELECT c.id,r.id,$1,'books',0 FROM r CROSS JOIN c`,[seed.linked]);
    } finally { db.release(); }
  },60_000);
  afterAll(async () => {
    await Promise.all([reader?.end(), owner?.end()]);
    if (cluster) {
      await cluster.query("DROP DATABASE IF EXISTS " + database);
      if (created) await cluster.query("DROP ROLE ops_reader_login");
      if (runtimeCreated) await cluster.query("DROP ROLE " + runtime);
      await cluster.end();
    }
  });
  it("counts visible recommendations once, views by account and paired QR tags by occurrence", async () => {
    const report = await analytics(context(), {});
    expect(report.current).toMatchObject({publicProfiles:1, lists:2, recommendations:1,views:21,qr:5,clicks:1,interactions:1});
    expect(JSON.stringify(report)).not.toMatch(/private-marker|same-key-|example.invalid/);
    expect((await analytics(context(),{category:"guides"})).current.views).toBe(20);
  });
  it("returns a reconciled, suppressed map with no private identifiers", async () => {
    const geo = await geography(context(),{layer:"views",category:"guides"});
    expect(geo).toMatchObject({known:18,total:20});
    expect(geo.rows.map(row => row.count)).toEqual([10,6,2,2]);
    expect(JSON.stringify(geo)).not.toMatch(/"FR"|"JP"|private-marker|same-key-|example.invalid/);
    expect((await geography(context(),{layer:"profiles"})).total).toBe(1);
    expect((await geography(context(),{layer:"places"})).total).toBe(0);
    expect((await geography(context(),{layer:"qr", source:"direct"})).total).toBe(5);
  });
  it("keeps unknown country codes outside known geography and preserves valid territories",async()=>{
    expect((await owner.query("SELECT ops.report_country('ZZ') AS unknown, ops.report_country('uk') AS britain, ops.report_country('AX') AS territory")).rows[0])
      .toEqual({unknown:null,britain:"GB",territory:"AX"});
  });
  it("excludes retained traffic beyond the cutoff even with a delayed cleanup job",async()=>{
    await owner.query(`INSERT INTO public.analytics_events
      (account_id,client_event_id,event_type,page,category,occurred_at,canonical_path,consent_version)
      VALUES ($1,'stale-record','view','public-guides','guides',now()-interval '367 days','/expired','v1')`,[seed.linked]);
    const result=await owner.query("SELECT FROM ops.report_events(now()-interval '368 days',now()-interval '365 days',NULL)");
    expect(result.rowCount).toBe(0);
  });
  it("excludes a now-private parent, keeping historical aggregate traffic",async () => {
    await owner.query("UPDATE public.creator_accounts SET public_profile=false WHERE id=$1", [seed.linked]);
    try {
      expect((await analytics(context(),{})).current).toMatchObject({publicProfiles:0,lists:0,recommendations:0,views:21,creators:[]});
      expect((await geography(context(),{layer:"profiles"})).total).toBe(0);
    } finally {
      await owner.query("UPDATE public.creator_accounts SET public_profile=true WHERE id=$1", [seed.linked]);
    }
  });
  it("separates unsupported work from fresh zero and rejects unverified sessions", async () => {
    expect(await today(context())).toMatchObject({support:null, pendingActions:0, dueHolds:0});
    expect(await operations(context())).toMatchObject({jobs:[], overdue:0});
    await expect(analytics(context(Buffer.alloc(32, 6)),{})).rejects.toMatchObject({status:403});
    await expect(reader.query("SELECT * FROM ops.daily_snapshots")).rejects.toMatchObject({code:"42501"});
  });
  it("keeps complete captures immutable on retries and refuses worker calls by readers", async () => {
    await expect(reader.query("SELECT ops.capture_metrics('test')")).rejects.toMatchObject({code:"42501"});
    await owner.query("SELECT ops.capture_metrics('test')");
    const snapshot = async () => (await owner.query("SELECT * FROM ops.daily_snapshots ORDER BY snapshot_day,metric")).rows;
    const first = await snapshot();
    expect(first.length).toBeGreaterThan(0);
    await owner.query("SELECT ops.capture_metrics('test')");
    expect(await snapshot()).toEqual(first);
    await expect(reader.query("SELECT ops.expire_metrics()")).rejects.toMatchObject({code:"42501"});
    await owner.query("SELECT ops.expire_metrics()");
  });
  it("redacts closed data only after expiry and skips a locked reopen or active preservation",async () => {
    async function expired() {
      const id = randomUUID();
      await owner.query(`INSERT INTO ops.tickets(id,source,type,subject_ciphertext,status,received_at,first_review_due_at,resolved_at,resolution_code)
        VALUES($1,'contact','technical','subject','resolved',now()-interval '34 days',now()-interval '33 days',now()-interval '32 days','completed')`, [id]);
      await owner.query(`INSERT INTO ops.ticket_contacts(ticket_id,reply_address_ciphertext,erase_after)
        VALUES($1,'address',now()-interval '1 day')`,[id]);
      await owner.query(`INSERT INTO ops.ticket_messages(ticket_id,source,sender,body_ciphertext,received_at,
        erase_after,opening_intent_digest,dedupe_digest,payload_digest)
        VALUES ($1,'contact','requester','body',now()-interval '34 days',now()-interval '1 day',sha256($2),sha256($2),sha256($2))`,
        [id,Buffer.from(id)]);
      return id;
    }
    const closed = await expired(), reopened = await expired(), held = await expired();
    const grant = seed.founder.grantId;
    const preservation = randomUUID();
    await owner.query(`INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_grant_id,actor_scope_digest,
      request_key,payload_digest,preservation_ref,event_type,resulting_status,review_due_at)
      VALUES ($1,2,'founder',$2,sha256('scope'),gen_random_uuid(),sha256('proof'),$3,
        'preservation_started','resolved','2050-01-01')`,[held,grant,preservation]);
    await owner.query(`UPDATE ops.tickets SET version=2,preservation_ref=$2,
        preservation_actor_grant_id=$3,preservation_started_at=now(),preservation_review_at='2050-01-01'
      WHERE id=$1`,[held,preservation,grant]);
    const pending = await owner.connect();
    try {
      await pending.query("BEGIN");
      await pending.query("UPDATE ops.tickets SET status='in_review',resolved_at=NULL,resolution_code=NULL WHERE id=$1",[reopened]);
      await owner.query("SELECT ops.expire_metrics()");
      await pending.query("COMMIT");
    } finally {
      await pending.query("ROLLBACK");
      pending.release();
    }
    await owner.query("SELECT ops.expire_metrics()");
    const read = async (id:string) => (await owner.query(`SELECT t.subject_ciphertext IS NOT NULL AS subject,
      m.body_ciphertext IS NOT NULL AS body,c.ticket_id IS NOT NULL AS contact
      FROM ops.tickets t JOIN ops.ticket_messages m ON m.ticket_id=t.id
      LEFT JOIN ops.ticket_contacts c ON c.ticket_id=t.id WHERE t.id=$1`,[id])).rows[0];
    expect(await read(closed)).toEqual({subject:false,body:false,contact:false});
    expect(await read(reopened)).toEqual({subject:true,body:true,contact:true});
    expect(await read(held)).toEqual({subject:true,body:true,contact:true});
  });
  it("retains current sessions and evidence while expiring ended runs",async () => {
    await owner.query(`INSERT INTO ops.job_runs(environment,job_key,state,started_at,finished_at)
      VALUES('test','media','succeeded',now()-interval '33 days',now()-interval '32 days'),
            ('test','media','running',now(),NULL)`);
    await owner.query("SELECT ops.expire_metrics()");
    expect((await owner.query("SELECT state FROM ops.job_runs WHERE job_key='media'")).rows).toEqual([{state:"running"}]);
    expect((await operations(context())).jobs.map(j=>j.key)).toContain("media");
  });
});
