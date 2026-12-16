import type {Pool} from "pg";
import {offeringCreate, offeringEdit, offeringDraft, offeringReceipt,
  type OfferingReceipt, type OfferingView} from "../../../shared/phase1/hosting";
import {catalogArtworkRegistry, resolveSubject} from "./catalog";
import {CommandError, runCommand, type CommandActor} from "./command";

const binding = `FROM initial_account_bindings b
  JOIN account_memberships m USING(account_id,user_id)
  JOIN creator_accounts a ON a.id=b.account_id`;
const active = "b.user_id=$1 AND m.role='owner' AND a.status='active'";
export const editableOffering = `${binding}
  JOIN experience_offerings o ON o.account_id=a.id
  JOIN experience_entity_details d ON d.entity_id=o.entity_id
  WHERE ${active} AND (d.form='shared' OR (d.archived_at IS NULL AND EXISTS (
    SELECT FROM experience_assignments x WHERE x.id=o.assignment_id AND x.entity_id=o.entity_id
      AND x.provider_id=a.id AND x.status='assigned')))`;
const managed = `${binding}
  JOIN experience_assignments x ON x.provider_id=a.id
  JOIN experience_entity_details d ON d.entity_id=x.entity_id
  WHERE ${active} AND x.status='assigned' AND d.archived_at IS NULL AND d.form='original'
    AND NOT EXISTS (SELECT FROM experience_offerings o WHERE o.assignment_id=x.id)`;
const receiptFields = 'o.id AS "offeringId", o.target_id AS "targetId", o.revision::int';

export async function listOfferings(pool:Pool, actor:CommandActor) {
  const items = await pool.query(`SELECT ${receiptFields},o.overrides->>'title' AS title,
    o.overrides->>'family' AS family ${editableOffering} ORDER BY title,o.id`, [actor.userId]);
  const originals = await pool.query(`SELECT d.target_id AS "targetId",d.reviewed_title AS title,
    d.family ${managed} ORDER BY title,d.target_id`, [actor.userId]);
  return {items:items.rows,managed:originals.rows};
}

export async function readOffering(pool:Pool, actor:CommandActor, id:string):Promise<OfferingView> {
  const {rows:[row]} = await pool.query(`SELECT ${receiptFields},o.overrides,
    coalesce(a.display_name,a.handle,'You') AS organizer,
    coalesce(
      CASE WHEN d.form='shared' AND d.approved_at<=now() AND d.archived_at IS NULL AND d.reusable
        AND d.artwork_version=1 AND ($3::jsonb->>d.artwork_key)=d.family AND d.family=o.overrides->>'family'
        THEN d.artwork_key END,
      (SELECT f.art_key FROM experience_families f WHERE f.code=o.overrides->>'family' AND f.active
        AND f.art_version=1 AND f.art_key='experience/'||f.code AND btrim(f.rights_ref)<>'' AND btrim(f.source_ref)<>''),
      'experience/generic') AS artwork,
    ARRAY(SELECT pack.position::int FROM packing_items pack
      CROSS JOIN LATERAL (SELECT o.overrides->'packing'->(pack.position::int) AS v) payload
      WHERE pack.parent_id=o.target_id AND pack.linked_target=(v->>'targetId')::uuid
        AND EXISTS(
          SELECT FROM (SELECT phase1_policy('target',pack.linked_target,$1,$4,NULL) p OFFSET 0) access
          WHERE (p->>'owner'='true' OR p->>'publiclyVisible'='true') AND (
            (p->>'kind'='collection' AND NOT (v ? 'collectionId')) OR
            (p->>'kind'='recommendation' AND EXISTS(
              SELECT FROM live_endorsements l
              WHERE l.recommendation_id=(p->>'parentId')::uuid AND l.collection_id=(v->>'collectionId')::uuid
                AND EXISTS(SELECT FROM (SELECT phase1_policy('collection',l.collection_id,$1,$4,NULL) q OFFSET 0) path
                  WHERE q->>'owner'='true' OR q->>'publiclyVisible'='true')))))) AS linked,
    ARRAY(SELECT v->>'id' FROM jsonb_array_elements(o.overrides->'locations') v
      WHERE v ? 'placeId' AND EXISTS(SELECT FROM public.recommendations r JOIN public.collection_items i ON i.recommendation_id=r.id
     JOIN public.collections c ON c.id=i.collection_id AND c.account_id=o.account_id
     WHERE r.account_id=o.account_id AND r.category='places' AND r.archived_at IS NULL
       AND NOT r.is_sample AND NOT c.is_sample AND c.archived_at IS NULL
       AND r.entity_id=(v->>'placeId')::uuid)) AS places,
    (SELECT jsonb_object_agg(coalesce(link.step_id::text,'cover'),asset.id)
      FROM experience_media link JOIN media_assets asset ON asset.id=link.media_id
      JOIN media_objects obj ON obj.media_id=asset.id AND obj.variant='original'
      WHERE link.parent_id=o.target_id AND link.revoked_at IS NULL AND link.slot IN ('cover','step')
        AND asset.account_id=a.id AND asset.purpose='recommendation' AND asset.status='ready'
        AND asset.deleted_at IS NULL AND asset.delete_requested_at IS NULL AND obj.deleted_at IS NULL
        AND obj.object_key=obj.storage_environment||'/'||asset.account_id||'/'||asset.id
        AND (obj.content_sha256,obj.mime_type,obj.byte_size)=(asset.content_sha256,asset.mime_type,asset.byte_size)
    ) AS photos ${editableOffering} AND o.id=$2`,[actor.userId,id,catalogArtworkRegistry,actor.sessionId]);
  if (!row) throw new CommandError("NOT_FOUND");
  const draft = offeringDraft.parse({...row.overrides,expectedRevision:row.revision});
  draft.packing?.forEach((item,index)=>{
    if (!row.linked.includes(index)) {
      delete item.targetId;
      delete item.collectionId;
    }
  });
  for (const location of draft.locations??[]) {
    if (!row.places.includes(location.id)) delete location.placeId;
  }
  if (draft.coverId && row.photos?.cover!==draft.coverId.toLowerCase()) delete draft.coverId;
  for (const step of draft.steps??[]) {
    if (step.mediaId && row.photos?.[step.id.toLowerCase()]!==step.mediaId.toLowerCase()) delete step.mediaId;
  }
  return {offeringId:row.offeringId,targetId:row.targetId,revision:row.revision,
    organizer:row.organizer,artwork:row.artwork,draft};
}

