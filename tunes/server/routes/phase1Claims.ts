import type {Express,RequestHandler} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {claimOfferSchema} from "../../shared/phase1/claims";
import {claim,attempt,offer} from "../application/phase1/claims";
import type {ClaimProvider} from "../application/phase1/claimProof";
import {CommandError} from "../application/phase1/command";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requireViewer} from "../middleware/viewer";
import {sendActorError} from "../middleware/explorersPrincipal";

export function setupPhase1Claims(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,provider?:ClaimProvider){
  const guard:RequestHandler=(_req,res,next)=>{
    res.set("Cache-Control","private, no-store").set("Referrer-Policy","no-referrer");
    if(!provider) return void res.sendStatus(404);
    next();
  };
  const limit=rateLimit({windowMs:60000,limit:30,standardHeaders:"draft-7",legacyHeaders:false});
  const read=(operation:"current"|"status"|"offer"):RequestHandler=>async(req,res)=>{
    try{
      if(Object.keys(req.query).length) throw new CommandError("INVALID_INPUT");
      const id=operation==="current"?null:operation==="offer"?claimOfferSchema.shape.handle.parse(req.params.id):z.uuid().parse(req.params.id);
      if(operation==="offer" && id) return void res.json(await offer(pool,id,provider!.issuer));
      const actor=await requireViewer(req,auth,pool);
      res.json(await attempt(pool,actor,id));
    } catch(error){
      if(error instanceof CommandError) res.status(error.status).json({error:{code:error.code}});
      else if(error instanceof z.ZodError) res.sendStatus(404);
      else sendActorError(req,res,error);
    }
  };
  const common={pool,auth,config,enabled:!!provider,params:z.object({id:z.uuid()})};
  app.get("/api/explorers/v1/public/profiles/:id/claim-offer",guard,limit,read("offer"));
  app.get("/api/explorers/v1/claims/current",guard,limit,read("current"));
  app.get("/api/explorers/v1/claims/:id",guard,limit,read("status"));
  app.post("/api/explorers/v1/claims",guard,limit,phase1Command({...common,params:z.object({}),
    body:claimOfferSchema,
    execute:({actor,requestId,body})=>claim(pool,provider!,actor,requestId,{op:"open",body})}));
  app.post("/api/explorers/v1/claims/:id/cancel",guard,limit,phase1Command({...common,body:z.object({}),
    execute:({actor,requestId,params})=>claim(pool,provider!,actor,requestId,{op:"cancel",id:params.id})}));
  app.post("/api/explorers/v1/claims/:id/complete",guard,limit,phase1Command({...common,
    body:z.object({proofRef:z.string().regex(/^[a-zA-Z0-9_-]{32,256}$/)}),
    execute:({actor,requestId,params,body})=>claim(pool,provider!,actor,requestId,{op:"complete",id:params.id,proofRef:body.proofRef})}));
}
