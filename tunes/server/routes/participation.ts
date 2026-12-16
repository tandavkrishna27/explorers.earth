import {readHosted} from "../publicProfile/publicHostingProjection";
import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { z } from "zod";
import {seatDecision} from "../../shared/phase1/attendance";
import { CommandError } from "../application/phase1/command";
import {attendanceLogistics,decideParticipation,participationRoster,participationStatus} from "../application/phase1/participation";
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
  function read(kind:"logistics"|"roster"|"status"):RequestHandler {
    return async(req,res)=>{

    const requestId=requestIdFor(req);
    res.set("X-Request-Id",requestId);
    try {
      if(kind==="logistics"&&!keys) return void res.sendStatus(404);
      const query=z.strictObject({cursor:z.uuid().optional()}).safeParse(req.query);
      if(!query.success||(kind!=="roster"&&query.data.cursor)) throw new CommandError("INVALID_INPUT");
      const actor=await requireViewer(req,auth,pool,query.data);
      if(actor.viewer.state==="restricted") throw new CommandError("FORBIDDEN");
      const parsed=params.safeParse(req.params);
      if(!parsed.success) throw new CommandError("NOT_FOUND");
      const {targetId}=parsed.data;
      if(kind==="roster") res.json(await participationRoster(pool,actor,targetId,query.data.cursor));
      else if(kind==="status") res.json(await participationStatus(pool,actor,targetId));
      else res.json(await attendanceLogistics(pool,actor,targetId,keys!));
    } catch(error) {
      if(error instanceof CommandError)
        return void res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      sendActorError(req,res,error);
    }
    };
  }
  app.get("/api/explorers/v1/participation/:targetId/logistics",guard,limit,read("logistics"));
  app.get("/api/explorers/v1/participation/:targetId/roster",guard,limit,read("roster"));
  app.get("/api/explorers/v1/participation/:targetId/status",guard,limit,read("status"));
  app.get("/api/explorers/v1/public/hosted/:targetId",guard,limit,async(req,res)=>{
    try {
      const parsed=params.safeParse(req.params);
      if(!parsed.success) return void res.sendStatus(404);
      const result=await readHosted(pool,parsed.data.targetId);
      if(!result) return void res.sendStatus(404);
      res.json(result);
    } catch(error){sendActorError(req,res,error);}
  });
}
