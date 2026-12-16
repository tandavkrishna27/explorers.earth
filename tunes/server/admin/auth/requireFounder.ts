import { randomUUID,timingSafeEqual } from "node:crypto";
import { Router,json,type Request,type Response } from "express";
import { adminApi } from "./attempts";
import { AdminError,AdminImage,type AdminEndpoint } from "../endpoints";
import { clearSession,readToken,type Live,type Sessions } from "./sessions";
import { loadSettings } from "../settings";
import { z } from "zod";

export function privateResponse(res:Response) {
  res.set({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
    "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'","X-Robots-Tag":"noindex, nofollow"});
}
export function sendFailure(res:Response,error:unknown) {
  const e=error instanceof AdminError?error:null;
  const status=e?.status??((error as {status?:number})?.status===403?403:503);
  if(!res.headersSent)res.status(status).json({code:e?.code??(status===403?"DENIED":"UNAVAILABLE"),requestId:randomUUID()});
}
const required=()=>new AdminError(401,"SESSION_REQUIRED");
const deny=()=>new AdminError(403,"DENIED");
export function checkProof(live:Live,session:unknown,generation:unknown,proof:unknown){
  if(session!==live.ctx.sessionId||generation!==live.ctx.sessionGeneration||typeof proof!=="string"||
    !/^[A-Za-z0-9_-]{43}$/.test(proof)||!timingSafeEqual(Buffer.from(proof),Buffer.from(live.session.csrf)))throw deny();
}
export async function requireFounder(req:Request,res:Response,sessions:Sessions,origin:string,workload:AdminEndpoint["workload"]){
  const abort=new AbortController();
  res.once("close",()=>abort.abort());
  const live=await sessions.resolve(readToken(req),abort.signal,workload==="aggregate");
  if(!live)throw required();
  if(req.path!=="/session"||req.method!=="GET"){
    if(req.method!=="GET"&&req.get("origin")!==origin)throw deny();
    checkProof(live,req.get("X-Admin-Session"),req.get("X-Admin-Generation"),req.get("X-Admin-CSRF"));
  }
  return live;
}

export function workspaceRouter({sessions,origin,endpoints}:{sessions:Sessions;origin:string;endpoints:AdminEndpoint[]}){
  const router=Router({caseSensitive:true,strict:true});
  router.use((req,res,next)=>{
    privateResponse(res);
    if(req.originalUrl!==adminApi+req.path||req.path.includes("//"))return sendFailure(res,new AdminError(400,"INVALID_REQUEST"));
    if(req.method!=="GET"&&req.method!=="POST")return sendFailure(res,new AdminError(405,"METHOD_NOT_ALLOWED"));
    if((req.get("origin")&&req.get("origin")!==origin)||
      (req.get("sec-fetch-site")&&!["none","same-origin"].includes(req.get("sec-fetch-site")!)))return sendFailure(res,deny());
    if(req.method==="POST"&&!req.is("application/json"))return sendFailure(res,new AdminError(400,"INVALID_REQUEST"));
    next();
  },json({limit:"32kb",strict:true}));
  const routes:AdminEndpoint[]=[
    {method:"GET",path:"/session",handler:async()=>null},
    {method:"GET",path:"/access",handler:ctx=>loadSettings(ctx,sessions.keys)},
    ...["/logout","/activity","/sessions/revoke"].map(path=>({method:"POST" as const,path,handler:async()=>null})),
    ...endpoints
  ];
  const seen=new Set<string>();
  for(const route of routes){
    if(!/^\/[a-z][\w\-/:]*$/.test(route.path)||seen.has(route.method+" "+route.path))throw Error("Invalid private route");
    seen.add(route.method+" "+route.path);
    const resource=router.route(route.path);
    const method=route.method==="GET"?"get":"post";
    resource[method](async(req,res)=>{
      try{
        if(req.method!==route.method)throw new AdminError(405,"METHOD_NOT_ALLOWED");
        if(route.path==="/logout"&&req.get("origin")===origin) {
          const token=readToken(req);
          const live=await sessions.resolve(token);
          if(live){
            checkProof(live,req.get("X-Admin-Session"),req.get("X-Admin-Generation"),req.get("X-Admin-CSRF"));
            await sessions.change(live,"logout");
          }
          clearSession(res);res.status(204).end();return;
        }
        const live=await requireFounder(req,res,sessions,origin,route.workload);
        res.set({"X-Admin-Generation":live.ctx.sessionGeneration,"X-Admin-Session":live.ctx.sessionId});
        if(route.path==="/session"){res.json(live.session);return;}
        if(route.path==="/logout")throw deny();
        if(route.path==="/activity"){res.json((await sessions.change(live,"activity")).session);return;}
        if(route.path==="/sessions/revoke"){
          const input=z.strictObject({sessionId:z.uuid()}).safeParse(req.body);
          if(!input.success||input.data.sessionId===live.ctx.sessionId)throw new AdminError(422,"INVALID_TARGET");
          await sessions.change(live,"revoke",input.data.sessionId);res.status(204).end();return;
        }
        const value=await route.handler(live.ctx,req.body,req.params as Record<string,string>);
        if(live.ctx.signal.aborted)return;
        const final=await sessions.resolve(readToken(req),live.ctx.signal);
        if(!final || final.ctx.sessionId!==live.ctx.sessionId || final.ctx.sessionGeneration!==live.ctx.sessionGeneration ||
          final.ctx.grantId!==live.ctx.grantId || final.ctx.grantVersion!==live.ctx.grantVersion)throw required();
        if(live.ctx.signal.aborted)return;
        route.beforeSend?.(final.ctx,req.body);
        if(value instanceof AdminImage){
          res.set({"Cross-Origin-Resource-Policy":"same-origin","Content-Type":value.type});
          res.send(value.data);return;
        }
        res.json(value);
      }catch(e){sendFailure(res,e);}
    });
  }
  for(const path of new Set(routes.map(r=>r.path)))router.all(path,(_req,res)=>sendFailure(res,new AdminError(405,"METHOD_NOT_ALLOWED")));
  router.use((_req,res)=>sendFailure(res,new AdminError(404,"UNAVAILABLE")));
  router.use((_error:unknown,_req:Request,res:Response,_next:import("express").NextFunction)=>
    sendFailure(res,new AdminError(400,"INVALID_REQUEST")));
  return router;
}
