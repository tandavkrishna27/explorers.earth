import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { z } from "zod";
import { offeringCreate, offeringEdit } from "../../shared/phase1/hosting";
import { CommandError } from "../application/phase1/command";
import { listOfferings, readOffering, saveOffering } from "../application/phase1/offerings";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";

import {runInput,runEdit,localTime} from "../../shared/phase1/runs";
import {possibleOffsets} from "../application/phase1/schedule";
import {listRuns,saveRun,type LogisticsKeys} from "../application/phase1/runs";

const params=z.strictObject({id:z.uuid().toLowerCase()});

export function setupHosting(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,keys?:LogisticsKeys) {
  const guard:RequestHandler=(_req,res,next)=>{
    res.set("Cache-Control","private, no-store");
    if (!enabled) return void res.sendStatus(404);
    next();
  };
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  const read:RequestHandler=async(req,res)=>{
    const requestId=requestIdFor(req);
    res.set("X-Request-Id",requestId);
    try {
      const actor=await requireViewer(req,auth,pool);
      if (actor.viewer.state!=="publisher") throw new CommandError("FORBIDDEN");
      if (req.params.id===undefined) return void res.json(await listOfferings(pool,actor));
      const parsed=params.safeParse(req.params);
      if (!parsed.success) throw new CommandError("NOT_FOUND");
      res.json(await readOffering(pool,actor,parsed.data.id));
    } catch (error) {
      if (error instanceof CommandError)
        return void res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      sendActorError(req,res,error);
    }
  };
  const options={pool,auth,config,enabled};
  const dates:RequestHandler=async(req,res)=>{
    const requestId=requestIdFor(req);
    res.set("X-Request-Id",requestId);
    try{
      if(!keys) return void res.sendStatus(404);
      const actor=await requireViewer(req,auth,pool);
      if(actor.viewer.state!=="publisher") throw new CommandError("FORBIDDEN");

      const parsed=params.safeParse(req.params);
      if(!parsed.success) throw new CommandError("NOT_FOUND");
      res.json(await listRuns(pool,actor,parsed.data.id,keys));
    }catch(error){
      if(error instanceof CommandError)
        return void res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      sendActorError(req,res,error);
    }
  };
  app.post("/api/explorers/v1/schedule/offsets",guard,limit,phase1Command({
    ...options,enabled:enabled&&!!keys,params:z.strictObject({}),
    body:z.strictObject({points:z.array(localTime.omit({offset:true})).min(1).max(202)}),
    execute:async({body})=>({offsets:body.points.map(possibleOffsets)})
  }));
  app.get("/api/explorers/v1/offerings/:id/runs",guard,limit,dates);
  app.post("/api/explorers/v1/offerings/:id/runs",guard,limit,phase1Command({
    ...options,enabled:enabled&&!!keys,params,body:runInput,
    execute:({actor,body,requestId,params})=>saveRun(actor,body,requestId,pool,keys!,{offeringId:params.id})
  }));
  app.patch("/api/explorers/v1/runs/:id",guard,limit,phase1Command({
    ...options,enabled:enabled&&!!keys,params,body:runEdit,
    execute:({actor,body,requestId,params})=>saveRun(actor,body,requestId,pool,keys!,{runId:params.id})
  }));
  app.get("/api/explorers/v1/offerings",guard,limit,read);
  app.get("/api/explorers/v1/offerings/:id",guard,limit,read);
  app.post("/api/explorers/v1/offerings",guard,limit,phase1Command({
    ...options,params:z.strictObject({}),body:offeringCreate,
    execute:({actor,body,requestId})=>saveOffering(actor,body,requestId,pool)
  }));
  app.patch("/api/explorers/v1/offerings/:id",guard,limit,phase1Command({
    ...options,params,body:offeringEdit,
    execute:({actor,body,requestId,params})=>saveOffering(actor,body,requestId,pool,params.id)
  }));
}
