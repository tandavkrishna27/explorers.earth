import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Express, Request, RequestHandler, Response } from "express";
import { createSupport, SupportError, type SupportCaller, type SupportOptions } from "../application/support";

const prefix="/api/explorers/v1/support";
const cookie="__Secure-ee_help";
const contextBody=z.strictObject({source:z.enum(["contact","dashboard"])});
const ackBody=z.strictObject({acknowledgement:z.string().max(96)});
const cursor=z.strictObject({cursor:z.string().regex(/^[1-9]\d{0,7}$/).optional()});
const conversationCursor=z.strictObject({cursor:z.string().max(83).optional()});
type Operation="context"|"notices"|"chat"|"chatSync"|"chatSend"|"conversation"|"list"|"read"|"submit"|"reply"|"ack";
type Lookup=(request:Request)=>Promise<Extract<SupportCaller,{userId:string}>|null>;

function failure(response:Response,status:number){
  response.set("Cache-Control","private, no-store").status(status).json({code:status===404?"NOT_FOUND":"REQUEST_UNAVAILABLE"});
}

// Bounded, expiring counters for the single-process rollout. A keyed
// network budget still applies if a visitor repeatedly discards cookies.
function limiter(secret:string){
  const buckets=new Map<string,{expires:number;count:number}>();
  return (kind:"session"|"network",subject:string,writing:boolean,now=Date.now())=>{
    for(const [period,quota] of [[60_000,writing?6:18],[3_600_000,writing?30:180]]){
      const number=Math.floor(now/period);
      const key=createHmac("sha256",Buffer.from(secret,"hex"))
        .update(JSON.stringify([kind,subject,writing,period,number])).digest("hex");
      const bucket=buckets.get(key)??{expires:(number+1)*period,count:0};
      if(buckets.size>=16_384){
        for(const [name,entry] of buckets)if(entry.expires<=now)buckets.delete(name);
        if(buckets.size>=16_384&&!buckets.has(key))return 60;
      }
      buckets.set(key,bucket);
      if(++bucket.count>quota*(kind==="network"?2:1))return Math.ceil((bucket.expires-now)/1000);
    }
    return 0;
  };
}

export function setupSupportRoutes(app:Express,options:SupportOptions,readSession:Lookup) {
  if(options.inbox!==true)return;
  // Invalid optional credentials must never prevent an ordinary login.
  let service:ReturnType<typeof createSupport>;
  try{service=createSupport(options);}catch{return;}
  const allow=limiter(options.bindingKey);
  const wrong:RequestHandler=(_req,res)=>failure(res,405);
  const handle=(op:Operation):RequestHandler=>async(req,res)=>{
    res.set({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
    try{
      const get=op==="read"||op==="list"||op==="notices"||op==="conversation"||op==="chat"||op==="chatSync";
      if(req.method!==(get?"GET":"POST"))return failure(res,405);
      if((!get&&req.get("origin")!==options.origin)||(req.get("origin")&&req.get("origin")!==options.origin)||
        (req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return failure(res,403);
      if(req.headers.authorization||req.headers["x-user-id"]||req.headers["x-account-id"])return failure(res,401);
      if(!get&&(!req.is("application/json")||!req.body||Object.keys(req.query).length))return failure(res,422);
      if(!get&&Buffer.byteLength(JSON.stringify(req.body))>16_384)return failure(res,413);
      const query=(op==="conversation"||op==="chatSync" ? conversationCursor : cursor).safeParse(req.query);
      if(!query.success||(["notices","chat"].includes(op)&&Object.keys(req.query).length))return failure(res,422);
      const writing=["submit","reply","ack","chatSend"].includes(op);
      const wait=allow("network",req.ip??req.socket.remoteAddress??"unknown",writing);
      if(wait){res.set("Retry-After",String(wait));return failure(res,429);}
      const user=await readSession(req);
      let caller:SupportCaller;
      if(user){
        caller=user;
      }else{
        const values=(req.headers.cookie??"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(cookie+"="));
        let guest=values.length===1?values[0].slice(cookie.length+1):"";
        if(!/^[A-Za-z0-9_-]{43}$/.test(guest)){
          if(op!=="context")return failure(res,op==="submit"?401:404);
          guest=randomBytes(32).toString("base64url");
          res.cookie(cookie,guest,{httpOnly:true,secure:true,sameSite:"strict",path:prefix,maxAge:24*3_600_000});
        }
        caller={guest};
      }
      const delay=allow("session",user?.sessionToken??("guest" in caller?caller.guest:""),writing);
      if(delay){res.set("Retry-After",String(delay));return failure(res,429);}
      const intent=req.get("X-Support-Intent")??"";
      const reference=String(req.params.ref??"");
      if(op==="context"){
        const data=contextBody.safeParse(req.body);
        if(!data.success)return failure(res,422);
        res.json(await service.context(caller,data.data.source));
      }else if(op==="submit"){
        res.json(await service.submitTicket(caller,intent,req.body));
      }else if(op==="notices"){
        res.json(await service.listNotices(caller,intent));
      }else if(op==="chat"){
        res.json(await service.readChat(caller,intent));
      }else if(op==="chatSync"){
        res.json(await service.syncChat(caller,intent,query.data.cursor));
      }else if(op==="chatSend"){
        res.json(await service.sendChat(caller,intent,req.body));
      }else if(op==="conversation"){
        res.json(await service.previewConversation(caller,intent,query.data.cursor));
      }else if(op==="list"){
        res.json(await service.listTickets(caller,intent,query.data.cursor));
      }else if(op==="read"){
        res.json(await service.readThread(caller,intent,reference,query.data.cursor));
      }else if(op==="reply"){
        res.json(await service.appendReply(caller,intent,reference,req.body));
      }else{
        const data=ackBody.safeParse(req.body);
        if(!data.success)return failure(res,422);
        await service.acknowledge(caller,intent,reference,data.data.acknowledgement);
        res.status(204).end();
      }
    }catch(error){
      if(!res.headersSent)failure(res,error instanceof SupportError?error.status:503);
    }
  };
  app.post("/api/explorers/v1/support/context",handle("context"));
  app.all("/api/explorers/v1/support/context",wrong);
  if(service.noticesEnabled){
    app.get("/api/explorers/v1/support/notices",handle("notices"));
    app.all("/api/explorers/v1/support/notices",wrong);
  }
  if(service.chatEnabled){
    app.get("/api/explorers/v1/support/chat",handle("chat"));
    app.post("/api/explorers/v1/support/chat",handle("chatSend"));
    app.all("/api/explorers/v1/support/chat",wrong);
    app.get("/api/explorers/v1/support/chat/sync",handle("chatSync"));
    app.all("/api/explorers/v1/support/chat/sync",wrong);
  }
  if(service.conversationPreviewEnabled){
    app.get("/api/explorers/v1/support/conversation",handle("conversation"));
    app.all("/api/explorers/v1/support/conversation",wrong);
  }
  app.get("/api/explorers/v1/support/tickets",handle("list"));
  app.post("/api/explorers/v1/support/tickets",handle("submit"));
  app.all("/api/explorers/v1/support/tickets",wrong);
  app.get("/api/explorers/v1/support/tickets/:ref",handle("read"));
  app.all("/api/explorers/v1/support/tickets/:ref",wrong);
  app.post("/api/explorers/v1/support/tickets/:ref/messages",handle("reply"));
  app.all("/api/explorers/v1/support/tickets/:ref/messages",wrong);
  app.post("/api/explorers/v1/support/tickets/:ref/ack",handle("ack"));
  app.all("/api/explorers/v1/support/tickets/:ref/ack",wrong);
  return service;
}
