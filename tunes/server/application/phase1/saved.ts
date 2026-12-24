import type {Pool,PoolClient} from "pg";
import {saveInput,removeInput,type SaveInput,type RemoveInput,type SavedItem} from "../../../shared/phase1/saved";
import {resolveViewer} from "../../middleware/viewer";
import {commandActor,CommandError,runCommand,type CommandActor} from "./command";

type Path={recommendationId?:string;collectionId?:string};

// Re-resolve both the selected recommendation and its exact membership. A direct
// selection has no list attribution. A neutral entity needs a public witness.
async function visible(tx:PoolClient,actor:CommandActor,target:string,path:Path) {
  const {rows:[row]}=await tx.query(`
    WITH requested AS MATERIALIZED (
      SELECT phase1_policy('target',$1,$2,$3,NULL) p
      WHERE EXISTS(SELECT FROM phase1_subject_state WHERE mode='enforce')
    )
    SELECT c.id collection_id, c.revision, coalesce(c.title,
      CASE WHEN d.approved_at<=now() THEN d.reviewed_title
        WHEN $4 IS NOT NULL AND w.overrides ? 'title' THEN coalesce(nullif(trim(w.overrides->>'title'),''),'Untitled item')
        ELSE e.title END) title,
      coalesce(c.category,w.category,CASE WHEN e.kind='person' THEN 'people' ELSE e.kind||'s' END) category,
      w.author,w.tip,
      CASE WHEN p->>'publiclyVisible'='true' THEN profile.handle WHEN $5 IS NOT NULL AND w.public_path THEN w.handle END handle,
      coalesce(c.slug,w.slug) slug
    FROM requested
    LEFT JOIN collections c ON p->>'kind'='collection' AND c.id=(p->>'parentId')::uuid
      AND (p->>'owner'='true' OR p->>'published'='true') AND $4::uuid IS NULL
    LEFT JOIN creator_accounts profile ON profile.id=c.account_id
    LEFT JOIN subject_entities s ON s.target_id=$1 AND s.offering_id IS NULL
    LEFT JOIN entities e ON e.id=s.entity_id
    LEFT JOIN experience_entity_details d ON d.entity_id=e.id
    LEFT JOIN LATERAL (
      SELECT o.display_values overrides,r.category,a.display_name author,r.note->>'html' tip,rec->>'owner'='true' AS own,r.account_id,
        a.handle,path.slug,rec->>'publiclyVisible'='true' AND list->>'publiclyVisible'='true' AS public_path
      FROM live_endorsements l JOIN collections path ON path.id=l.collection_id
      JOIN recommendations r ON r.id=l.recommendation_id
      JOIN creator_accounts a ON a.id=r.account_id
      LEFT JOIN recommendation_display_overrides o ON o.recommendation_id=r.id
      CROSS JOIN LATERAL (SELECT phase1_policy('recommendation',r.id,$2,$3,NULL) rec,
        phase1_policy('collection',l.collection_id,$2,$3,NULL) list OFFSET 0) rights
      WHERE l.target_id=s.target_id AND ($4::uuid IS NULL OR l.recommendation_id=$4)
        AND ($5::uuid IS NULL OR l.collection_id=$5)
        AND ((rec->>'publiclyVisible'='true' AND list->>'publiclyVisible'='true') OR
          ($4 IS NOT NULL AND (rec->>'owner'='true' OR rec->>'published'='true')
            AND (list->>'owner'='true' OR list->>'published'='true')))
      LIMIT 1
    ) w ON true
    WHERE c.id IS NOT NULL OR (phase1_public('entity',e.id)
      AND (w.author IS NOT NULL OR ($4 IS NULL AND d.approved_at<=now()))
      AND (d.entity_id IS NULL OR (d.archived_at IS NULL AND EXISTS(
        SELECT FROM experience_families f WHERE f.code=d.family AND f.active)
        AND (d.approved_at<=now() OR (w.own AND d.contributed_by=w.account_id AND d.approved_at IS NULL)))))
  `,[target,actor.userId,actor.sessionId,path.recommendationId??null,path.collectionId??null]);
  if(row?.handle && row.slug && row.category!=="experiences") {
    row.url="/"+[row.handle,row.category,row.slug].map(encodeURIComponent).join("/");
  }
  return row;
}

