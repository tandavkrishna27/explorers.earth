import {guidePublication} from "../application/phase1/guidePublication";
import {compactCollection} from "../repositories/collectionPositions";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { audienceSchema, type Audience } from "../../shared/phase1/access";
import { ownerPolicy, type Policy } from "../application/phase1/access";
import { enqueue } from "../application/phase1/delivery";
import { type CommandActor, type CommandTx, CommandError, runCommand } from "../application/phase1/command";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { CONTENT_CATEGORIES } from "../db/explorers-content-lock";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";
import { deleteListLink } from "../repositories/listLinkRepository";

const revision = z.int().positive();
const bodySchema = z.object({
  expectedRevision:revision, audience:audienceSchema, published:z.boolean().optional(),
  connections:z.array(z.strictObject({
    targetId:z.uuid(),expectedRevision:revision,action:z.enum(["remove","change-visibility"]),
  })).max(100).optional(),
});
type Connection = {
  targetId:string; revision:number; audience:Audience; published:boolean; title:string; canRemove:boolean; canChangeVisibility:boolean;
  parentId:string; linkId:string|null;
};

function describe(p:Policy) {
  return {targetId:p.targetId,revision:p.revision,audience:p.audience,published:p.published,publiclyVisible:p.publiclyVisible};
}

async function restricted(client:PoolClient, actor:CommandActor, list:Policy) {
  // Resolve both directions in the owner's snapshot, without exporting native
  // keys or the titles of somebody else's resources.
  const {rows} = await client.query<Connection>(`
    WITH edges AS (
      SELECT 'recommendation' AS kind,r.id,CASE WHEN o.display_values ? 'title' THEN coalesce(nullif(trim(o.display_values->>'title'),''),'Untitled item') ELSE e.title END AS title,NULL::uuid AS link,
        EXISTS(SELECT FROM collection_items j JOIN collections c ON c.id=j.collection_id
          WHERE j.recommendation_id=r.id AND j.collection_id<>$1 AND c.archived_at IS NULL AND NOT c.is_sample) AS removable
      FROM collection_items i JOIN recommendations r ON r.id=i.recommendation_id
      JOIN entities e ON e.id=r.entity_id
      LEFT JOIN recommendation_display_overrides o ON o.recommendation_id=r.id AND o.account_id=r.account_id
      WHERE i.collection_id=$1 AND r.account_id=$2 AND r.archived_at IS NULL AND NOT r.is_sample
      UNION ALL
      SELECT 'collection',c.id,c.title,l.id,true FROM collection_list_links l
      JOIN collections c ON c.id=CASE WHEN l.host_collection_id=$1 THEN l.linked_collection_id ELSE l.host_collection_id END
      WHERE $1 IN (l.host_collection_id,l.linked_collection_id) AND c.account_id=$2 AND c.archived_at IS NULL AND NOT c.is_sample
    ), checked AS MATERIALIZED (
      SELECT *,public.phase1_policy(kind,id,$3,$4,NULL) AS p FROM edges
    )
    SELECT p->>'audience' AS audience,(p->>'published')::boolean AS published,p->>'targetId' AS "targetId",(p->>'revision')::bigint::float8 AS revision,
      CASE WHEN count(*) OVER(PARTITION BY title)>1 THEN title||' ('||kind||' '||
        row_number() OVER(PARTITION BY title ORDER BY kind,id)||')' ELSE title END AS title,
      removable AS "canRemove",(p->>'discoverable')::boolean AS "canChangeVisibility",id AS "parentId",link AS "linkId"
    FROM checked WHERE (p->>'owner')::boolean AND (p->>'audience'<>'public'
      OR (kind='collection' AND NOT (p->>'publiclyVisible')::boolean))
    ORDER BY kind,title,id`,[list.parentId,list.ownerId,actor.userId,actor.sessionId]);
  return rows;
}

async function change(tx:CommandTx,actor:CommandActor,prior:Pick<Policy,"targetId"|"audience"|"published">&Partial<Pick<Policy,"kind"|"category"|"parentId">>,
  expected:number,audience:Audience,published:boolean) {
  const {client} = tx;
  if(prior.kind==="collection"&&prior.category==="guides"&&prior.parentId&&published&&(audience==="public"||audience==="link")){
    await client.query("SELECT id FROM collections WHERE id=$1 FOR UPDATE",[prior.parentId]);
    if(!(await guidePublication(client,prior.parentId)).canPublish)throw new CommandError("MAPPED_STOP_REQUIRED");
  }
  const {rows:[row]}=await client.query("SELECT public.phase1_change_access($1,$2,$3,$4,$5,$6) AS changed",
    [prior.targetId,actor.userId,actor.sessionId,expected,audience,published]);
  if (!row?.changed) throw new CommandError("NOT_FOUND");
  // An owner changing visibility has no other intended recipients at this stage.
  if (prior.audience!==audience || prior.published!==published)
    await enqueue(tx,{eventId:randomUUID(),targetId:prior.targetId,revision:Number(row.changed),type:"access",recipients:[]});
}

