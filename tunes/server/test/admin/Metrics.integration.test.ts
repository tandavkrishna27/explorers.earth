import { randomBytes, randomUUID } from "node:crypto";
import pg, { type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdminContext } from "../../admin/context";
import { createAdminPool } from "../../admin/db";
import { trafficReport } from "../../admin/metrics/traffic";
import { analytics, geography, operations, today } from "../../admin/metrics";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionAdminRoles } from "../../db/adminRoles";
import { ExplorersAccountRepository } from "../../repositories/explorersAccountRepository";
import { ExplorersRecommendationRepository } from "../../repositories/explorersRecommendationRepository";
import { categoryKeys } from "../../../shared/explorersContract";
import { seedAdminScenario } from "./fixtures";

const database = "metrics_" + process.pid;
let cluster: pg.Pool, owner: pg.Pool, reader: pg.Pool, creator: pg.Pool;
let seed: Awaited<ReturnType<typeof seedAdminScenario>>;
let instant: Date;
let created = false;
const runtime = "metrics_fixture_" + process.pid;
let runtimeCreated = false;
function context(tokenDigest = seed.founder.tokenDigest) {
  return createAdminContext(reader, {...seed.founder, tokenDigest, now: instant,
    requestId: randomUUID(), signal: new AbortController().signal});
}

async function seedLaterHandover(db: PoolClient) {
  const accountId = randomUUID(), sourceRef = randomUUID();
  const userId = "synthetic-handover-" + randomUUID();
  const created = "2020-01-01T12:00:00Z", claimed = "2020-01-04T12:00:00Z";
  await db.query(`INSERT INTO public.auth_user(id,name,email,email_verified,created_at,updated_at)
    VALUES ($1,'Synthetic claimant',$2,true,$3,$3)`, [userId,userId+"@example.invalid",created]);
  await db.query("INSERT INTO public.creator_accounts(id,created_at,updated_at) VALUES ($1,$2,$2)",
    [accountId,created]);

  // The report needs historical provenance. Its synthetic founder receipts
  // still pass the live proof and session checks in this rollback transaction.
  const { grantId, sessionId } = seed.founder;
  let token = seed.founder.tokenDigest;
  let generation = 1;
  let prior: { id: string; kind: string; revision: string; at: string } | undefined;
  const history = [
    ["create_draft","1",created],
    ["review_unclaimed","2","2020-01-02T12:00:00Z"],
    ["publish_unclaimed","3","2020-01-03T12:00:00Z"],
  ] as const;
  for (const [kind, revision, at] of history) {
    const actionId = randomUUID(), previewId = randomUUID(), attemptId = randomUUID();
    const authority = "synthetic-" + actionId;
    await db.query(`INSERT INTO ops.actions
      (id,actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,
       request_digest,preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,
       target_type,target_id,subject_uuid,expected_target_version)
      VALUES ($1,$2,1,$3,$4,gen_random_uuid(),1,sha256('fixture'),'fixture',$5,'fixture',$6,
        now()+interval '5 minutes','account',$7::uuid::text,$7,$8)`,
      [actionId,grantId,sessionId,generation,kind,previewId,accountId,prior?.revision ?? "0"]);
    await db.query(`INSERT INTO ops.auth_attempts
      (id,grant_id,grant_version,session_id,session_generation,purpose,action_id,bound_action_type,
       bound_target_id,bound_preview_id,state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,expires_at)
      VALUES ($1,$2,1,$3,$4,'reauthenticate',$5,$6,$7,$8,$9,
        sha256('nonce'),sha256('browser'),'fixture',now()+interval '5 minutes')`,
      [attemptId,grantId,sessionId,generation,actionId,kind,accountId,previewId,randomBytes(32)]);
    await db.query(`UPDATE ops.auth_attempts SET consumed_at=clock_timestamp(),verifier_ciphertext=NULL
      WHERE id=$1`, [attemptId]);
    await db.query(`INSERT INTO ops.audit_events
      (id,environment,actor,actor_grant_id,request_id,event_type,reason_code,outcome_code,occurred_at)
      VALUES ($1,'test','founder',$2,gen_random_uuid(),'google_verification','identity_verified','allowed',clock_timestamp())`,
      [attemptId,grantId]);
    const nextToken = randomBytes(32);
    const proof = await db.query<{ issued: boolean }>(`SELECT ops.issue_admin_session(
      'test',$1,$2,1,'reauthenticate',$3,$4,$5,NULL,NULL,$6,$7,$8,NULL,NULL,gen_random_uuid()) AS issued`,
      [attemptId,grantId,sessionId,generation,token,actionId,previewId,nextToken]);
    expect(proof.rows[0]?.issued).toBe(true);
    token = nextToken;
    generation++;
    await db.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=clock_timestamp()
      WHERE id=$1`, [actionId]);
    await db.query(`UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),
      preview_ciphertext=NULL,authority_receipt_ref=$2,outcome_code='fixture' WHERE id=$1`, [actionId,authority]);
    const publication = kind === "publish_unclaimed";
    const id = randomUUID();
    await db.query(`INSERT INTO ops.profile_provenance
      (id,account_id,event_type,action_id,authority_receipt_ref,source_kind,source_ref,purpose_code,
       profile_revision,occurred_at,prior_id,prior_event_type,prior_revision,prior_at,reviewed_source_ref,publication_id)
      VALUES ($1,$2,$3,$4,$5,'public_source',$6,'fixture',$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id,accountId,kind,actionId,authority,sourceRef,revision,at,prior?.id,prior?.kind,
        prior?.revision,prior?.at,publication ? sourceRef : null,publication ? randomUUID() : null]);
    prior = { id, kind, revision, at };
  }
  await db.query("INSERT INTO public.account_memberships(account_id,user_id,created_at) VALUES ($1,$2,$3)",
    [accountId,userId,claimed]);
  const publication = prior!;
  await db.query(`INSERT INTO ops.profile_provenance
    (account_id,event_type,authority_receipt_ref,source_kind,source_ref,purpose_code,
     profile_revision,occurred_at,prior_id,prior_event_type,prior_revision,prior_at,claim_ref)
    VALUES ($1,'claim_completed',$2,'claim',$3,'fixture','4',$4,$5,$6,$7,$8,gen_random_uuid())`,
    [accountId,"synthetic-claim-"+accountId,randomUUID(),claimed,
      publication.id,publication.kind,publication.revision,publication.at]);
}


