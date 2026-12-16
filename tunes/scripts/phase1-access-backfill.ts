import type { Pool, PoolClient } from "pg";
import type { TargetRef } from "../shared/phase1/access";
import { mirrorTarget } from "../server/application/phase1/registry";

// No connection string, CLI switch or flag in production can start the rehearsal.
// The caller owns the disposable database and must explicitly select mirror mode.
const parents = {profile:"creator_accounts",collection:"collections",entity:"entities",recommendation:"recommendations"} as const;
type Kind = TargetRef["kind"];
type Options = {rehearsal?:boolean; batchSize?:number; maxBatches?:number};
const kinds = Object.keys(parents) as Kind[];

async function transaction<T>(pool:Pool,write:boolean,run:(db:PoolClient)=>Promise<T>) {
  const db=await pool.connect();
  let discard=false;
  try {
    await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL lock_timeout='3s'");
    if (write) {
      const {rows:[guard]}=await db.query(`SELECT mode='mirror' AND current_database() ~ '^music_c3_p1_[a-f0-9]{20}$'
        AS allowed FROM public.phase1_policy_state FOR SHARE`);
      if (!guard?.allowed) throw new Error("Expected an isolated Phase 1 database in mirror mode");
    }
    const value=await run(db);
    await db.query("COMMIT");
    return value;
  } catch (e) {
    await db.query("ROLLBACK").catch(()=>{discard=true;});
    throw e;
  } finally {db.release(discard);}
}

async function batch(db:PoolClient,kind:Kind,limit:number) {
  await db.query("INSERT INTO phase1_policy_progress(kind) VALUES($1) ON CONFLICT DO NOTHING",[kind]);
  const {rows:[checkpoint]}=await db.query("SELECT * FROM phase1_policy_progress WHERE kind=$1 FOR UPDATE",[kind]);
  if (checkpoint.done) return {count:0,done:true};
  // Never skip a locked row before advancing the cursor. A concurrent insert
  // behind the cursor already has a policy from its own transaction.
  const {rows}=await db.query<{id:string}>(`SELECT id FROM public.${parents[kind]}
    WHERE ($1::uuid IS NULL OR id>$1) ${kind==="collection"?"AND trip_copy IS NULL":""} ORDER BY id LIMIT $2 FOR UPDATE`,[checkpoint.last_id,limit]);
  for (const {id} of rows) {
    try { await mirrorTarget(db,{kind,id}); }
    catch(error) {
      if (!(error instanceof Error) || error.message!=="Inconsistent access policy") throw error;
      await db.query(`INSERT INTO phase1_policy_exceptions VALUES($1,$2,'policy mismatch') ON CONFLICT DO NOTHING`,[kind,id]);
    }
  }
  const done=rows.length<limit;
  await db.query("UPDATE phase1_policy_progress SET last_id=coalesce($2,last_id),done=$3 WHERE kind=$1",
    [kind,rows.at(-1)?.id ?? null,done]);
  return {count:rows.length,done};
}

// A public-path comparison alone cannot catch a draft with a wider policy.
// Audit every parent even when its batch cursor was exhausted on an earlier run.
const consistency = `
  WITH original(kind,parent_id,visible,released,sample) AS (
    SELECT 'profile',id,public_profile AND onboarding_status='complete',onboarding_status='complete',false FROM creator_accounts
    UNION ALL SELECT 'collection',id,visibility='public' AND publication_state='published',publication_state='published',is_sample FROM collections WHERE trip_copy IS NULL
    UNION ALL SELECT 'recommendation',id,publication_state='published',publication_state='published',is_sample FROM recommendations
    UNION ALL SELECT 'entity',id,false,false,false FROM entities
  ), decisions AS (
    SELECT t.kind,coalesce(t.profile_id,t.collection_id,t.recommendation_id,t.entity_id) AS parent_id,
      p.target_id,p.audience,p.managed,p.published_at
    FROM content_targets t LEFT JOIN resource_access p ON p.target_id=t.id
  )
  SELECT o.kind,o.parent_id,'policy mismatch' AS reason FROM original o LEFT JOIN decisions d USING(kind,parent_id)
  WHERE d.parent_id IS NULL OR (o.kind='entity')<>(d.target_id IS NULL)
    OR (o.kind<>'entity' AND (
      o.visible<>(d.audience='public')
      OR (o.sample AND (d.audience<>'private' OR d.published_at IS NOT NULL))
      OR (NOT d.managed AND d.audience IN ('public','private') AND o.released<>(d.published_at IS NOT NULL))
      OR (d.managed AND d.audience<>'public' AND o.kind<>'profile' AND o.released)
    ))`;

