import type { Express } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { AuthorizationError } from "../application/authorization";
import { type CommandActor, CommandError } from "../application/phase1/command";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";

const pageSchema = z.strictObject({
  cursor:z.uuid().optional(),
  limit:z.string().regex(/^([1-9]|[1-4][0-9]|50)$/).optional(),
});
const entry = z.strictObject({
  id:z.uuid(),eventId:z.uuid(),targetId:z.uuid(),type:z.string(),createdAt:z.string(),readAt:z.string().nullable(),
});

async function bell(pool:Pool,actor:CommandActor,before:string|null,count:number,mark:string|null) {
  const {rows} = await pool.query("SELECT b AS item FROM public.phase1_bell($1,$2,$3,$4,$5) AS b",
    [actor.userId,actor.sessionId,before,count,mark]);
  return rows.map(row=>entry.parse(row.item));
}

export function setupPhase1Notifications(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean) {
  app.get("/api/explorers/v1/viewer/notifications",async(req,res)=>{
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestIdFor(req));
    if (!enabled) return void res.sendStatus(404);
    try {
      const query = pageSchema.safeParse(req.query);
      if (!query.success) throw new AuthorizationError(422,"INVALID_INPUT","Invalid notification page");
      const actor = await requireViewer(req,auth,pool,query.data);
      if (actor.viewer.state!=="viewer" && actor.viewer.state!=="publisher")
        throw new AuthorizationError(403,"FORBIDDEN","Notifications are unavailable");
      const limit = Number(query.data.limit ?? 20);
      const rows = await bell(pool,actor,query.data.cursor ?? null,limit+1,null);
      res.json({items:rows.slice(0,limit),nextCursor:rows.length>limit ? rows[limit-1].id : null});
    } catch(error) {sendActorError(req,res,error);}
  });

  app.post("/api/explorers/v1/viewer/notifications/:id/read",phase1Command({
    enabled,auth,pool,config,params:z.object({id:z.uuid()}),body:z.object({}),
    execute:async({actor,params})=>{
      // The database checks current access and preserves the first read timestamp on retry.
      const [item] = await bell(pool,actor,null,1,params.id);
      if (!item) throw new CommandError("NOT_FOUND");
      return {item};
    },
  }));
}
