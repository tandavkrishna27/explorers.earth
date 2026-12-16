import type { Pool } from "pg";
import type { Audience } from "../../../shared/phase1/access";
import type { CommandActor } from "./command";

export type Policy = {
  kind:"profile"|"collection"|"recommendation"|"trip"; targetId:string; parentId:string; ownerId:string;
  category:string|null; audience:Audience; published:boolean; revision:number; sessionVersion:number|null;
  owner:boolean; editor:boolean; viewer:boolean; linked:boolean; publiclyVisible:boolean; discoverable:boolean;
};
type Db = Pick<Pool,"query">;
type Context = { scoped?:boolean; collectionId?:string; linkDigest?:Buffer };
type Operation = "read"|"edit"|"manage";
const deny = {allowed:false,fields:[],capabilities:{edit:false,manage:false}} as const;

/** One snapshot includes the exact containing list. No alternate membership can
 * prove this path. Callers may supply only a server-derived proof digest. */
async function resolve(db:Db, actor:CommandActor|null, kind:"target"|"collection", id:string, ctx:Context) {
  const {rows:[row]} = await db.query<{policy:Policy|null; path:Policy|null}>(`
    WITH requested AS MATERIALIZED (SELECT public.phase1_policy($1,$2,$3,$4,$5) AS p)
    SELECT p AS policy, CASE WHEN p->>'kind'='recommendation' AND EXISTS(
      SELECT FROM public.collection_items i WHERE i.collection_id=$6 AND i.recommendation_id=(p->>'parentId')::uuid
      AND i.account_id=(p->>'ownerId')::uuid AND i.category=p->>'category'
    ) THEN public.phase1_policy('collection',$6,$3,$4,$5) END AS path FROM requested`,
  [kind,id,actor?.userId ?? null,actor?.sessionId ?? null,ctx.linkDigest ?? null,ctx.collectionId ?? null]);
  return row;
}

export function permits(p:Policy|null, actor:CommandActor|null, op:Operation, ctx:Context) {
  if (!p || p.category === "experiences" || (actor && p.sessionVersion !== actor.sessionVersion)) return false;
  if (p.owner) return true;
  if (op === "manage") return false;
  if (op === "edit") return !!ctx.scoped && p.audience === "invited" && p.editor;
  return p.published && (p.publiclyVisible || p.linked || p.viewer);
}

export async function authorize(tx:Db, actor:CommandActor|null, targetId:string, operation:Operation, context:Context={}) {
  const {policy:p,path} = await resolve(tx,actor,"target",targetId,context);
  if (!p || !permits(p,actor,operation,context)) return deny;
  if (p.kind === "recommendation" && (context.collectionId || !p.owner) && !permits(path,actor,"read",context)) return deny;
  const edit = permits(p,actor,"edit",context);
  return {allowed:true, fields:p.owner ? ["published","working","management"] :
    operation === "edit" ? ["description","photos","itinerary"] : ["published"],
    capabilities:{edit,manage:p.owner}} as const;
}

export async function ownerPolicy(tx:Db, actor:CommandActor, id:string, kind:"collection"|"target"="target") {
  const {policy} = await resolve(tx,actor,kind,id,{});
  return policy && permits(policy,actor,"manage",{}) ? policy : null;
}
