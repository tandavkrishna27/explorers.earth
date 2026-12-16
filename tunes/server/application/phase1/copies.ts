import {compactCollection} from "../../repositories/collectionPositions";
import type { Pool, PoolClient } from "pg";
import { copyEdit, copyInput, type CopyDraft, type CopyEdit } from "../../../shared/phase1/saved";
import { CommandError, runCommand, type CommandActor } from "./command";

const binding = `SELECT b.account_id FROM initial_account_bindings b
  JOIN account_memberships m USING(account_id,user_id) JOIN creator_accounts a ON a.id=b.account_id
  WHERE b.user_id=$1 AND m.role='owner' AND a.status='active'`;

// Selection and display require the exact membership. Bind $1..3 to the current session.
const visibleTip = `SELECT l.collection_id,l.recommendation_id,l.target_id,i.display_order,
    CASE WHEN d.entity_id IS NOT NULL THEN d.reviewed_title
      WHEN o.display_values ? 'title' THEN coalesce(nullif(trim(o.display_values->>'title'),''),'Untitled item')
      ELSE e.title END title
  FROM live_endorsements l
  JOIN collection_items i USING(collection_id,recommendation_id)
  JOIN recommendation_subjects s USING(recommendation_id,target_id)
  JOIN entities e ON e.id=s.entity_id
  LEFT JOIN recommendation_display_overrides o USING(recommendation_id)
  LEFT JOIN experience_entity_details d ON d.entity_id=e.id
  CROSS JOIN LATERAL (SELECT phase1_policy('recommendation',l.recommendation_id,$1,$2,NULL) p OFFSET 0) tip
  WHERE (p->>'sessionVersion')::bigint=$3 AND (p->>'owner'='true' OR p->>'published'='true')
    AND (e.kind<>'experience' OR d.archived_at IS NULL AND d.approved_at<=now()
      AND EXISTS(SELECT FROM experience_families WHERE code=d.family AND active))`;

const privateDraft = `FROM collections c JOIN copy_sources x
    ON x.copy_target=(phase1_policy('collection',c.id,$3,$4,NULL)->>'targetId')::uuid
  WHERE c.id=$1 AND c.account_id=$2 AND c.visibility='private' AND c.publication_state='draft'
    AND c.archived_at IS NULL AND NOT c.is_sample`;

export async function readCopies(client:PoolClient, actor:CommandActor):Promise<CopyDraft[]> {
  // Resolve credit and references in one snapshot. Only local slot IDs
  // survive detachment, alongside the user's own notes and positions.
  const result=await client.query<CopyDraft>(`
    WITH drafts AS MATERIALIZED (
      SELECT c.*,(p->>'parentId')::uuid origin,a.display_name author,a.id credited
      FROM collections c JOIN copy_sources x ON x.copy_target=(phase1_policy('collection',c.id,$1,$2,NULL)->>'targetId')::uuid
      CROSS JOIN LATERAL (SELECT phase1_policy('target',x.original_target,$1,$2,NULL) p OFFSET 0) q
      LEFT JOIN creator_accounts a ON a.id=(p->>'ownerId')::uuid
        AND (p->>'sessionVersion')::bigint=$3 AND (p->>'owner'='true' OR p->>'published'='true')
      WHERE c.account_id=(${binding}) AND c.visibility='private' AND c.publication_state='draft'
        AND c.archived_at IS NULL AND NOT c.is_sample
        AND (phase1_policy('collection',c.id,$1,$2,NULL)->>'sessionVersion')::bigint=$3
        AND EXISTS(SELECT FROM phase1_subject_state WHERE mode='enforce')
    ), slots AS (
      SELECT e.collection_id,e.id,e.position,e.local_note,v.title,false is_local
      FROM drafts d JOIN copied_entries e ON e.collection_id=d.id
      LEFT JOIN (${visibleTip}) v ON v.collection_id=e.source_list_id AND e.source_list_id=d.origin
        AND v.recommendation_id=e.source_recommendation_id AND v.target_id=e.target_id AND d.credited IS NOT NULL
      UNION ALL
      SELECT i.collection_id,i.recommendation_id,i.display_order,NULL,v.title,true
      FROM drafts d JOIN collection_items i ON i.collection_id=d.id
      LEFT JOIN (${visibleTip}) v USING(collection_id,recommendation_id)
    )
    SELECT d.id "draftId",d.category,d.title,d.author,d.revision::float8 revision,
      coalesce(jsonb_agg(jsonb_build_object('id',s.id,'position',s.position,'title',s.title,'localNote',s.local_note)
        || CASE WHEN s.is_local THEN '{"local":true}'::jsonb ELSE '{}'::jsonb END
        ORDER BY s.position) FILTER(WHERE s.id IS NOT NULL),'[]') entries
    FROM drafts d LEFT JOIN slots s ON s.collection_id=d.id
    GROUP BY d.id,d.category,d.title,d.author,d.revision,d.created_at ORDER BY d.created_at DESC,d.id`,
  [actor.userId,actor.sessionId,actor.sessionVersion]);
  return result.rows;
}

