import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { z } from "zod";
import {seatDecision} from "../../shared/phase1/attendance";
import { CommandError } from "../application/phase1/command";
import {attendanceLogistics,decideParticipation} from "../application/phase1/participation";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";

import type {LogisticsKeys} from "../application/phase1/runs";

const params=z.strictObject({targetId:z.uuid().toLowerCase()});

export function setupParticipation(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,keys?:LogisticsKeys) {
  const guard:RequestHandler=(_req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if (!enabled) return void res.sendStatus(404);
    next();
  };
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  app.post("/api/explorers/v1/participation/:targetId/decision",guard,limit,phase1Command({
    pool,auth,config,enabled,params,body:seatDecision,
    execute:({actor,params,body,requestId})=>decideParticipation(pool,actor,params.targetId,body,requestId)
  }));
  app.get("/api/explorers/v1/participation/:targetId/logistics",guard,limit,async(req,res)=>{
    const requestId=requestIdFor(req);
    res.set("X-Request-Id",requestId);
    try {
      if(!keys) return void res.sendStatus(404);
      const actor=await requireViewer(req,auth,pool);
      if(actor.viewer.state==="restricted") throw new CommandError("FORBIDDEN");
      const parsed=params.safeParse(req.params);
      if(!parsed.success) throw new CommandError("NOT_FOUND");
      res.json(await attendanceLogistics(pool,actor,parsed.data.targetId,keys));
    } catch(error) {
      if(error instanceof CommandError)
        return void res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      sendActorError(req,res,error);
    }
  });
}
