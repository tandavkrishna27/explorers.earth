import type {Express,RequestHandler} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {connectionEdits,type ConnectionEdits} from "../../shared/phase1/connections";
import {CommandError,runCommand,type CommandActor} from "../application/phase1/command";
import {applyConnections,readConnections,unlinkConnection} from "../application/phase1/connections";
import type {ConnectionActor} from "../application/phase1/connectionParent";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requireActor,sendActorError} from "../middleware/explorersPrincipal";

const params=z.object({id:z.uuid().toLowerCase()});
const search=z.strictObject({source:z.literal("list").optional(),q:z.string().trim().min(1).max(120).regex(/^[^\x00]*$/)});

async function ownTarget(client:PoolClient,kind:"target"|"collection"|"recommendation",id:string,actor:ConnectionActor) {
  const {rows:[row]}=await client.query("SELECT public.phase1_policy($1,$2,$3,$4,NULL) AS policy",
    [kind,id,actor.userId,actor.sessionId]);
  const policy=row?.policy;
  if(!policy?.owner || policy.ownerId!==actor.accountId || policy.sessionVersion!==actor.sessionVersion)
    throw new CommandError("NOT_FOUND");
  return policy.targetId as string;
}

async function change(pool:Pool,actor:CommandActor,requestId:string,id:string,edits?:ConnectionEdits) {
  let owner:ConnectionActor;
  return runCommand<unknown>({
    pool,actor,requestId,scopeId:id,operation:edits?"connections.add":"connections.unlink",
    expectedVersions:{},payload:edits??{},
    async authorize(client) {
      const {rows:[row]}=await client.query(`SELECT b.account_id FROM initial_account_bindings b
        JOIN account_memberships m USING(account_id,user_id) JOIN creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=$1 AND m.role='owner' AND a.status='active' FOR SHARE OF b,m,a`,[actor.userId]);
      if(!row) throw new CommandError("FORBIDDEN");
      owner={...actor,accountId:row.account_id};
      if(edits) await ownTarget(client,"target",id,owner);
    },
    async readResult({client}) {
      if(!edits) return {removed:true};
      return readConnections(client,id,owner);
    },
  },{logins:[actor.userId]},async({client})=>{
    try {
      if(edits) await applyConnections(client,owner,id,edits);
      else await unlinkConnection(client,owner,id);
    } catch(error) {
      if(["23503","23505","23514"].includes((error as {code?:string}).code??"")) throw new CommandError("CONFLICT");
      throw error;
    }
    return {resultRef:id,revision:0};
  });
}