async function writeCopy(actor:CommandActor,id:string,revision:number,pool:Pool,requestId:string,edit?:CopyEdit) {
  const {rows:[scope]}=await pool.query(`SELECT c.category,c.account_id source,(${binding}) dest
    FROM collections c WHERE c.id=$2 AND c.category<>'guides'`,[actor.userId,id]);
  if (!scope?.dest || (edit && scope.source!==scope.dest)) throw new CommandError("NOT_FOUND");
  const {source,dest,category}=scope;
  return runCommand({
    actor,pool,requestId,scopeId:id,operation:edit?"copy.edit":"copy.create",
    payload:edit??{sourceId:id},expectedVersions:{list:revision},
    async authorize(client) {
      if ((await client.query(binding,[actor.userId])).rows[0]?.account_id!==dest) throw new CommandError("FORBIDDEN");
      if (!(await client.query("SELECT FROM phase1_subject_state WHERE mode='enforce'")).rowCount)
        throw new CommandError("UNAVAILABLE");
      const {rows:[{p}]}=await client.query("SELECT phase1_policy('collection',$1,$2,$3,NULL) p",[id,actor.userId,actor.sessionId]);
      if (!p || p.sessionVersion!==actor.sessionVersion || p.ownerId!==source || p.category!==category
        || (!p.owner && (edit || !p.published))) throw new CommandError("NOT_FOUND");
      if (edit && !(await client.query("SELECT "+privateDraft,[id,dest,actor.userId,actor.sessionId])).rowCount) throw new CommandError("NOT_FOUND");
    },
    async readResult({client},{resultRef}) {
      if (!(await client.query("SELECT "+privateDraft,[resultRef,dest,actor.userId,actor.sessionId])).rowCount) throw new CommandError("NOT_FOUND");
      return {draftId:resultRef};
    },
  },{
    logins:[actor.userId],categories:[{accountId:source,category},{accountId:dest,category}],
    rows:[{stage:"parent",key:"collection:"+id,lock:client=>client.query("SELECT id FROM collections WHERE id=$1 FOR UPDATE",[id])}],
  },async ({client,actionId})=>{
    const current=await client.query("SELECT revision FROM collections WHERE id=$1",[id]);
    if (Number(current.rows[0]?.revision)!==revision) throw new CommandError("CONFLICT");
    if (edit) {
      await editSlots(client,id,edit);
      const updated=await client.query("UPDATE collections SET revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision",[id]);
      return {resultRef:id,revision:Number(updated.rows[0].revision)};
    }

    // No source text, notes, photos, pins or endorsements become local.
    await client.query(`INSERT INTO collections(id,account_id,category,title,slug,visibility,publication_state,display_order)
      SELECT $1,$2,$3,'Private copy',$4,'private','draft',coalesce(max(display_order)+1,0)
      FROM collections WHERE account_id=$2 AND category=$3`,[actionId,dest,category,"copy-"+actionId]);
    await client.query(`INSERT INTO copy_sources(copy_target,original_target,copied_revision)
      VALUES ((phase1_policy('collection',$1,$4,$5,NULL)->>'targetId')::uuid,
        (phase1_policy('collection',$2,$4,$5,NULL)->>'targetId')::uuid,$3)`,
    [actionId,id,revision,actor.userId,actor.sessionId]);
    const inserted=await client.query(`INSERT INTO copied_entries(collection_id,source_list_id,source_recommendation_id,target_id,position)
      SELECT $4,collection_id,recommendation_id,target_id,row_number() OVER(ORDER BY display_order)-1
      FROM (${visibleTip}) visible WHERE collection_id=$5 ORDER BY display_order LIMIT 1001`,
    [actor.userId,actor.sessionId,actor.sessionVersion,actionId,id]);
    if ((inserted.rowCount??0)>1000) throw new CommandError("RESOURCE_TOO_LARGE");
    return {resultRef:actionId,revision:1};
  });
}

async function editSlots(client:PoolClient,id:string,edit:CopyEdit) {
  const {order,entryId,remove,note}=edit;
  if (!order) {
    const changed=await client.query(remove
      ? "DELETE FROM copied_entries WHERE collection_id=$1 AND id=$2"
      : "UPDATE copied_entries SET local_note=$3 WHERE collection_id=$1 AND id=$2",
    remove?[id,entryId]:[id,entryId,note]);
    if (!changed.rowCount) throw new CommandError("NOT_FOUND");
    if (remove) await compactCollection(client,id);
    return;
  }
  const slots=await client.query(`SELECT id FROM copied_entries WHERE collection_id=$1
    UNION ALL SELECT recommendation_id FROM collection_items WHERE collection_id=$1`,[id]);
  const requested=new Set(order);
  if (slots.rowCount!==order.length || slots.rows.some(row=>!requested.has(row.id))) throw new CommandError("CONFLICT");
  await client.query(`UPDATE copied_entries SET position=array_position($2::uuid[],id)-1 WHERE collection_id=$1`,[id,order]);
  await client.query(`UPDATE collection_items SET display_order=array_position($2::uuid[],recommendation_id)-1 WHERE collection_id=$1`,[id,order]);
}

export async function copyList(actor:CommandActor,sourceId:string,revision:number,pool:Pool,requestId:string) {
  const parsed=copyInput.safeParse({sourceId,revision});
  if (!parsed.success) throw new CommandError("INVALID_INPUT");
  return writeCopy(actor,parsed.data.sourceId,revision,pool,requestId);
}

export async function updateCopy(actor:CommandActor,draftId:string,input:CopyEdit,pool:Pool,requestId:string) {
  const parsed=copyEdit.safeParse(input);
  if (!parsed.success) throw new CommandError("INVALID_INPUT");
  return writeCopy(actor,draftId,parsed.data.revision,pool,requestId,parsed.data);
}
