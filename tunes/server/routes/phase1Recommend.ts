import type {Express,RequestHandler} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {recommendExperienceBody} from "../../shared/phase1/recommendExperience";
import {recommendExperience} from "../application/phase1/recommendExperience";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requireActor,sendActorError} from "../middleware/explorersPrincipal";
import {publicProfileGate} from "../publicProfile/publicProfilePolicy";

// This editor writes only escaped paragraphs. Decode once for plain React text.
function plainNote(html:string|null):string|null {
  if(!html) return null;
  return html.replace(/<\/p>\s*<p>/g,"\n").replace(/<[^>]*>/g,"")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"')
    .replace(/&#(?:39|x27);/gi,"'").replace(/&amp;/g,"&");
}

// One owner snapshot. Neither a draft nor a proposed provider is a public listing.
export async function recommendationEditor(pool:Pool,accountId:string) {
  const {rows:[row]}=await pool.query(`
    WITH lists AS MATERIALIZED (
      SELECT id,title,revision,display_order FROM collections
      WHERE account_id=$1 AND category='experiences' AND archived_at IS NULL
        AND visibility='private' AND publication_state='draft' AND NOT is_sample
    ), places AS (
      SELECT DISTINCT e.id,e.title FROM recommendations r
      JOIN entities e ON e.id=r.entity_id AND e.kind='place'
      JOIN collection_items i ON i.recommendation_id=r.id
      JOIN collections c ON c.id=i.collection_id AND c.account_id=$1
      WHERE r.account_id=$1 AND r.category='places' AND r.archived_at IS NULL
        AND NOT r.is_sample AND NOT c.is_sample AND c.archived_at IS NULL
    ), items AS (
      SELECT l.id AS "listId",r.id AS "recommendationId",s.target_id AS "targetId",
        CASE WHEN d.archived_at IS NULL AND f.active AND
          (d.approved_at<=now() OR (d.approved_at IS NULL AND d.contributed_by=$1))
          THEN d.reviewed_title ELSE 'Unavailable experience' END AS title,r.revision,r.note->>'html' AS note,
        x.source_url AS "sourceUrl",x.self_guided AS "selfGuided",p.title AS "placeTitle",
        a.display_name AS "suggestedProvider", x.suggestion_value AS "providerSuggestion",
        i.display_order AS position
      FROM lists l JOIN collection_items i ON i.collection_id=l.id
      JOIN recommendations r ON r.id=i.recommendation_id AND r.account_id=$1
      JOIN live_endorsements s ON s.collection_id=l.id AND s.recommendation_id=r.id
      JOIN experience_entity_details d ON d.target_id=s.target_id AND d.entity_id=r.entity_id
      JOIN experience_families f ON f.code=d.family
      JOIN experience_recommendation_context x ON x.recommendation_id=r.id
      LEFT JOIN places p ON p.id=x.contextual_place
      LEFT JOIN experience_assignments proposal ON proposal.id=x.reported_assignment
        AND proposal.status='proposed' AND proposal.reported_by=r.account_id
      LEFT JOIN creator_accounts a ON a.id=proposal.provider_id AND ${publicProfileGate}
      WHERE r.category='experiences' AND r.publication_state='draft'
        AND NOT r.is_sample AND r.archived_at IS NULL
    )
    SELECT (SELECT json_agg(json_build_object('id',id,'title',title,'revision',revision)
            ORDER BY display_order,id) FROM lists) lists,
           (SELECT json_agg(items ORDER BY "listId",position) FROM items) items,
           (SELECT json_agg(places ORDER BY title,id) FROM places) places`,[accountId]);
  return {lists:row.lists??[],places:row.places??[],
    items:(row.items??[]).map((item:{note:string|null})=>({...item,note:plainNote(item.note)}))};
}

export function setupPhase1Recommend(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,connectionsEnabled=false) {
  const guard:RequestHandler=(_req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if(!enabled) return void res.sendStatus(404);
    next();
  };
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  app.get("/api/explorers/v1/experience-recommendations",guard,limit,async(req,res)=>{
    try {
      const actor=await requireActor(req,auth,pool);
      if(Object.keys(req.query).length) return res.sendStatus(400);
      res.json(await recommendationEditor(pool,actor.accountId));
    } catch(error){sendActorError(req,res,error);}
  });
  app.post("/api/explorers/v1/experience-recommendations",guard,limit,phase1Command({
    pool,auth,config,enabled,params:z.object({}),body:connectionsEnabled ? recommendExperienceBody : recommendExperienceBody.omit({connections:true}),
    execute:({actor,requestId,body})=>recommendExperience(actor,{...body,requestId},pool)
  }));
}