// Search titles only after applying display overrides. Require both policies
// on this exact membership, even if another path to the tip is public.
export async function searchTips(pool:Pool,actor:ConnectionActor,q:string,catalog:boolean,source?:"list") {
  const {rows}=await pool.query(`
    WITH candidates AS (
      SELECT r.id,i.collection_id,c.title AS list_title,a.display_name AS author,e.kind::text AS kind,
        CASE WHEN d.entity_id IS NOT NULL THEN d.reviewed_title
             WHEN o.display_values ? 'title' THEN coalesce(nullif(trim(o.display_values->>'title'),''),'Untitled item')
             ELSE e.title END AS title
      FROM recommendations r JOIN live_endorsements i ON i.recommendation_id=r.id
      JOIN collections c ON c.id=i.collection_id
      LEFT JOIN experience_entity_details d ON d.entity_id=r.entity_id
      JOIN entities e ON e.id=r.entity_id JOIN creator_accounts a ON a.id=r.account_id
      LEFT JOIN recommendation_display_overrides o ON o.recommendation_id=r.id AND o.account_id=r.account_id
      WHERE r.archived_at IS NULL AND NOT r.is_sample AND (r.category<>'experiences' OR
        ($5::boolean AND d.approved_at<=now() AND d.archived_at IS NULL AND EXISTS(SELECT FROM experience_families WHERE code=d.family AND active)))
    ), matches AS MATERIALIZED (
      SELECT *,public.phase1_policy('recommendation',id,$1,$2,NULL) AS tip,
        public.phase1_policy('collection',collection_id,$1,$2,NULL) AS path
      FROM candidates WHERE strpos(lower(title),lower($3))>0
    )
    SELECT tip->>'targetId' AS "targetId",collection_id AS "collectionId",list_title AS "collectionTitle",title,author,kind
    FROM matches WHERE (tip @> '{"owner":true}' OR tip @> '{"publiclyVisible":true}')
      AND (path @> '{"owner":true}' OR path @> '{"publiclyVisible":true}')
    UNION ALL
    SELECT p->>'targetId',NULL,NULL,c.title,a.display_name,'collection'
    FROM collections c JOIN creator_accounts a ON a.id=c.account_id
    CROSS JOIN LATERAL (SELECT public.phase1_policy('collection',c.id,$1,$2,NULL) AS p OFFSET 0) access
    WHERE c.account_id=$4 AND (NOT $6::boolean OR c.category<>'experiences') AND strpos(lower(c.title),lower($3))>0 AND p @> '{"owner":true}'
    UNION ALL
    SELECT d.target_id::text,NULL,NULL,d.reviewed_title,NULL,'experience'
    FROM experience_entity_details d JOIN experience_families f ON f.code=d.family
    WHERE $5::boolean AND d.approved_at<=now() AND d.archived_at IS NULL AND f.active
      AND public.phase1_public('entity',d.entity_id) AND strpos(lower(d.reviewed_title),lower($3))>0
    ORDER BY title,"targetId","collectionId" LIMIT 25`,[actor.userId,actor.sessionId,q,actor.accountId,catalog,source==="list"]);
  return {items:rows};
}

export function setupPhase1Connections(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,catalog=false,hosting=false) {
  const gate=(allowed:boolean):RequestHandler=>(_req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(!allowed) return void res.sendStatus(404);
    next();
  };
  const guard=gate(enabled);
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  const read=(kind:"target"|"collection"|"recommendation"|"search"):RequestHandler=>async(req,res)=>{
    try {
      const a=await requireActor(req,auth,pool);
      if(a.credential.kind!=="web-session") throw new CommandError("FORBIDDEN");
      const actor={userId:a.userId,accountId:a.accountId,sessionId:a.credential.sessionId,sessionVersion:a.credential.sessionVersion};
      if(kind==="search") {
        const query=search.safeParse(req.query);
        if(!query.success) return void res.sendStatus(400);
        return void res.json(await searchTips(pool,actor,query.data.q,catalog,query.data.source));
      }
      const parsed=params.safeParse(req.params);
      if(!parsed.success || Object.keys(req.query).length) return void res.sendStatus(400);
      const client=await pool.connect();
      let discard=false;
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const targetId=await ownTarget(client,kind,parsed.data.id,actor);
        const result=await readConnections(client,targetId,actor);
        await client.query("COMMIT");
        res.json({targetId,...result});
      } catch(error) {
        await client.query("ROLLBACK").catch(()=>{discard=true;});
        throw error;
      } finally { client.release(discard); }
    } catch(error) {
      if(error instanceof CommandError) return void res.sendStatus(error.status);
      sendActorError(req,res,error);
    }
  };
  app.get("/api/explorers/v1/connections/search",gate(enabled||hosting),limit,read("search"));
  app.get("/api/explorers/v1/targets/:id/connections",guard,limit,read("target"));
  app.get("/api/explorers/v1/collections/:id/connections",guard,limit,read("collection"));
  app.get("/api/explorers/v1/recommendations/:id/connections",guard,limit,read("recommendation"));
  app.post("/api/explorers/v1/targets/:id/connections",guard,limit,phase1Command({
    pool,auth,config,enabled,params,body:connectionEdits,
    execute:({actor,requestId,params,body})=>change(pool,actor,requestId,params.id,body)
  }));
  app.delete("/api/explorers/v1/connections/:id",guard,limit,phase1Command({
    pool,auth,config,enabled,params,body:z.object({}),
    execute:({actor,requestId,params})=>change(pool,actor,requestId,params.id)
  }));
}