async function publicationAccount(category: "books" | "guides" | "games", guest = true, browse = true) {
  const id = randomUUID();
  const handle = "first-guest-" + id.slice(0,8);
  await owner.query(`INSERT INTO public.creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile)
    VALUES ($1,$2,'First guest publication','Personal','complete',$3)`,[id,handle,guest]);
  await owner.query("INSERT INTO public.account_presentation(account_id) VALUES ($1)",[id]);
  await owner.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)",[id,seed.emptySignup.userId]);
  await owner.query(`INSERT INTO public.account_category_settings(account_id,category,is_public,display_order)
    SELECT $1,key,key=$2 AND $3,position-1 FROM unnest($4::text[]) WITH ORDINALITY AS source(key,position)`,
    [id,category,browse,categoryKeys]);
  return id;
}

async function publicationTime(accountId: string) {
  const result = await owner.query<{occurred_at:Date}>(
    "SELECT occurred_at FROM ops.creator_milestones WHERE account_id=$1 AND milestone='first_publication'",[accountId]);
  return result.rows[0]?.occurred_at ?? null;
}

describe.sequential("M1–M5 restricted reports", () => {
  beforeAll(async () => {
    const url = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
    cluster = new pg.Pool({connectionString:url.href,max:1});
    await cluster.query("CREATE DATABASE " + database);
    url.pathname = "/" + database;
    owner = new pg.Pool({connectionString:url.href,max:2});
    await migrateMusicDatabase(owner);
    const runtimePassword = randomBytes(32).toString("base64url");
    await provisionMusicRuntimeLogin(owner,{loginRole:runtime,password:runtimePassword});
    const creatorUrl = new URL(url);
    creatorUrl.username=runtime;
    creatorUrl.password=runtimePassword;
    creator=new pg.Pool({connectionString:creatorUrl.href,max:1});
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
  it("counts a later handover on its own day", async () => {
    const db = await owner.connect();
    try {
      await db.query("BEGIN");
      await seedLaterHandover(db);
      await db.query("SET CONSTRAINTS ALL IMMEDIATE");
      const read = async (from: string, to: string) => (await db.query<{
        day: { users: number; accounts: number; handovers: number; seededCreated: number };
      }>("SELECT ops.report_growth($1,$2,$2) AS day", [from,to])).rows[0].day;
      const origin = await read("2020-01-01T00:00:00Z","2020-01-02T00:00:00Z");
      expect(origin).toMatchObject({users:1,accounts:1,seededCreated:1,handovers:0});
      const day = await read("2020-01-04T00:00:00Z","2020-01-05T00:00:00Z");
      expect([day.users,day.accounts,day.handovers]).toEqual([0,0,1]);
    } finally {
      await db.query("ROLLBACK").finally(() => db.release());
    }
  });
  afterAll(async () => {
    await Promise.all([reader?.end(), owner?.end(), creator?.end()]);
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
  it("scopes the same accepted traffic to a target, account, QR tags and country", async () => {
    const profile = { range: "7", target: "profile" } as const;
    const date = new Date(Date.UTC(instant.getUTCFullYear(),instant.getUTCMonth(),instant.getUTCDate()-1));
    await owner.query(`INSERT INTO public.analytics_events
      (account_id,client_event_id,event_type,page,category,collection_id,occurred_at,canonical_path,utm,country_code,consent_version)
      SELECT $1::uuid,'traffic-profile-'||n,'view','public-profile',NULL,NULL,$2::timestamptz,'/private-marker',
        CASE WHEN n<=5 THEN '{"utm_source":"qr_code_scan","utm_medium":"qr_code"}'::jsonb
          WHEN n=6 THEN '{"utm_source":"qr_code_scan"}'::jsonb ELSE '{}'::jsonb END,
        CASE WHEN n<=5 THEN 'IN' ELSE 'JP' END,
        CASE WHEN n<=5 THEN 'explorers-anonymous-v1' ELSE 'explorers-analytics-v1' END
      FROM generate_series(1,10) n
      UNION ALL
      SELECT $1::uuid,'traffic-list-'||n,'view','public-books','books',
        (SELECT id FROM public.collections WHERE account_id=$1 AND slug='collection-1'),
        $2::timestamptz,'/private-marker','{}'::jsonb,'GB','explorers-analytics-v1' FROM generate_series(1,5) n`,[seed.linked,date]);
    try {
      const scoped = await trafficReport(context(),profile,seed.linked);
      expect(scoped).toMatchObject({status:"available",account:seed.linked,views:10,qr:5,clicks:0});
      expect(scoped.groups).toEqual(expect.arrayContaining([
        {dimension:"target",name:"profile",count:10},
        {dimension:"basis",name:"anonymous",count:5},
        {dimension:"basis",name:"consented",count:5},
      ]));
      const global = await trafficReport(context(),profile);
      expect(global.accounts).toEqual([expect.objectContaining({id:seed.linked,count:10})]);
      const day = date.toISOString().slice(0,10);
      const filters = {...profile,range:"custom",from:day,through:day};
      expect(await trafficReport(context(),{...filters,mode:"qr"},seed.linked)).toMatchObject({
        views:5,qr:5,clicks:null,daily:[{day,views:5,qr:5}],
      });
      const geo = await trafficReport(context(),{...filters,mode:"geo_qr"},seed.linked);
      expect(geo).toMatchObject({views:5,known:5,comparable:10,groups:[{dimension:"country",name:"IN",count:5}]});
      expect(JSON.stringify(geo)).not.toMatch(/private-marker|traffic-profile|canonical_path|consent_version/);
      expect(await trafficReport(context(),{range:"7",target:"list",category:"books"},seed.linked)).toMatchObject({views:5,qr:0});
      expect(await trafficReport(context(),{range:"7",target:"guide",category:"guides"},seed.linked)).toMatchObject({views:0});
      expect(await trafficReport(context(),{range:"7",target:"category",category:"guides"},seed.linked)).toMatchObject({views:20});
      expect(await trafficReport(context(),{...profile,source:"direct"},seed.linked)).toMatchObject({views:null});
      expect(await trafficReport(context(),{range:"custom",from:"2020-01-01",through:"2020-01-01"},seed.linked))
        .toMatchObject({status:"outside"});
      await expect(trafficReport(context(),{mode:"qr",source:"direct"})).rejects.toMatchObject({status:400});
      await expect(trafficReport(context(),{accountId:seed.linked})).rejects.toMatchObject({status:400});
      await expect(trafficReport(context(),{},randomUUID())).rejects.toMatchObject({status:403});
      await expect(trafficReport(context(Buffer.alloc(32,6)),{},seed.linked)).rejects.toMatchObject({status:403});
      await expect(reader.query("SELECT account_id FROM public.analytics_events")).rejects.toMatchObject({code:"42501"});
      await owner.query("UPDATE public.creator_accounts SET public_profile=false WHERE id=$1",[seed.linked]);
      await expect(trafficReport(context(),{},seed.linked)).rejects.toMatchObject({status:403});
      expect((await trafficReport(context(),profile)).accounts).toEqual([]);
    } finally {
      await owner.query("UPDATE public.creator_accounts SET public_profile=true WHERE id=$1",[seed.linked]);
      await owner.query("DELETE FROM public.analytics_events WHERE client_event_id LIKE 'traffic-%'");
    }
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
  it("captures the first committed owner setup and original recommendation through the runtime login", async () => {
    const accountId = randomUUID(), historic = randomUUID(), listId = randomUUID(), sampleList = randomUUID(), entity = randomUUID();
    const handle = "activation-" + accountId.slice(0,8);
    await owner.query("INSERT INTO public.creator_accounts(id) VALUES ($1),($2)",[accountId,historic]);
    await owner.query("INSERT INTO public.account_presentation(account_id) VALUES ($1)",[accountId]);
    await owner.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)",[accountId,seed.emptySignup.userId]);
    await owner.query("INSERT INTO public.entities(id,kind,title,origin) VALUES ($1,'book','Activation example','manual')",[entity]);
    await owner.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,is_sample)
      VALUES ($1,$3,'books','Original','original',0,'private',false),($2,$3,'books','Sample','sample',1,'private',true)`,
      [listId,sampleList,accountId]);
    const profile = new ExplorersAccountRepository(creator);
    const recommendations = new ExplorersRecommendationRepository(creator);
    const facts = () => owner.query<{milestone:string;occurred_at:Date;coverage_start:Date;observed_at:Date}>(
      "SELECT milestone,occurred_at,coverage_start,observed_at FROM ops.creator_milestones WHERE account_id=$1 ORDER BY milestone",[accountId]);
    const setup = {onboardingStatus:"complete",handle,displayName:"Activation fixture",accountType:"Personal"} as const;
    await expect(profile.update(accountId,{...setup,profileImageId:randomUUID()},1)).rejects.toThrow();
    expect((await facts()).rows).toEqual([]);

    const session = await creator.connect();
    try {
      await session.query("BEGIN");
      await session.query(`UPDATE public.creator_accounts SET onboarding_status='complete',account_type='Personal',
        display_name='Rolled back setup',handle=$2 WHERE id=$1`,[accountId,handle]);
      await session.query("SET CONSTRAINTS ALL IMMEDIATE");
    } finally {
      await session.query("ROLLBACK").finally(()=>session.release());
    }
    expect((await facts()).rows).toEqual([]);
    expect((await profile.get(accountId)).onboardingStatus).toBe("incomplete");
    const completed = await profile.update(accountId,setup,1);
    const setupFacts = (await facts()).rows;
    expect(setupFacts.map(row=>row.milestone)).toEqual(["onboarding_complete"]);
    await profile.update(accountId,setup,completed.revision);
    expect((await facts()).rows).toEqual(setupFacts);

    const shared = {entityId:entity,category:"books",expectedCollectionRevision:1} as const;
    await recommendations.createRecommendation(accountId,{...shared,collectionId:sampleList},randomUUID());
    expect((await facts()).rows).toEqual(setupFacts);
    await recommendations.createRecommendation(accountId,{...shared,collectionId:listId,isSample:true},randomUUID());
    expect((await facts()).rows).toEqual(setupFacts);
    const original = {...shared,expectedCollectionRevision:2,collectionId:listId};
    await expect(recommendations.createRecommendation(accountId,{...original,mediaIds:[randomUUID()]},randomUUID())).rejects.toThrow();
    expect((await facts()).rows).toEqual(setupFacts);
    const request = randomUUID();
    const first = await recommendations.createRecommendation(accountId,original,request);
    const replay = await recommendations.createRecommendation(accountId,original,request);
    expect(replay.id).toBe(first.id);

    const accepted = (await facts()).rows;
    expect(accepted.map(row=>row.milestone)).toEqual(["first_original_save","onboarding_complete"]);
    for(const row of accepted) {
      expect(row.coverage_start.valueOf()).toBeLessThanOrEqual(row.occurred_at.valueOf());
      expect(row.observed_at).toEqual(row.occurred_at);
    }

    const historicItem = randomUUID(), historicList = randomUUID();
    await owner.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)",[historic,seed.emptySignup.userId]);
    await owner.query(`UPDATE public.creator_accounts SET onboarding_status='complete',account_type='Personal',
      display_name='Historical profile',handle=$2 WHERE id=$1`,[historic,"history-"+historic.slice(0,8)]);
    await owner.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility)
      VALUES ($1,$2,'books','Historical list','history',0,'private')`,[historicList,historic]);
    await owner.query(`WITH imported AS (
      INSERT INTO public.recommendations(id,account_id,category,entity_id)
      VALUES ($1,$2,'books',$3) RETURNING id,account_id,category
    ) INSERT INTO public.collection_items(collection_id,recommendation_id,account_id,category,display_order)
      SELECT $4,id,account_id,category,0 FROM imported`,[historicItem,historic,entity,historicList]);
    await creator.query("UPDATE public.creator_accounts SET onboarding_status=onboarding_status WHERE id=$1",[historic]);
    await creator.query("UPDATE public.recommendations SET updated_at=now() WHERE id=$1",[historicItem]);
    expect((await owner.query("SELECT 1 FROM ops.creator_milestones WHERE account_id=$1",[historic])).rowCount).toBe(0);
    await expect(creator.query("SELECT 1 FROM ops.creator_milestones LIMIT 1")).rejects.toMatchObject({code:"42501"});
    await expect(creator.query("SELECT ops.capture_creator_activation()")).rejects.toMatchObject({code:"42501"});
    await expect(reader.query("SELECT ops.capture_creator_activation()")).rejects.toMatchObject({code:"42501"});
  });

  it("records an original recommendation's save and guest publication in the owning command order", async () => {
    const account = await publicationAccount("books");
    const book = randomUUID(), list = randomUUID();
    await owner.query("INSERT INTO public.entities(id,kind,title,origin) VALUES ($1,'book','An original recommendation','manual')",[book]);
    await owner.query(`INSERT INTO public.collections(id,account_id,category,title,slug,visibility,publication_state,display_order)
      VALUES ($1,$2,'books','Historical public list','historical-list','public','published',0)`,[list,account]);
    const repository = new ExplorersRecommendationRepository(creator);
    const input = {entityId:book,category:"books",collectionId:list,expectedCollectionRevision:1,publicationState:"published"} as const;
    const key = randomUUID();
    const published = await repository.createRecommendation(account,input,key);
    const first = await publicationTime(account);
    expect(first).toBeInstanceOf(Date);
    expect((await repository.createRecommendation(account,input,key)).id).toBe(published.id);
    expect(await publicationTime(account)).toEqual(first);
    const {rows:[save]} = await owner.query<{occurred_at:Date}>(
      "SELECT occurred_at FROM ops.creator_milestones WHERE account_id=$1 AND milestone='first_original_save'",[account]);
    expect(save.occurred_at.valueOf()).toBeLessThanOrEqual(first!.valueOf());
  });

  it("records original content only after both the profile and category open to visitors", async () => {
    const account = await publicationAccount("books",false,false);
    const repository = new ExplorersRecommendationRepository(creator);
    const authored = await repository.createCollection(account,
      {category:"books",title:"Waiting for both gates",slug:"waiting",visibility:"public",publicationState:"published"},randomUUID());
    expect((await owner.query("SELECT 1 FROM public.guest_collections WHERE id=$1",[authored.id])).rowCount).toBe(0);
    expect(await publicationTime(account)).toBeNull();
    const profiles = new ExplorersAccountRepository(creator);
    const visibleProfile = await profiles.update(account,{publicProfile:true},1);
    expect(await publicationTime(account)).toBeNull();
    await profiles.update(account,
      {categories:visibleProfile.categories.map(category=>({...category,isPublic:category.category==="books"}))},
      visibleProfile.revision);
    expect((await owner.query("SELECT 1 FROM public.guest_collections WHERE id=$1",[authored.id])).rowCount).toBe(1);
    expect(await publicationTime(account)).toBeInstanceOf(Date);
  });

  it("credits attachment of an original recommendation to an already public Games list", async () => {
    const account = await publicationAccount("games");
    const game = randomUUID(), hidden = randomUUID(), visible = randomUUID();
    await owner.query("INSERT INTO public.entities(id,kind,title,origin) VALUES ($1,'game','Original game recommendation','manual')",[game]);
    await owner.query(`INSERT INTO public.collections(id,account_id,category,title,slug,visibility,publication_state,display_order)
      VALUES ($1,$3,'games','Private historical list','private-history','private','published',0),
        ($2,$3,'games','Public historical list','public-history','public','published',1)`,[hidden,visible,account]);
    const recommendations = new ExplorersRecommendationRepository(creator);
    const item = await recommendations.createRecommendation(account,
      {entityId:game,category:"games",collectionId:hidden,expectedCollectionRevision:1,publicationState:"published"},randomUUID());
    expect(await publicationTime(account)).toBeNull();
    const key = randomUUID();
    const versions = {expectedCollectionRevision:1,expectedRecommendationRevision:item.revision};
    await recommendations.writeGameMembership(account,visible,item.id,versions,key,true);
    const first = await publicationTime(account);
    expect(first).toBeInstanceOf(Date);
    await recommendations.writeGameMembership(account,visible,item.id,versions,key,true);
    expect(await publicationTime(account)).toEqual(first);
  });

  it("ignores admin publication, re-exposure in one transaction, and former samples", async () => {
    const account = await publicationAccount("books");
    const repository = new ExplorersRecommendationRepository(creator);
    const created = await repository.createCollection(account,{category:"books",title:"Operator published",slug:"operator-published"},randomUUID());
    await owner.query("UPDATE public.collections SET visibility='public',publication_state='published' WHERE id=$1",[created.id]);
    const tx = await creator.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("UPDATE public.collections SET publication_state='draft' WHERE id=$1",[created.id]);
      await tx.query("UPDATE public.collections SET publication_state='published' WHERE id=$1",[created.id]);
      await tx.query("COMMIT");
    } finally {
      await tx.query("ROLLBACK").finally(()=>tx.release());
    }
    expect(await publicationTime(account)).toBeNull();

    const sample = await repository.createCollection(account,{category:"books",title:"Starter collection",slug:"starter",isSample:true},randomUUID());
    await creator.query("UPDATE public.collections SET is_sample=false WHERE id=$1",[sample.id]);
    await creator.query("UPDATE public.collections SET visibility='public',publication_state='published' WHERE id=$1",[sample.id]);
    expect(await publicationTime(account)).toBeNull();

    await repository.createCollection(account,
      {category:"books",title:"New owner publication",slug:"new-owner-publication",visibility:"public",publicationState:"published"},randomUUID());
    expect(await publicationTime(account)).toBeInstanceOf(Date);
  });

  it("records restored guest visibility and rolls back publication with its source transaction", async () => {
    const account = await publicationAccount("guides");
    const candidate = randomUUID();
    const tx = await creator.connect();
    try {
      await tx.query("BEGIN");
      await tx.query(`INSERT INTO public.collections(id,account_id,category,title,slug,visibility,publication_state,display_order)
        VALUES ($1,$2,'guides','Aborted guide','aborted','public','published',0)`,[candidate,account]);
      await tx.query("SET CONSTRAINTS ALL IMMEDIATE");
    } finally {
      await tx.query("ROLLBACK").finally(()=>tx.release());
    }
    expect((await owner.query("SELECT 1 FROM public.collections WHERE id=$1",[candidate])).rowCount).toBe(0);
    expect(await publicationTime(account)).toBeNull();

    const repository = new ExplorersRecommendationRepository(creator);
    const guide = await repository.createCollection(account,{category:"guides",title:"Restored guide",slug:"restored-guide"},randomUUID());
    await owner.query(`UPDATE public.collections SET visibility='public',publication_state='published',archived_at=clock_timestamp()
      WHERE id=$1`,[guide.id]);
    expect(await publicationTime(account)).toBeNull();
    await repository.restoreCollection(account,guide.id,guide.revision,undefined,randomUUID());
    expect(await publicationTime(account)).toBeInstanceOf(Date);
  });

});
