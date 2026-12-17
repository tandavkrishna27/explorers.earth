import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer, request } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import express from "express";
import { io, type Socket } from "socket.io-client";
import { describe, expect, it } from "vitest";
import { createSessions, sessionCookie } from "../../admin/auth/sessions";
import { createInbox } from "../../admin/inbox";
import { localMusicOsEnvironment } from "../../../scripts/music-local-state";
import { setupSupportRoutes } from "../../routes/support";
import { founderSupportAdmission, requesterSupportAdmission } from "./supportAdmission";
import { attachSupportGateway, founderSupportSocketPath, requesterSupportSocketPath } from "./supportGateway";
import type { ChatReceipt, SupportChatSync, SupportContext } from "../../../shared/admin/support";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { certificate } from "./pilotCertificate";
import { pilotIntake } from "./supportScenario";

const api = "/api/explorers/v1/support";
const intervalMs = 120;
const requesterBundle=resolve("../explorers-earth/dist/support-uat");
const requesterEntry=resolve(requesterBundle,"e2e/support/index.html");

async function host(pem: string, app = express()) {
  const server = createServer({key:pem,cert:pem},app);
  await new Promise<void>((resolve,reject) => {
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  return {
    app,server,origin:"https://127.0.0.1:"+(server.address() as AddressInfo).port,
    close:()=>new Promise<void>(resolve=>{
      server.close(()=>resolve());
      server.closeAllConnections();
    }),
  };
}

function event(socket: Socket, name: string) {
  return new Promise<unknown[]>((resolve,reject)=>{
    const timeout=setTimeout(()=>{
      socket.off(name,handler);
      reject(new Error("Timed out waiting for "+name));
    },5_000);
    function handler(...args: unknown[]){
      clearTimeout(timeout);
      resolve(args);
    }
    socket.once(name,handler);
  });
}

describe("Support realtime HTTPS loopback rehearsal",()=>{
  const state=workspaceDatabase();

  it("observes committed changes with separate, live requester and founder authority",async()=>{
    const fixture=state();
    const {db,command,reader}=fixture;
    const {pem}=certificate();
    const requester=await host(pem);
    const founder=await host(pem);
    const intake=await pilotIntake(db,requester.origin);
    const sockets: Socket[]=[];
    const gateways: (()=>void)[]=[];
    try {
      const signIn=async(userId:string)=>{
        const token=randomBytes(32).toString("base64url");
        await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$1,'google',$1,now()) ON CONFLICT DO NOTHING",[userId]);
        await db.query("INSERT INTO auth_session(id,token,user_id,expires_at,updated_at) VALUES ($1,$2,$3,now()+interval '1 hour',now())",
          [randomUUID(),token,userId]);
        return {userId,sessionToken:token};
      };
      const author=await signIn(fixture.fixture.creator);
      const other=await signIn(fixture.fixture.emptySignup.userId);
      const second=await signIn(author.userId);
      const cookie=(token:string)=>"support-fixture="+token;
      const lookup=async(req:IncomingMessage)=>[author,other,second].find(actor=>req.headers.cookie===cookie(actor.sessionToken))??null;
      requester.app.use(express.json());
      const options={...intake.optionsForOrigin(requester.origin),realtime:true as const};
      const service=setupSupportRoutes(requester.app,options,lookup)!;
      requester.app.get("/public",(_req,res)=>res.json({ready:true}));
      function http<T>(path:string,token:string,intent?:string,body?:object,expected=200) {
        return new Promise<T>((resolve,reject)=>{
          const req=request(requester.origin+path,{ca:pem,method:body?"POST":"GET",headers:{
            cookie:cookie(token), origin:requester.origin,
            ...(intent?{"X-Support-Intent":intent}:{}),
            ...(body?{"Content-Type":"application/json"}:{}),
          }},res=>{
            res.setEncoding("utf8");
            let response="";
            res.on("data",chunk=>response+=chunk);
            res.on("end",()=>{
              if(res.statusCode!==expected)reject(new Error("Unexpected Support HTTP "+res.statusCode+" for "+path));
              else resolve(JSON.parse(response));
            });
          });
          req.on("error",reject);
          req.end(body?JSON.stringify(body):undefined);
        });
      }
      const context=(token:string)=>http<SupportContext>(api+"/context",token,undefined,{source:"dashboard"});
      const authorContext=await context(author.sessionToken);
      const otherContext=await context(other.sessionToken);
      expect(authorContext.realtime).toBe(true);
      const sync=(cursor?:string)=>http<SupportChatSync>(api+"/chat/sync"+(cursor?"?cursor="+encodeURIComponent(cursor):""),
        author.sessionToken,authorContext.intent);
      const start=await sync();
      const send=(body:string,key=randomUUID())=>http<ChatReceipt>(api+"/chat",author.sessionToken,authorContext.intent,{body,key});
      await send("Initial message");

      const adminToken=randomBytes(32).toString("base64url");
      const digest=createHash("sha256").update(adminToken).digest();
      await db.query(`INSERT INTO ops.admin_sessions
        (id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
        SELECT $2,grant_id,grant_version,$3,started_at,last_activity_at,verified_at,idle_expires_at,expires_at
        FROM ops.admin_sessions WHERE id=$1`,[fixture.fixture.founder.sessionId,randomUUID(),digest]);
      const adminKeys={environment:"test" as const,encryptionVersion:1,pinVersion:1,
        encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};
      const sessions=createSessions({reader,command,keys:adminKeys,capabilities:["support"]});
      const live=(await sessions.resolve(adminToken))!;
      const inbox=createInbox(command,intake.keys);
      const {rows:[{id:scope}]}=await db.query("SELECT id FROM ops.support_chat_threads WHERE user_id=$1",[author.userId]);
      const proof={scope,sessionId:live.session.sessionId,generation:live.session.generation,csrf:live.session.csrf};
      const writer=inbox.endpoints.find(entry=>entry.path==="/inbox/conversations/:id/commands")!;
      const staff=(payload:object)=>writer.handler(live.ctx,{...payload,key:randomUUID()},{id:scope}) as Promise<ChatReceipt>;
      const stopRequester=attachSupportGateway(requester.server,{origin:requester.origin,path:requesterSupportSocketPath,
        admit:requesterSupportAdmission(service,lookup),intervalMs});
      gateways.push(stopRequester.close);
      gateways.push(attachSupportGateway(founder.server,{origin:founder.origin,path:founderSupportSocketPath,
        admit:founderSupportAdmission(sessions,inbox),intervalMs}).close);

      function client(origin:string,path:string,session:string,auth:object,requestOrigin=origin) {
        const socket=io(origin,{path,auth,ca:pem,forceNew:true,transports:["websocket"],reconnection:false,autoConnect:false,
          extraHeaders:{Origin:requestOrigin,Cookie:session}});
        sockets.push(socket);
        return socket;
      }
      const requesterClient=(token:string,intent:string,origin=requester.origin)=>
        client(requester.origin,requesterSupportSocketPath,cookie(token),{intent},origin);
      const founderClient=(session:string,auth:object,origin=founder.origin)=>
        client(founder.origin,founderSupportSocketPath,session,auth,origin);
      async function connect(socket:Socket,name="connect"){
        const result=event(socket,name);
        socket.connect();
        await result;
        return socket;
      }
      const adminCookie=sessionCookie+"="+adminToken;
      for(const denied of [
        requesterClient(second.sessionToken,authorContext.intent),
        requesterClient(other.sessionToken,authorContext.intent),
        requesterClient(author.sessionToken,authorContext.intent,founder.origin),
        client(requester.origin,requesterSupportSocketPath,adminCookie,proof),
        founderClient(cookie(author.sessionToken),proof),
        founderClient(adminCookie,proof,requester.origin),
        founderClient(adminCookie,{...proof,scope:randomUUID()}),
      ]) await connect(denied,"connect_error");

      const left=await connect(requesterClient(author.sessionToken,authorContext.intent));
      const tab=await connect(requesterClient(author.sessionToken,authorContext.intent));
      const unrelated=await connect(requesterClient(other.sessionToken,otherContext.intent));
      const staffSocket=await connect(founderClient(adminCookie,proof));
      const authorHints:unknown[][]=[];
      const otherHints:unknown[][]=[];
      left.on("change",(...args:unknown[])=>authorHints.push(args));
      unrelated.on("change",(...args:unknown[])=>otherHints.push(args));
      let founderHint=event(staffSocket,"change");
      await staff({operation:"note",body:"Staff-only fixture content"});
      expect(await founderHint).toEqual([]);
      expect(authorHints).toEqual([]);

      const leftHint=event(left,"change");
      const tabHint=event(tab,"change");
      const reply=await staff({operation:"message",body:"Committed staff reply"});
      expect(await Promise.all([leftHint,tabHint])).toEqual([[],[]]);
      const afterReply=await sync(start.cursor);
      expect(afterReply.messages.map(message=>message.body)).toEqual(["Initial message","Committed staff reply"]);

      left.disconnect();
      await staff({operation:"correct",body:"Corrected reply",reason:"accuracy",messageId:reply.id,version:1});
      await connect(left);
      const afterReconnect=await sync(afterReply.cursor);
      expect(afterReconnect.messages).toMatchObject([{id:reply.id,body:"Corrected reply",version:2}]);

      const key=randomUUID();
      founderHint=event(staffSocket,"change");
      const retry=await send("Idempotent requester message",key);
      expect(await send("Idempotent requester message",key)).toEqual(retry);
      expect(await founderHint).toEqual([]);
      const afterRetry=await sync(afterReconnect.cursor);
      expect(afterRetry.messages.filter(message=>message.id===retry.id)).toHaveLength(1);
      expect((await sync(afterRetry.cursor)).messages).toEqual([]);
      expect(otherHints).toEqual([]);

      const revoked=event(left,"disconnect");
      await db.query("DELETE FROM auth_session WHERE token=$1",[author.sessionToken]);
      await revoked;
      expect(left.connected).toBe(false);
      await connect(left,"connect_error");
      await http(api+"/chat/sync",author.sessionToken,authorContext.intent,undefined,401);

      const adminRevoked=event(staffSocket,"disconnect");
      await db.query("UPDATE ops.admin_sessions SET revoked_at=now() WHERE id=$1",[live.session.sessionId]);
      await adminRevoked;
      await connect(staffSocket,"connect_error");
      const gatewayStopped=event(unrelated,"disconnect");
      stopRequester.close();
      await gatewayStopped;
      expect(await http("/public",other.sessionToken)).toEqual({ready:true});
      expect(await http<SupportChatSync>(api+"/chat/sync",other.sessionToken,otherContext.intent)).toMatchObject({messages:[]});
      expect(await http<ChatReceipt>(api+"/chat",other.sessionToken,otherContext.intent,{key:randomUUID(),body:"HTTPS fallback"}))
        .toMatchObject({id:expect.any(String)});
      expect((await http<SupportChatSync>(api+"/chat/sync",other.sessionToken,otherContext.intent)).messages)
        .toMatchObject([{body:"HTTPS fallback"}]);
      await wait(intervalMs);
      expect(otherHints).toEqual([]);
    } finally {
      sockets.forEach(socket=>socket.disconnect());
      gateways.forEach(stop=>stop());
      await Promise.all([requester.close(),founder.close()]);
      await intake.close();
    }
  },90_000);

  it.skipIf(!existsSync(requesterEntry))("recovers the built requester panel after transport loss",async()=>{
    const html=readFileSync(requesterEntry,"utf8");
    const {db,fixture}=state();
    const {pem,digest}=certificate();
    const requester=await host(pem);
    const intake=await pilotIntake(db,requester.origin);
    let gateway:ReturnType<typeof attachSupportGateway>|undefined;
    let browser:import("../../../../explorers-earth/node_modules/playwright").Browser|undefined;
    try {
      const actor={userId:fixture.creator,sessionToken:randomBytes(32).toString("base64url")};
      const cookieName="__Host-ee_support_fixture";
      await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$1,'google',$1,now())",[actor.userId]);
      await db.query("INSERT INTO auth_session(id,token,user_id,expires_at,updated_at) VALUES ($1,$2,$3,now()+interval '1 hour',now())",
        [randomUUID(),actor.sessionToken,actor.userId]);
      const lookup=async(req:IncomingMessage)=>req.headers.cookie===cookieName+"="+actor.sessionToken?actor:null;
      const origin=requester.origin;
      const wsOrigin=origin.replace("https:","wss:");
      requester.app.use(async(req,res,next)=>{
        res.set({"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow",
          "Content-Security-Policy":"default-src 'none'; script-src 'self'; connect-src 'self' "+wsOrigin+"; frame-ancestors 'none'"});
        if(!await lookup(req))return res.sendStatus(404);
        next();
      },express.json());
      requester.app.get("/support-uat/",(_req,res)=>res.type("html").send(html));
      requester.app.use("/support-uat/assets",express.static(resolve(requesterBundle,"assets"),{index:false,redirect:false}));
      const service=setupSupportRoutes(requester.app,{...intake.optionsForOrigin(origin),realtime:true},lookup)!;
      let available=true;
      gateway=attachSupportGateway(requester.server,{origin,path:requesterSupportSocketPath,
        checkRequest:()=>available,admit:requesterSupportAdmission(service,lookup),intervalMs});

      const project=createRequire(resolve("../explorers-earth/package.json"));
      const {chromium}=project("playwright") as typeof import("../../../../explorers-earth/node_modules/playwright");
      browser=await chromium.launch({headless:true,env:localMusicOsEnvironment(process.env) as Record<string,string>,
        args:["--ignore-certificate-errors-spki-list="+digest,"--disable-background-networking","--disable-sync"]});
      const context=await browser.newContext({serviceWorkers:"block"});
      await context.addCookies([{name:cookieName,value:actor.sessionToken,url:origin+"/",secure:true,httpOnly:true,sameSite:"Strict"}]);
      let outbound=0;
      await context.route("**/*",route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        outbound++;
        return route.abort();
      });
      const page=await context.newPage();
      page.setDefaultTimeout(14_000);
      const isRealtime=(url:string)=>{
        const endpoint=new URL(url);
        return endpoint.origin===wsOrigin&&endpoint.pathname===requesterSupportSocketPath+"/";
      };
      page.on("websocket",socket=>{if(!isRealtime(socket.url()))outbound++;});
      const admitted=()=>page.waitForEvent("websocket",socket=>isRealtime(socket.url())).then(async socket=>{
        await socket.waitForEvent("framereceived",frame=>String(frame.payload).startsWith("40{"));
        return socket;
      });
      expect((await page.goto(origin+"/support-uat/"))?.status()).toBe(200);
      await page.getByRole("button",{name:"Get help",exact:true}).click();
      const [socket]=await Promise.all([admitted(),page.getByRole("button",{name:"Support chat",exact:true}).click()]);
      await page.getByText("No messages yet.",{exact:true}).waitFor();
      const {intent}=await service.context(actor,"contact");
      const send=(body:string)=>service.sendChat(actor,intent,{body,key:randomUUID()});
      const hint=socket.waitForEvent("framereceived",frame=>String(frame.payload)==='42["change"]');
      await send("Requester text during the live session");
      await hint;
      await page.getByText("Requester text during the live session",{exact:true}).waitFor();

      const closed=socket.waitForEvent("close");
      available=false;
      gateway.disconnectTransports();
      await closed;
      await send("Requester text committed during the outage");
      const resumed=admitted();
      available=true;
      await resumed;
      await page.getByText("Requester text committed during the outage",{exact:true}).waitFor();
      expect(await page.getByText("Requester text committed during the outage",{exact:true}).count()).toBe(1);
      expect(outbound).toBe(0);
    } finally {
      await browser?.close();
      gateway?.close();
      await requester.close();
      await intake.close();
    }
  },90_000);
});