export async function readSaved(tx:PoolClient,actor:CommandActor):Promise<SavedItem[]> {
  const session=await commandActor(tx,actor.userId,actor.sessionId);
  if(session.sessionVersion!==actor.sessionVersion) throw new CommandError("UNAUTHENTICATED");
  // Keep a row for a source whose last path disappeared. Never treat this as
  // an intentional direct save, even after the same membership is recreated.
  const {rows}=await tx.query(`
    SELECT b.id,b.target_id,b.private_note,b.direct_target,x.recommendation_id,p.collection_id,p.direct,
      (SELECT json_agg(json_build_object('id',m.id,'label',m.label) ORDER BY m.created_at,m.id)
        FROM saved_dishes d JOIN place_menu_items m ON m.id=d.dish_id
        WHERE d.saved_id=b.id AND d.recommendation_id=x.recommendation_id
          AND d.collection_id IS NOT DISTINCT FROM (p.collection_id)) dishes
    FROM saved b LEFT JOIN saved_sources x ON x.saved_id=b.id
    LEFT JOIN LATERAL (
      SELECT collection_id,false AS direct FROM saved_source_paths
        WHERE saved_id=b.id AND recommendation_id=x.recommendation_id
      UNION ALL SELECT NULL::uuid,true WHERE x.direct_source
    ) p ON true
    WHERE b.user_id=$1 ORDER BY b.saved_at DESC,b.id,x.recommendation_id,p.collection_id`,[actor.userId]);
  const items=new Map<string,SavedItem>();
  for(const row of rows) {
    let item=items.get(row.id);
    if(!item) {
      item={savedId:row.id,note:row.private_note,title:null,category:null,targetId:null,sources:[]};
      items.set(row.id,item);
      if(row.direct_target && row.target_id) {
        const direct=await visible(tx,actor,row.target_id,{});
        if(direct) {
          Object.assign(item,{targetId:row.target_id,title:direct.title,category:direct.category});
          if(direct.url) item.url=direct.url;
          if(direct.collection_id) Object.assign(item,{collectionId:direct.collection_id,revision:Number(direct.revision)});
        } else item.unavailable=true;
      }
    }
    if(!row.recommendation_id) continue;
    const path={recommendationId:row.recommendation_id,...(row.collection_id?{collectionId:row.collection_id}:{})};
    const source=(row.direct || row.collection_id) && await visible(tx,actor,row.target_id,path);
    if(!source) {item.unavailable=true;continue;}
    if(source.url) item.url??=source.url;
    item.targetId=row.target_id;
    item.title??=source.title;
    item.category??=source.category;
    item.sources.push({...path,author:source.author,tip:source.tip?.replace(/<[^>]*>/g," ")?.trim()??null,dishes:row.dishes??[]});
  }
  for(const item of items.values()) if(!item.targetId) item.unavailable=true;
  return [...items.values()];
}

async function selection(tx:PoolClient,actor:CommandActor,id:string,input:SaveInput) {
  const {rows:[row]}=await tx.query(`
    WITH requested AS (SELECT phase1_policy($1,$2,$3,$4,NULL) p)
    SELECT coalesce(e.target_id,r.target_id,CASE WHEN p->>'kind'='collection' THEN (p->>'targetId')::uuid END) target,
      r.recommendation_id rec FROM requested
    LEFT JOIN subject_entities e ON e.offering_id IS NULL AND (($1='entity' AND e.entity_id=$2) OR ($1='target' AND e.target_id=$2))
    LEFT JOIN recommendation_subjects r ON p->>'kind'='recommendation' AND r.recommendation_id=(p->>'parentId')::uuid`,
    [input.kind??"target",id,actor.userId,actor.sessionId]);
  const recommendationId=row.rec??input.recommendationId;
  if((row.rec && input.recommendationId && input.recommendationId!==row.rec)
    || (!recommendationId && (input.dishId || input.collectionId))) throw new CommandError("INVALID_INPUT");
  // Grouped public cards may carry only a visible tip ID. Verify that
  // particular tip before resolving the neutral subject, without saving credit.
  if(!row.target && input.kind==="entity" && !recommendationId) {
    const {rows:[tip]}=await tx.query("SELECT target_id FROM recommendation_subjects WHERE recommendation_id=$1",[id]);
    if(tip && await visible(tx,actor,tip.target_id,{recommendationId:id})) row.target=tip.target_id;
  }
  if(!row.target || !await visible(tx,actor,row.target,{recommendationId,collectionId:input.collectionId}))
    throw new CommandError("NOT_FOUND");
  return {target:row.target,recommendationId};
}

const readResult=async (_tx:unknown,receipt:{resultRef:string})=>({savedId:receipt.resultRef});

async function publicGuideSelection(tx:PoolClient,actor:CommandActor,id:string){
  const {rows:[guide]}=await tx.query<{accountId:string;target:string}>(`
    WITH requested AS MATERIALIZED (
      SELECT phase1_policy('collection',$1,$2,$3,NULL) p
      WHERE EXISTS(SELECT FROM phase1_subject_state WHERE mode='enforce')
    )
    SELECT c.account_id AS "accountId", (p->>'targetId')::uuid AS target
    FROM requested JOIN collections c ON c.id=(p->>'parentId')::uuid
    WHERE c.id=$1 AND c.category='guides' AND c.trip_copy IS NULL
      AND p->>'kind'='collection' AND p->>'publiclyVisible'='true'`,[id,actor.userId,actor.sessionId]);
  if(!guide?.target)throw new CommandError("NOT_FOUND");
  return guide;
}

