import type {Pool,PoolClient} from "pg";
import {connectionEdits,type ConnectionEdits} from "../../../shared/phase1/connections";
import {CommandError,type CommandActor} from "./command";
import {listLinkCategorySchema} from "../../../shared/explorersListLinkContract";
import type {Policy} from "./access";

type Db=Pick<Pool,"query">;
type Actor=CommandActor & {accountId:string};
type Viewer=Actor|null;
type Destination={targetId:string;kind:string;title:string;authorId:string|null;author:string|null;collectionTitle:string|null;collectionId:string|null};
type Endpoint={card:Destination;entity:string|null;policy:Policy|null};
export type Edge=Destination & {id:string;role:string|null;note:string|null};
type Dish={id:string;label:string;note:string|null};

// For an authored tip the collection must be a live, readable membership.
// Sources and reverse cards can use any visible membership. Neutral references
// require either a catalog witness, a public tip or creation on this very edge.
async function resolve(db:Db,viewer:Viewer,id:string,path?:string,inline=false,byList=false):Promise<Endpoint|null> {
  const {rows:[row]}=await db.query(`
    WITH requested AS MATERIALIZED (
      SELECT phase1_policy($1,$2,$3,$4,NULL) p
      WHERE EXISTS(SELECT FROM phase1_subject_state WHERE mode='enforce')
    )
    SELECT p, c.title list_title, e.id entity, e.kind,
      CASE WHEN o.display_values ? 'title' THEN coalesce(nullif(trim(o.display_values->>'title'),''),'Untitled item')
        WHEN d.entity_id IS NOT NULL AND d.approved_at<=now() THEN d.reviewed_title ELSE e.title END title,
      chosen.collection_id, chosen.title collection_title, author.display_name
    FROM requested
    LEFT JOIN creator_accounts author ON author.id=(p->>'ownerId')::uuid
    LEFT JOIN collections c ON p->>'kind'='collection' AND c.id=(p->>'parentId')::uuid
    LEFT JOIN recommendation_subjects r ON p->>'kind'='recommendation' AND r.recommendation_id=(p->>'parentId')::uuid
    LEFT JOIN recommendation_display_overrides o ON o.recommendation_id=r.recommendation_id
    LEFT JOIN subject_entities s ON s.offering_id IS NULL AND p IS NULL AND $1='target' AND s.target_id=$2
    LEFT JOIN entities e ON e.id=coalesce(s.entity_id,r.entity_id)
    LEFT JOIN experience_entity_details d ON d.entity_id=e.id
    LEFT JOIN LATERAL (
      SELECT l.collection_id, path.title FROM live_endorsements l JOIN collections path ON path.id=l.collection_id
      WHERE l.recommendation_id=r.recommendation_id AND ($5::uuid IS NULL OR l.collection_id=$5)
        AND (SELECT bool_or((q->>'owner')::boolean OR (q->>'published')::boolean)
          FROM (SELECT phase1_policy('collection',l.collection_id,$3,$4,NULL) q OFFSET 0) a)
      ORDER BY l.collection_id LIMIT 1
    ) chosen ON true
    WHERE c.id IS NOT NULL OR (chosen.collection_id IS NOT NULL AND
      (d.entity_id IS NULL OR (p->>'owner'='true' AND d.contributed_by=(p->>'ownerId')::uuid AND d.approved_at IS NULL AND d.archived_at IS NULL
        AND EXISTS(SELECT FROM experience_families WHERE code=d.family AND active)) OR d.approved_at<=now() AND d.archived_at IS NULL
        AND EXISTS(SELECT FROM experience_families WHERE code=d.family AND active)))
      OR (s.entity_id IS NOT NULL AND phase1_public('entity',e.id) AND
        CASE WHEN d.entity_id IS NOT NULL THEN d.approved_at<=now() AND d.archived_at IS NULL
          AND EXISTS(SELECT FROM experience_families WHERE code=d.family AND active)
        ELSE $6 OR EXISTS(SELECT FROM live_endorsements w WHERE w.target_id=s.target_id
          AND phase1_policy('recommendation',w.recommendation_id,NULL,NULL,NULL)->>'publiclyVisible'='true'
          AND phase1_policy('collection',w.collection_id,NULL,NULL,NULL)->>'publiclyVisible'='true') END)`,
    [byList?"collection":"target",id,viewer?.userId??null,viewer?.sessionId??null,path??null,inline]);
  if (!row) return null;
  const policy:Policy|null=row.p;
  if (policy && ((!policy.owner && !policy.published) || (viewer && policy.sessionVersion!==viewer.sessionVersion))) return null;
  return {policy,entity:row.entity,card:{targetId:policy?.targetId??id,authorId:policy?.ownerId??null,
    author:row.display_name,collectionTitle:row.collection_title,
    kind:row.kind??"collection",collectionId:row.collection_id,title:row.list_title??row.title}};
}

