import {copyGuide,exportTripGuide} from "../application/phase1/planWriter";
import type { Express } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { saveInput, removeInput, copyInput, copyEdit } from "../../shared/phase1/saved";
import { AuthorizationError } from "../application/authorization";
import { CommandError, commandActor } from "../application/phase1/command";
import { copyList, readCopies, updateCopy } from "../application/phase1/copies";
import { readSaved, removeSaved, saveTarget } from "../application/phase1/saved";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { matchesViewerIntent } from "../http/viewerIntent";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";

export function setupPhase1Saved(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,guideCopies=false,tripExports=false) {
  const options = {enabled,auth,config,pool};
  const params = z.strictObject({targetId:z.uuid().toLowerCase()});
  app.get("/api/explorers/v1/viewer/saved",async(req,res)=>{
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestIdFor(req));
    if (!enabled) return void res.sendStatus(404);
    try {
      const viewer = await requireViewer(req,auth,pool);
      if (viewer.viewer.state !== "viewer" && viewer.viewer.state !== "publisher")
        throw new AuthorizationError(403,"FORBIDDEN","Saved unavailable");
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const actor = await commandActor(client,viewer.userId,viewer.sessionId);
        const items = await readSaved(client,actor);
        const copies = await readCopies(client,actor);
        await client.query("COMMIT");
        res.json({items,copies});
      } catch(error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    } catch(error) { sendActorError(req,res,error); }
  });
  app.put("/api/explorers/v1/viewer/saved/:targetId",phase1Command({
    ...options,params,body:saveInput,
    sessionPrecondition:(actor,header,body)=>body.scope!=="public-guide"||matchesViewerIntent(config.secret,actor,header),
    execute:({actor,params,body,requestId})=>saveTarget(actor,params.targetId,body,pool,requestId)
  }));
  app.delete("/api/explorers/v1/viewer/saved/:targetId",phase1Command({
    ...options,params,body:removeInput,
    execute:({actor,params,body,requestId})=>removeSaved(actor,params.targetId,body,pool,requestId)
  }));
  app.post("/api/explorers/v1/copies",phase1Command({
    ...options,enabled:enabled||guideCopies||tripExports,params:z.strictObject({}),body:copyInput,
    execute:({actor,body,requestId})=>{
      if(body.sourceKind==="trip"&&body.planRevision!==undefined){
        if(!tripExports)throw new CommandError("NOT_FOUND");
        return exportTripGuide(pool,actor,body.sourceId,body.revision,body.planRevision,requestId);
      }
      if(body.legacyRevision!==undefined&&guideCopies) return copyGuide(pool,actor,body.sourceId,body.revision,body.legacyRevision,requestId);
      if(!enabled||body.legacyRevision!==undefined)throw new CommandError("NOT_FOUND");
      return copyList(actor,body.sourceId,body.revision,pool,requestId);
    }
  }));
  app.put("/api/explorers/v1/copies/:draftId",phase1Command({
    ...options,params:z.strictObject({draftId:z.uuid().toLowerCase()}),body:copyEdit,
    execute:({actor,params,body,requestId})=>updateCopy(actor,params.draftId,body,pool,requestId)
  }));
}