async function detach(client:PoolClient, list:Policy, edge:Connection) {
  if (edge.linkId) {
    await deleteListLink(client,list.ownerId,edge.linkId);
    await client.query("UPDATE collections SET revision=revision+1,updated_at=now() WHERE id=$1",[edge.parentId]);
    return;
  }
  const args=[list.parentId,edge.parentId];
  const pins=await client.query("DELETE FROM category_recommendation_pins WHERE collection_id=$1 AND recommendation_id=$2",args);
  if (pins.rowCount) await client.query("UPDATE account_category_pin_state SET revision=revision+1 WHERE account_id=$1 AND category=$2",[list.ownerId,list.category]);
  const deleted=await client.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",args);
  if (!deleted.rowCount) throw new CommandError("CONFLICT");
  await compactCollection(client,list.parentId);
  await client.query("UPDATE recommendations SET revision=revision+1,updated_at=now() WHERE id=$1",[edge.parentId]);
}

export function setupPhase1Access(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,sharingEnabled=false) {
  app.get("/api/explorers/v1/targets/collection/:collectionId/access",async(req,res)=>{
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestIdFor(req));
    if (!enabled) return void res.status(404).json({error:{code:"ACCESS_DISABLED"}});
    try {
      const actor=await requireViewer(req,auth,pool);
      const id=z.uuid().safeParse(req.params.collectionId);
      if (!id.success || actor.viewer.state!=="publisher") return void res.sendStatus(404);
      const client=await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const list=await ownerPolicy(client,actor,id.data,"collection");
        const edges=list ? await restricted(client,actor,list) : [];
        await client.query("COMMIT");
        if (!list) return void res.sendStatus(404);
        res.json({...describe(list),sharingEnabled,ownerId:list.ownerId,collectionId:list.parentId,
          connections:edges.map(({targetId,revision,title,canRemove,canChangeVisibility})=>
            ({targetId,revision,title,canRemove,canChangeVisibility}))});
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {client.release();}
    } catch(error) {sendActorError(req,res,error);}
  });

  app.patch("/api/explorers/v1/targets/:id/access",phase1Command({
    enabled,auth,pool,config,params:z.object({id:z.uuid()}),body:bodySchema,
    execute:async({actor,params,requestId,body})=>{
      const actions=body.connections ?? [];
      const publish=body.audience==="public" || body.audience==="link";
      if ((publish && body.published===false) || (actions.length && body.audience!=="public")
        || new Set(actions.map(a=>a.targetId.toLowerCase())).size!==actions.length) throw new CommandError("INVALID_INPUT");
      const initial=await ownerPolicy(pool,actor,params.id);
      if (!initial) throw new CommandError("NOT_FOUND");
      const accountId=initial.ownerId;
      const current=async(client:PoolClient)=>{
        const p=await ownerPolicy(client,actor,params.id);
        if (!p || p.ownerId!==accountId) throw new CommandError("NOT_FOUND");
        return p;
      };
      return runCommand({
        pool,actor,operation:"access.change",scopeId:initial.targetId,requestId,payload:body,
        expectedVersions:{target:body.expectedRevision},
        authorize:async(client)=>{await current(client);},
        readResult:async({client},receipt)=>{
          const p=await current(client);
          if (p.targetId!==receipt.resultRef || p.revision!==receipt.revision) throw new CommandError("CONFLICT");
          return describe(p);
        },
      },{logins:[actor.userId],accounts:[accountId],categories:CONTENT_CATEGORIES.map(category=>({accountId,category}))},
      async tx=>{
        const {client}=tx;
        const p=await current(client);
        if (actions.length && p.kind!=="collection") throw new CommandError("INVALID_INPUT");
        const edges=actions.length ? await restricted(client,actor,p) : [];
        const changes=actions.map(a=>{
          const edge=edges.find(e=>e.targetId===a.targetId);
          if (!edge || edge.revision!==a.expectedRevision ||
            !(a.action==="remove" ? edge.canRemove : edge.canChangeVisibility)) throw new CommandError("CONFLICT");
          return {edge,action:a.action};
        });
        await change(tx,actor,p,body.expectedRevision,body.audience,publish || (body.published ?? p.published));
        // Removals may compact neighbouring rows and advance their revisions.
        for (const {edge,action} of changes) if (action==="change-visibility")
          await change(tx,actor,edge,edge.revision,"public",true);
        for (const {edge,action} of changes) if (action==="remove") await detach(client,p,edge);
        const updated=await current(client);
        return {resultRef:p.targetId,revision:updated.revision};
      });
    },
  }));
}
