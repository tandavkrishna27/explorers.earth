import type {Pool,PoolClient} from "pg";
import {permits,type Policy} from "./access";
import {CommandError,type CommandActor} from "./command";
import {acquireLocks} from "./locks";
import type {CONTENT_CATEGORIES} from "../../db/explorers-content-lock";

type Path = {collectionId:string; recommendationId:string; linkDigest?:Buffer};
type VisibleSource = {targetId:string;entityId:string} & (
  {authorId:null} | {authorId:string;collectionId:string;recommendationId:string}
);

// Called after linking, in the same account/category-locked transaction. The
// membership trigger derives the target. Never accept a client-selected remap.
export async function writeSubject(tx:PoolClient,author:string,recommendationId:string,entityId:string,targetId:string,collectionId:string) {
  const result=await tx.query(`SELECT 1 FROM public.live_endorsements l
    JOIN public.recommendations r ON r.id=l.recommendation_id
    WHERE r.account_id=$1 AND r.id=$2 AND r.entity_id=$3 AND l.target_id=$4
      AND l.collection_id=$5 AND EXISTS(SELECT FROM public.phase1_subject_state WHERE mode<>'off')`,
  [author,recommendationId,entityId,targetId,collectionId]);
  if (!result.rowCount) throw new CommandError("CONFLICT");
}

// A direct subject is a neutral catalog reference. Require a public witness
// even then, so a private author's manual item cannot be enumerated by UUID.
export async function getVisibleSource(tx:Pick<Pool,"query">,viewer:CommandActor|null,targetId:string,path?:Path):Promise<VisibleSource|null> {
  const {rows:[row]}=await tx.query<{entity_id:string;rec:Policy;list:Policy}>(`
    SELECT s.entity_id,p.rec,p.list FROM public.live_endorsements l
    JOIN public.recommendation_subjects s USING(recommendation_id,target_id)
    CROSS JOIN LATERAL (
      SELECT public.phase1_policy('recommendation',l.recommendation_id,$4,$5,$6) rec,
             public.phase1_policy('collection',l.collection_id,$4,$5,$6) list OFFSET 0
    ) p
    WHERE l.target_id=$1 AND EXISTS(SELECT FROM public.phase1_subject_state WHERE mode='enforce')
      AND p.rec IS NOT NULL AND p.list IS NOT NULL
      AND (($2::uuid IS NULL AND p.rec->>'publiclyVisible'='true' AND p.list->>'publiclyVisible'='true')
        OR (l.collection_id=$2 AND l.recommendation_id=$3))
    LIMIT 1`,[targetId,path?.collectionId??null,path?.recommendationId??null,
    path?viewer?.userId??null:null,path?viewer?.sessionId??null:null,path?.linkDigest??null]);
  if(!row || !permits(row.rec,path?viewer:null,"read",{}) || !permits(row.list,path?viewer:null,"read",{})) return null;
  const subject={targetId,entityId:row.entity_id};
  return path ? {...subject,authorId:row.rec.ownerId,collectionId:row.list.parentId,recommendationId:row.rec.parentId}
    : {...subject,authorId:null};
}

// Owner maintenance. Persist next only after commit. Restart from null after
// resolving quarantined rows. Scan source rows even if previously mirrored.
export async function backfillSubjects(pool:Pool,after:string|null,limit=100) {
  if(!Number.isInteger(limit)||limit<1||limit>500) throw new RangeError("Invalid batch size");
  const db=await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL lock_timeout='3s'");
    const {rows}=await db.query<{id:string;accountId:string;category:typeof CONTENT_CATEGORIES[number]}>(`
      SELECT id,account_id AS "accountId",category FROM public.recommendations
      WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2`,[after,limit]);
    await acquireLocks(db,{categories:rows});
    if(!(await db.query("SELECT FROM public.phase1_subject_state WHERE mode='mirror' FOR SHARE")).rowCount)
      throw new Error("Requires subject mirror mode");
    let quarantined=0;
    for(const row of rows) {
      const {rows:[record]}=await db.query(`SELECT CASE
        WHEN r.category <> 'games' AND r.archived_at IS NULL AND NOT EXISTS(SELECT FROM collection_items WHERE recommendation_id=r.id) THEN 'missing-path'
        WHEN EXISTS(SELECT FROM collection_items i JOIN collection_items j ON j.collection_id=i.collection_id
          AND j.recommendation_id<>i.recommendation_id JOIN recommendations other ON other.id=j.recommendation_id
          WHERE i.recommendation_id=r.id AND r.archived_at IS NULL AND other.archived_at IS NULL
          AND (other.entity_id=r.entity_id OR i.display_order=j.display_order)) THEN 'duplicate'
        WHEN EXISTS(SELECT FROM recommendation_subjects s LEFT JOIN content_targets e ON e.id=s.target_id AND e.entity_id=s.entity_id
          WHERE s.recommendation_id=r.id AND e.id IS NULL) THEN 'ambiguous-target'
        END AS reason FROM recommendations r WHERE r.id=$1 AND r.account_id=$2 AND r.category=$3 FOR UPDATE`,
        [row.id,row.accountId,row.category]);
      if(!record) continue;
      if(record.reason) {
        await db.query(`INSERT INTO phase1_subject_quarantine(recommendation_id,reason) VALUES($1,$2)
          ON CONFLICT(recommendation_id) DO UPDATE SET reason=excluded.reason`,[row.id,record.reason]);
        quarantined++;
      } else {
        await db.query("SELECT public.phase1_sync_subject($1)",[row.id]);
        await db.query("DELETE FROM phase1_subject_quarantine WHERE recommendation_id=$1",[row.id]);
      }
    }
    await db.query("COMMIT");
    return {quarantined,next:rows.length===limit?rows[rows.length-1].id:null};
  } catch(e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {db.release();}
}