export async function saveTarget(actor:CommandActor,id:string,input:SaveInput,pool:Pool,requestId:string) {
  if(!saveInput.safeParse(input).success) throw new CommandError("INVALID_INPUT");
  let selected:Awaited<ReturnType<typeof selection>>;
  let plannedGuideOwner:string|undefined;
  return runCommand({pool,actor,operation:"saved.put",scopeId:id,requestId,payload:input,expectedVersions:{},
    async authorize(tx,restartWith) {
      if(input.scope==="public-guide"){
        const guide=await publicGuideSelection(tx,actor,id);
        // Audience changes use this owner and category lock. Re-read after
        // waiting so the write and a concurrent narrowing see a definite order.
        if(plannedGuideOwner!==guide.accountId){
          plannedGuideOwner=guide.accountId;
          restartWith({accounts:[guide.accountId],categories:[{accountId:guide.accountId,category:"guides"}]});
        }
        const {viewer}=await resolveViewer(tx,actor.userId,actor.sessionId);
        if(viewer.state!=="viewer"&&viewer.state!=="publisher")throw new CommandError("FORBIDDEN");
        selected={target:guide.target,recommendationId:undefined};
      }else if(input.kind!=="saved") selected=await selection(tx,actor,id,input);
      else if(!(await tx.query("SELECT FROM saved WHERE id=$1 AND user_id=$2 FOR UPDATE",[id,actor.userId])).rowCount)
        throw new CommandError("NOT_FOUND");
    },readResult
  },{logins:[actor.userId]},async ({client:tx})=>{
    if(input.kind==="saved") {
      await tx.query("UPDATE saved SET private_note=$3 WHERE id=$1 AND user_id=$2",[id,actor.userId,input.note]);
      return {resultRef:id,revision:0};
    }
    const {target,recommendationId}=selected;
    const {rows:[bookmark]}=await tx.query(`INSERT INTO saved(user_id,target_id,direct_target,private_note) VALUES ($1,$2,$3,$4)
      ON CONFLICT(user_id,target_id) DO UPDATE SET direct_target=saved.direct_target OR excluded.direct_target,
        private_note=CASE WHEN $5 THEN excluded.private_note ELSE saved.private_note END RETURNING id`,
      [actor.userId,target,!recommendationId,input.note??null,input.note!==undefined]);
    if(recommendationId) {
      const refs=[bookmark.id,recommendationId,input.collectionId??null];
      await tx.query(`INSERT INTO saved_sources(saved_id,target_id,recommendation_id,direct_source)
        VALUES ($1,$2,$3,$4) ON CONFLICT(saved_id,recommendation_id) DO UPDATE
        SET direct_source=saved_sources.direct_source OR excluded.direct_source`,
        [bookmark.id,target,recommendationId,!input.collectionId]);
      if(input.collectionId) await tx.query("INSERT INTO saved_source_paths VALUES($1,$2,$3) ON CONFLICT DO NOTHING",refs);
      if(input.dishId) {
        if(!(await tx.query("SELECT FROM place_menu_items WHERE id=$1 AND recommendation_id=$2",[input.dishId,recommendationId])).rowCount)
          throw new CommandError("NOT_FOUND");
        await tx.query(`INSERT INTO saved_dishes(saved_id,recommendation_id,collection_id,dish_id)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[...refs,input.dishId]);
      }
    }
    return {resultRef:bookmark.id,revision:0};
  });
}

export async function removeSaved(actor:CommandActor,id:string,input:RemoveInput,pool:Pool,requestId:string) {
  if(!removeInput.safeParse(input).success) throw new CommandError("INVALID_INPUT");
  return runCommand({pool,actor,operation:"saved.remove",scopeId:id,requestId,payload:input,expectedVersions:{},
    async authorize(){},readResult
  },{logins:[actor.userId]},async ({client:tx})=>{
    const args=[id,actor.userId];
    if(!(await tx.query("SELECT FROM saved WHERE id=$1 AND user_id=$2 FOR UPDATE",args)).rowCount)
      throw new CommandError("NOT_FOUND");
    if(input.confirm) await tx.query("DELETE FROM saved WHERE id=$1 AND user_id=$2",args);
    else {
      const source=[id,input.recommendationId];
      if(input.collectionId) await tx.query("DELETE FROM saved_source_paths WHERE saved_id=$1 AND recommendation_id=$2 AND collection_id=$3",
        [...source,input.collectionId]);
      else {
        await tx.query("DELETE FROM saved_dishes WHERE saved_id=$1 AND recommendation_id=$2 AND collection_id IS NULL",source);
        await tx.query("UPDATE saved_sources SET direct_source=false WHERE saved_id=$1 AND recommendation_id=$2",source);
      }
      await tx.query(`DELETE FROM saved_sources WHERE saved_id=$1 AND recommendation_id=$2
        AND NOT direct_source AND NOT EXISTS(SELECT FROM saved_source_paths WHERE saved_id=$1 AND recommendation_id=$2)`,source);
    }
    return {resultRef:id,revision:0};
  });
}
