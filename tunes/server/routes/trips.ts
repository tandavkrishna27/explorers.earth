import {updateTrip} from "../application/phase1/trips";
import type {Express} from "express";
import type {Pool} from "pg";
import {rateLimit} from "express-rate-limit";
import {z} from "zod";
import {tripInput,tripPlanPageQuery,tripUpdate} from "../../shared/phase1/trips";
import {createTrip,listTrips,readTrip} from "../application/phase1/tripCopy";
import {CommandError} from "../application/phase1/command";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requestIdFor} from "../http/requestId";
import {sendActorError} from "../middleware/explorersPrincipal";
import {requireViewer} from "../middleware/viewer";

export function setupTrips(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean){
  const limit=rateLimit({windowMs:60000,limit:30,standardHeaders:"draft-7",legacyHeaders:false});
  const params=z.strictObject({id:z.uuid().toLowerCase()});
  app.post("/api/explorers/v1/trips",limit,phase1Command({
    pool,auth,config,enabled,params:z.strictObject({}),body:tripInput,
    execute:({actor,body,requestId})=>createTrip(pool,actor,body,requestId)
  }));
  const read=async(req:import("express").Request,res:import("express").Response)=>{
    const requestId=requestIdFor(req);
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestId);
    try {
      if(!enabled) throw new CommandError("NOT_FOUND");
      const page=tripPlanPageQuery.safeParse(req.params.id===undefined?{}:req.query);
      if(!page.success)throw new CommandError("INVALID_INPUT");
      const continuation=page.data;
      const actor=await requireViewer(req,auth,pool,continuation?{
        afterOrder:String(continuation.afterOrder),tripRevision:String(continuation.tripRevision),
        collectionRevision:String(continuation.collectionRevision),
      }:undefined);
      if(actor.viewer.state!=="publisher") throw new CommandError("NOT_FOUND");
      if(req.params.id===undefined) {
        res.json(await listTrips(pool,actor));
        return;
      }
      const parsed=params.safeParse(req.params);
      if(!parsed.success) throw new CommandError("NOT_FOUND");
      res.json(await readTrip(pool,actor,parsed.data.id,continuation));
    }catch(error){
      if(error instanceof CommandError){
        res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      }else sendActorError(req,res,error);
    }
  };
  app.patch("/api/explorers/v1/trips/:id",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripUpdate,
    execute:({actor,body,params,requestId})=>updateTrip(pool,actor,params.id,body,requestId)
  }));
  app.get("/api/explorers/v1/trips",limit,read);
  app.get("/api/explorers/v1/trips/:id/plan",limit,read);
}