export async function saveOffering(actor:CommandActor,input:unknown,key:string,pool:Pool,id?:string):Promise<OfferingReceipt> {
  const parsed = (id ? offeringEdit : offeringCreate).safeParse(input);
  if (!parsed.success) throw new CommandError("INVALID_INPUT");
  const {expectedRevision,...draft} = offeringDraft.parse(parsed.data);
  const owner = `SELECT a.id ${binding} WHERE ${active}`;
  const accountId:string = (await pool.query(owner,[actor.userId])).rows[0]?.id;
  if (!accountId) throw new CommandError("FORBIDDEN");
  try {
    return await runCommand({
      pool,actor,operation:id?"offering.edit":"offering.create",scopeId:id??accountId,requestId:key,
      payload:draft,expectedVersions:expectedRevision ? {offering:expectedRevision} : {},
      async authorize(client) {
        if ((await client.query(owner,[actor.userId])).rows[0]?.id!==accountId) throw new CommandError("FORBIDDEN");
        if (id && !(await client.query(`SELECT 1 ${editableOffering} AND o.id=$2`,[actor.userId,id])).rowCount)
          throw new CommandError("NOT_FOUND");
      },
      async readResult({client},{resultRef,revision}) {
        const {rows:[row]} = await client.query(`SELECT ${receiptFields} ${editableOffering} AND o.id=$2`,[actor.userId,resultRef]);
        if (!row) throw new CommandError("NOT_FOUND");
        return offeringReceipt.parse({...row,revision});
      },
    },{logins:[actor.userId],categories:[{accountId,category:"experiences"}]},async ({client,actionId})=>{
      let entityId:string|null=null;
      if (!id) {
        if (draft.base) {
          entityId=(await resolveSubject(client,actor,draft.base,"host")).activityId;
        } else if (draft.managedTargetId) {
          await client.query("SELECT public.phase1_lock_experience($1)",[draft.managedTargetId]);
          const {rows:[original]}=await client.query(`SELECT d.entity_id ${managed} AND d.target_id=$2`,
            [actor.userId,draft.managedTargetId]);
          if (!original) throw new CommandError("NOT_FOUND");
          entityId=original.entity_id;
        } else {
          const {rows:[entity]}=await client.query(`INSERT INTO entities(kind,title,origin,search_document)
            VALUES ('experience',$1,'manual',to_tsvector('simple',$1)) RETURNING id`,[draft.title]);
          entityId=entity.id;
        }
      }
      const {rows:[result]}=await client.query("SELECT * FROM public.phase1_save_offering($1,$2,$3,$4,$5,$6,$7)",
        [actor.userId,accountId,id??actionId,entityId,id?null:draft.base?.expectedRevision??null,expectedRevision??null,draft]);
      if (!result) throw new CommandError("NOT_FOUND");
      return {resultRef:result.offering_id,revision:Number(result.revision)};
    });
  } catch (error) {
    const code=(error as {code?:string}).code;
    if (code==="23514") throw new CommandError("INVALID_INPUT");
    if (code==="23505" || code==="23503") throw new CommandError("CONFLICT");
    if (code==="42501") throw new CommandError("NOT_FOUND");
    throw error;
  }
}