function owns(endpoint:Endpoint,actor:Viewer) {
  return !!actor && !!endpoint.policy?.owner && endpoint.policy.ownerId===actor.accountId;
}

async function attachLists(tx:PoolClient,src:Policy,dst:Policy,role?:string) {
  if (src.ownerId!==dst.ownerId) throw new CommandError("NOT_FOUND");
  if (!listLinkCategorySchema.safeParse(src.category).success || !listLinkCategorySchema.safeParse(dst.category).success)
    throw new CommandError("INVALID_INPUT");
  const {rows:[link]}=await tx.query(`INSERT INTO collection_list_links(
      account_id,host_collection_id,host_category,linked_collection_id,linked_category,role,display_order)
    SELECT $1,$2,$3,$4,$5,$6,pos FROM generate_series(0,99) pos
    WHERE NOT EXISTS(SELECT FROM collection_list_links WHERE host_collection_id=$2 AND display_order=pos)
    ORDER BY pos LIMIT 1 RETURNING id`,[src.ownerId,src.parentId,src.category,dst.parentId,dst.category,role]);
  if (!link) throw new CommandError("CONFLICT");
  return link.id as string;
}

// The caller owns the transaction through the parent write and receipt.
export async function applyConnections(tx:PoolClient,actor:Actor,source:string,edits:ConnectionEdits):Promise<Edge[]> {
  const parsed=connectionEdits.safeParse(edits);
  if (!parsed.success) throw new CommandError("INVALID_INPUT");
  const src=await resolve(tx,actor,source);
  if (!src?.policy || !owns(src,actor)) throw new CommandError("NOT_FOUND");
  const {links=[],dishes=[]}=parsed.data;
  if (dishes.length && src.card.kind!=="place") throw new CommandError("INVALID_INPUT");
  const edges:Edge[]=[];
  for (const {targetId,collectionId,create,role,note} of links) {
    let target=targetId;
    if (create) {
      const {rows:[entity]}=await tx.query(`INSERT INTO entities(kind,title,origin,search_document)
        VALUES ($1,$2,'manual',to_tsvector('simple',$2)) RETURNING id`,[create.kind,create.title]);
      target=(await tx.query("SELECT target_id FROM subject_entities WHERE entity_id=$1 AND offering_id IS NULL",[entity.id])).rows[0]?.target_id;
    }
    if (!target) throw new CommandError("NOT_FOUND");
    const dst=await resolve(tx,actor,target,collectionId,!!create);
    if (!dst) throw new CommandError("NOT_FOUND");
    if (src.card.targetId===dst.card.targetId || (src.entity && src.entity===dst.entity)
      || (dst.policy?.kind==="recommendation")!==!!collectionId) throw new CommandError("INVALID_INPUT");
    let id:string;
    if (src.policy.kind==="collection" && dst.policy?.kind==="collection") {
      if (note) throw new CommandError("INVALID_INPUT");
      id=await attachLists(tx,src.policy,dst.policy,role);
    } else {
      const {rows:[link]}=await tx.query(`INSERT INTO connected_items
        (source_id,target_id,path_required,collection_id,recommendation_id,inline_reference,role,note)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [source,target,!!collectionId,collectionId,collectionId?dst.policy?.parentId:null,!!create,role,note]);
      id=link.id;
    }
    edges.push({...dst.card,id,role:role??null,note:note??null});
  }
  for (const dish of dishes) {
    await tx.query("INSERT INTO place_menu_items(source_id,recommendation_id,label,note) VALUES ($1,$2,$3,$4)",
      [source,src.policy.parentId,dish.label,dish.note]);
  }
  return edges;
}

export async function readConnections(db:Db,source:string,viewer:Viewer) {
  // A newly referenced neutral item may have no other witness. In that
  // case the incoming edge itself must be readable before returning anything.
  const witnessed=await resolve(db,viewer,source);
  const src=witnessed ?? await resolve(db,viewer,source,undefined,true);
  if (!src) throw new CommandError("NOT_FOUND");
  const owner=owns(src,viewer);
  const edges:Edge[]=[],reverse:Edge[]=[];
  let hidden=false;
  const {rows}=await db.query(`
    SELECT id,role,note,source_id,target_id,collection_id,path_required,inline_reference,
      target_id=$1 incoming,false legacy,created_at,NULL::integer display_order
    FROM connected_items WHERE source_id=$1 OR target_id=$1
    UNION ALL
    SELECT id,role,NULL,host_collection_id,linked_collection_id,NULL,false,false,
      linked_collection_id=$2,true,created_at,display_order FROM collection_list_links
      WHERE host_collection_id=$2 OR linked_collection_id=$2
    ORDER BY display_order,created_at,id`,[source,src.policy?.kind==="collection"?src.policy.parentId:null]);
  for (const row of rows) {
    if (!witnessed && !(row.incoming && row.inline_reference)) continue;
    if (row.path_required && !row.collection_id) {
      if (owner && !row.incoming) hidden=true;
      continue;
    }
    if (row.incoming && row.path_required && !await resolve(db,viewer,source,row.collection_id)) continue;
    const other=await resolve(db,viewer,row.incoming?row.source_id:row.target_id,
      row.incoming?undefined:row.collection_id,!row.incoming && row.inline_reference,row.legacy);
    if (owner && !row.incoming && (!other || (other.policy && !other.policy.publiclyVisible)
      || (row.path_required && !await resolve(db,null,row.target_id,row.collection_id)))) hidden=true;
    if (other) (row.incoming?reverse:edges).push({...other.card,id:row.id,role:row.role,note:row.note});
  }
  if (!witnessed && !reverse.length) throw new CommandError("NOT_FOUND");
  const {rows:dishes}=await db.query<Dish>("SELECT id,label,note FROM place_menu_items WHERE source_id=$1 ORDER BY created_at,id",[source]);
  return {edges,dishes,reverse,...(owner?{hidden}:{})};
}

export async function unlinkConnection(tx:PoolClient,actor:Actor,id:string) {
  const {rows:[row]}=await tx.query(`
    SELECT source_id,'edge' kind FROM connected_items WHERE id=$1
    UNION ALL SELECT source_id,'dish' FROM place_menu_items WHERE id=$1
    UNION ALL SELECT host_collection_id,'list' FROM collection_list_links WHERE id=$1`,[id]);
  const src=row && await resolve(tx,actor,row.source_id,undefined,false,row.kind==="list");
  if (!src || !owns(src,actor)) throw new CommandError("NOT_FOUND");
  // Match deleteListLink's compact ordering, including Experience lists
  // which the legacy DTO cannot represent.
  if (row.kind==="list") await tx.query(`WITH removed AS (
    DELETE FROM collection_list_links WHERE id=$1 AND account_id=$2 RETURNING host_collection_id,display_order
  ) UPDATE collection_list_links l SET display_order=l.display_order-1
    FROM removed r WHERE l.host_collection_id=r.host_collection_id AND l.display_order>r.display_order`,[id,actor.accountId]);
  else if (row.kind==="dish") await tx.query("DELETE FROM place_menu_items WHERE id=$1",[id]);
  else await tx.query("DELETE FROM connected_items WHERE id=$1",[id]);
}
