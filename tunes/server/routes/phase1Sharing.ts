import {randomBytes} from "node:crypto";
import type {Express,Request,RequestHandler,Response} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {invitationRoleSchema} from "../../shared/phase1/access";
import {CommandError} from "../application/phase1/command";
import type {SharingKeys} from "../application/phase1/invitations";
import {decide,exchange,manage,preview,roster,sharedView} from "../application/phase1/sharing";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requireViewer} from "../middleware/viewer";
import {sendActorError} from "../middleware/explorersPrincipal";

const params=z.object({id:z.uuid()});
const expectedRevision=z.int().positive();
const token=z.string().regex(/^[0-9a-f]{32}[A-Za-z0-9_-]{43}$/);
const evidence={token:token.optional(),reference:z.string().regex(/^[\w-]{32}$/).optional()};
const path="/api/explorers/v1/invitations/";
const cookie="ee_invite";

export function setupPhase1Sharing(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,keys?:SharingKeys,participation=false){
  const common={pool,auth,config,params,enabled:!!keys};
  const guard:RequestHandler=(req,res,next)=>{
    res.set("Cache-Control","private, no-store").set("Referrer-Policy","no-referrer");
    if(!keys) return void res.sendStatus(404);
    if(req.method==="POST"){
      const site=req.get("Sec-Fetch-Site");
      if(req.get("Origin")!==config.baseURL || (site && site!=="same-origin")) return void res.sendStatus(403);
      if(!req.is("application/json") || !z.uuid().safeParse(req.get("Idempotency-Key")).success || Object.keys(req.query).length)
        return void res.sendStatus(422);
    }
    next();
  };
  const limit=rateLimit({windowMs:60_000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  const handle=(fn:(req:Request,res:Response)=>Promise<unknown>):RequestHandler=>async(req,res)=>{
    try {res.json(await fn(req,res));}
    catch(error){
      if(error instanceof CommandError) res.status(error.status).json({error:{code:error.code}});
      else if(error instanceof z.ZodError) res.sendStatus(422);
      else sendActorError(req,res,error);
    }
  };

  app.post("/api/explorers/v1/targets/:id/links",guard,limit,phase1Command({...common,
    body:z.object({expectedRevision,action:z.enum(["issue","rotate","revoke"])}),
    execute:input=>manage(pool,keys!,config.baseURL,input,input.params.id,input.body)}));
  app.post("/api/explorers/v1/links/exchange",guard,limit,handle(async req=>{
    const data=z.strictObject({targetId:z.uuid(),token:z.string().regex(/^[\w-]{43}$/)}).parse(req.body);
    return exchange(pool,keys!,data.targetId,data.token);
  }));
  app.get("/api/explorers/v1/targets/:id/view",guard,limit,handle(async req=>{
    const {id}=params.parse(req.params);
    if(Object.keys(req.query).length) throw new CommandError("INVALID_INPUT");
    const proof=req.get("X-View-Proof");
    if(proof) return sharedView(pool,id,null,keys!.read("view",id,z.string().max(512).parse(proof)));
    return sharedView(pool,id,await requireViewer(req,auth,pool));
  }));
  app.post("/api/explorers/v1/targets/:id/invitations",guard,limit,phase1Command({...common,
    body:z.object({expectedRevision,email:z.string().trim().toLowerCase().pipe(z.email().max(254)),
      role:participation?invitationRoleSchema:invitationRoleSchema.exclude(['participant']),invitationId:z.uuid().optional(),generation:z.int().positive().optional()}),
    execute:input=>manage(pool,keys!,config.baseURL,input,input.params.id,input.body,participation)}));
  app.get("/api/explorers/v1/targets/:id/invitations",guard,limit,handle(async req=>{
    const {after,scope}=z.strictObject({after:z.uuid().optional(),scope:z.literal("access").optional()}).parse(req.query);
    return roster(pool,keys!,await requireViewer(req,auth,pool,{after,scope}),params.parse(req.params).id,after,participation&&scope!=="access");
  }));
  app.post("/api/explorers/v1/invitations/:id/exchange",guard,limit,handle(async(req,res)=>{
    const {id}=params.parse(req.params);
    const data=z.strictObject({token}).parse(req.body);
    if(!data.token.startsWith(id.replaceAll("-",""))) throw new CommandError("NOT_FOUND");
    const reference=randomBytes(24).toString("base64url");
    res.cookie(cookie,keys!.ticket("return",id+reference,data.token),{
      httpOnly:true,sameSite:"lax",secure:config.baseURL.startsWith("https:"),path:path+id,maxAge:600_000});
    return {reference};
  }));
  const proof=(req:Request,id:string,data:z.infer<ReturnType<typeof proofSchema>>)=>{
    if(data.token && !data.reference) return data.token;
    const value=req.cookies?.[cookie];
    if(!data.token && data.reference && typeof value==="string") return keys!.read("return",id+data.reference,value);
    throw new CommandError("NOT_FOUND");
  };
  app.post("/api/explorers/v1/invitations/:id/preview",guard,limit,(req,res,next)=>phase1Command({...common,
    body:proofSchema(),execute:({actor,params,body})=>preview(pool,keys!,actor,params.id,proof(req,params.id,body),participation)
  })(req,res,next));
  app.post("/api/explorers/v1/invitations/:id/decision",guard,limit,(req,res,next)=>phase1Command({...common,
    body:z.object({...evidence,action:z.enum(["accept","decline","revoke"]),
      expectedScheduleRevision:expectedRevision.optional(),expectedAccessRevision:expectedRevision.optional()}),
    execute:input=>decide(pool,keys!,input,input.params.id,input.body.action,
      input.body.action==="revoke"?undefined:proof(req,input.params.id,input.body),participation,{
        ...(input.body.expectedScheduleRevision && {expectedScheduleRevision:input.body.expectedScheduleRevision}),
        ...(input.body.expectedAccessRevision && {expectedAccessRevision:input.body.expectedAccessRevision}),
      })
  })(req,res,next));
  app.post("/api/explorers/v1/grants/:id/revoke",guard,limit,phase1Command({...common,body:z.object({}),
    execute:input=>decide(pool,keys!,input,input.params.id,"surrender")}));
}
function proofSchema(){return z.object(evidence);}