async function reconcile(db:PoolClient) {
  // A detached row is an allowed owner-only item. It contributes to no public path.
  // Reconcile only the exception reason owned by this job, preserving operator holds.
  await db.query("DELETE FROM phase1_policy_exceptions WHERE reason='policy mismatch'");
  await db.query(`INSERT INTO phase1_policy_exceptions(kind,parent_id,reason)
    ${consistency} ON CONFLICT DO NOTHING`);
}

// Compare effective profile, list and exact item paths in one snapshot.
// Never expose restricted parent IDs in the report or application logs.
async function measure(db:PoolClient) {
  const {rows:[result]}=await db.query(`
    WITH parents AS (
      ${kinds.map(k=>`SELECT p.id,t.id AS target,'${k}' AS kind,a.target_id AS policy FROM public.${parents[k]} p
        LEFT JOIN public.content_targets t ON t.${k}_id=p.id LEFT JOIN public.resource_access a ON a.target_id=t.id ${k==="collection"?"WHERE p.trip_copy IS NULL":""}`).join(" UNION ALL ")}
    ), profiles AS (
      SELECT a.id,public.phase1_public('profile',a.id) AS ok
      FROM public.creator_accounts a WHERE a.status='active' AND a.onboarding_status='complete' AND a.public_profile
    ), lists AS (
      SELECT c.id,c.account_id,c.category,p.ok AND public.phase1_public('collection',c.id) AS ok
      FROM profiles p JOIN public.collections c ON c.account_id=p.id
      JOIN public.account_category_settings s ON s.account_id=c.account_id AND s.category=c.category AND s.is_public
      WHERE c.archived_at IS NULL AND NOT c.is_sample AND c.visibility='public' AND c.publication_state='published'
    ), paths AS (
      SELECT 'profile/'||id AS key,ok FROM profiles
      UNION ALL SELECT 'collection/'||id,ok FROM lists
      UNION ALL SELECT 'item/'||c.id||'/'||r.id,c.ok AND public.phase1_public('recommendation',r.id)
        AND public.phase1_public('entity',r.entity_id)
      FROM lists c JOIN public.collection_items i ON i.collection_id=c.id JOIN public.recommendations r ON r.id=i.recommendation_id
      WHERE NOT r.is_sample AND r.archived_at IS NULL AND r.publication_state='published'
        AND NOT EXISTS(SELECT FROM public.person_entity_details d WHERE d.entity_id=r.entity_id AND d.suppressed_at IS NOT NULL)
    )
    SELECT (SELECT count(*)::int FROM parents WHERE target IS NULL OR (kind='entity')<>(policy IS NULL)) AS unmatched,
      (SELECT count(*)::int FROM public.phase1_policy_exceptions) AS exceptions,
      (SELECT count(*)::int FROM (${consistency}) mismatches) AS conflicts,
      (SELECT count(*)::int FROM public.recommendations r WHERE r.archived_at IS NULL AND NOT r.is_sample
        AND NOT EXISTS(SELECT FROM public.collection_items i WHERE i.recommendation_id=r.id)) AS detached,
      count(*)::int AS legacy,count(*) FILTER(WHERE ok)::int AS eligible,
      count(*) FILTER(WHERE NOT ok)::int AS differences,
      md5(coalesce(string_agg(key,',' ORDER BY key),'')) AS "legacyKeys",
      md5(coalesce(string_agg(key,',' ORDER BY key) FILTER(WHERE ok),'')) AS "eligibleKeys"
    FROM paths`);
  return result as {unmatched:number;exceptions:number;detached:number;conflicts:number;differences:number;legacy:number;eligible:number;legacyKeys:string;eligibleKeys:string};
}

export async function backfill(pool:Pool,{rehearsal=false,batchSize=100,maxBatches=Infinity}:Options={}) {
  if (!Number.isSafeInteger(batchSize) || batchSize<1 || batchSize>1000 ||
      (maxBatches!==Infinity && (!Number.isSafeInteger(maxBatches) || maxBatches<1))) throw new Error("Invalid backfill bounds");
  let processed=0, batches=0, complete=0;
  if (rehearsal) {
    if (process.env.MUSIC_INTEGRATION_SETUP!=="1") throw new Error("Requires attested integration setup");
    for (const kind of kinds) {
      while (batches<maxBatches) {
        const result=await transaction(pool,true,db=>batch(db,kind,batchSize));
        processed+=result.count;
        if (result.count) batches++;
        if (result.done) {complete++; break;}
      }
    }
    if (complete===kinds.length) await transaction(pool,true,reconcile);
  }
  const metrics=await transaction(pool,false,measure);
  return {dryRun:!rehearsal,processed,batches,...metrics,done:complete===kinds.length && metrics.unmatched===0 &&
    metrics.exceptions===0 && metrics.conflicts===0 && metrics.differences===0 && metrics.legacyKeys===metrics.eligibleKeys};
}
