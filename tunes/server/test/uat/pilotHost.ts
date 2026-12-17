import {canonicalSeedPilot} from "./canonicalSeedPilot";
import {PostgresPublicProfileGateway} from "../../publicProfile/postgresPublicProfileGateway";
import {PublicProfileService} from "../../publicProfile/publicProfileService";
import {setupExplorersPublicProfileRoutes} from "../../routes/explorersPublicProfileRoutes";
import {pilotIntake} from "./supportScenario";
import {seedGuestRouter} from "./seedGuestHost";
import {seedAdmin} from "../../admin/seeding";
import {certificate} from "./pilotCertificate";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { localMusicOsEnvironment } from "../../../scripts/music-local-state";
import { createAdminApp } from "../../admin/main";
import { parseConfig } from "../../admin/config";
import { createSessions } from "../../admin/auth/sessions";
import { createInbox } from "../../admin/inbox";
import { founderSupportAdmission } from "../../socket/supportAdmission";
import { attachSupportGateway, founderSupportSocketPath } from "../../socket/supportGateway";
import { workspaceEndpoints } from "../../admin/workspace";
import { pin, seal } from "../../admin/auth/keys";
import { adminApi } from "../../admin/auth/attempts";
import type { GoogleProvider } from "../../admin/auth/google";
import type { SupportKeys } from "../../application/supportCrypto";
import type { workspaceDatabase } from "../admin/workspaceDatabase";

const bundle=resolve("../explorers-earth/dist/super-admin");
const review=resolve("../.superpowers/sdd/2026-12-14-super-admin-v1");
const project=createRequire(resolve("../explorers-earth/package.json"));
const minutes=60_000;
const duration=60*minutes;
type PilotFixture=ReturnType<ReturnType<typeof workspaceDatabase>>;
const localToken=()=>randomBytes(32).toString("base64url");



// The test identity selector never handles passwords, provider tokens or real Google accounts.
function simulatedProvider(app:express.Express,origin:string,subject:string,email:string,loginPath:string):GoogleProvider{
  const attempts=new Map<string,{expires:number;code?:string;founder?:boolean}>();
  function valid(state:unknown){
    if(typeof state!=="string")return;
    const pending=attempts.get(state);
    if(pending && pending.expires>Date.now())return pending;
  }
  app.get(loginPath,(req,res)=>{
    const state=req.query.state;
    if(typeof state!=="string"||!valid(state)||!/^[\w-]{43}$/.test(state))return res.sendStatus(404);
    res.type("html").send(`<!doctype html><html lang="en"><title>Choose a test login</title>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>body{margin:auto;max-width:450px;background:#f5f8fd;color:#102849;font:16px/1.55 system-ui;padding:12vh 20px}
    main{border:1px solid #d9e2f0;border-radius:20px;padding:32px;background:white}
    h1{font-size:25px}small{color:#536989}button{width:100%;padding:14px;margin:7px 0;font:inherit;
    border:1px solid #b5c7e0;background:white;border-radius:10px;cursor:pointer;color:inherit}
    button:first-of-type{background:#1253c6;color:white}a{color:#1850a3;display:inline-block;margin-top:14px}</style>
    <main><small>Explorers.earth · Local test</small><h1>Choose a test login</h1>
    <p>Use the founder to enter. Try a different account to confirm access is denied. Google is simulated in this window.</p>
    <form method="post" action="${loginPath}"><input type="hidden" name="state" value="${state}">
    <button name="identity" value="founder">Test founder</button>
    <button name="identity" value="other">Different account</button></form>
    <a href="/super-admin">Back to sign-in</a></main></html>`);
  });
  app.post(loginPath,express.urlencoded({extended:false,limit:"1kb",parameterLimit:2}),(req,res)=>{
    const state=req.body?.state, pending=valid(state);
    if(!pending||pending.code||!["founder","other"].includes(req.body?.identity))return res.sendStatus(404);
    pending.code=localToken();
    pending.founder=req.body.identity==="founder";
    res.redirect(303,adminApi+"/auth/callback/google?state="+state+"&code="+pending.code);
  });
  return {
    async authorization({state}){
      for(const [key,value] of attempts)if(value.expires<=Date.now())attempts.delete(key);
      if(attempts.size>=32)throw Error("Too many attempts");
      attempts.set(state,{expires:Date.now()+5*minutes});
      return new URL(origin+loginPath+"?state="+state);
    },
    async verify({state,callback}){
      const pending=valid(state);
      attempts.delete(state);
      if(!pending?.code||pending.code!==callback.searchParams.get("code"))throw Error("Unknown attempt");
      return {issuer:"https://accounts.google.com",subject:pending.founder?subject:"other",email};
    }
  };
}

export async function launchPilot(
  {fixture,db,guest,reader,aggregate,command}:PilotFixture,manual:boolean,decisions=false,supportKeys?:SupportKeys,
  moderation=false,seedMode:boolean|Pick<Awaited<ReturnType<typeof pilotIntake>>,"keys"|"forOrigin">=false,contentUndo=false,
  {canonicalSeeds=false,supportRealtime=false}:{canonicalSeeds?:boolean;supportRealtime?:boolean}={},
){
  if(supportRealtime&&(!supportKeys||manual))throw Error("Automated Support realtime rehearsal only");
  if(contentUndo&&(manual||!decisions))throw Error("Automated content undo rehearsal only");
  const seeding=!!seedMode;
  const shared=typeof seedMode==="object"?seedMode:null;
  if(canonicalSeeds&&(!seeding||manual||shared))throw Error("Automated canonical seeding rehearsal only");
  if(seeding && (!decisions || moderation || (shared ? supportKeys!==shared.keys : manual || !!supportKeys)))throw Error("Isolated seeding rehearsal required");
  if(moderation && (manual || !decisions || supportKeys))throw Error("Automated moderation rehearsal only");
  const combined=decisions && !!supportKeys;
  if(manual && (decisions !== !!supportKeys || process.env.EE_ADMIN_WALKTHROUGH !== (combined ? "combined" : "interactive"))) {
    throw Error("Explicit matching walkthrough mode required");
  }
  if(process.env.NODE_ENV!=="test"||!process.env.MUSIC_C10_STANDALONE_POSTGRES_CONTAINER_ID||
    process.env.MUSIC_C10_STANDALONE_POSTGRES_ACK!=="C10_LABELED_LOCAL_PG15")throw Error("Disposable test database required");
  const {chromium}=project("playwright") as typeof import("../../../../explorers-earth/node_modules/playwright");
  const keys={environment:"test" as const,pinVersion:1,encryptionVersion:1,
    encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};
  const subject="test-subject",email="founder@example.invalid",grant=fixture.founder.grantId;
  await db.query(`UPDATE ops.admin_grants SET google_subject_digest=$2,verified_email_digest=$3,
    verified_email_ciphertext=$4 WHERE id=$1 AND environment='test'`,[grant,pin(keys,"google_subject",subject),
    pin(keys,"verified_email",email),seal(keys,"admin_grants.verified_email_ciphertext",grant,email)]);
  // The seeded DB session exists for SQL tests only. It must never appear as a live test device.
  await db.query("UPDATE ops.admin_sessions SET revoked_at=now() WHERE id=$1",[fixture.founder.sessionId]);
  const app=express();
  app.disable("x-powered-by");
  app.disable("etag");
  const {pem,digest}=certificate();
  const server=createServer({key:pem,cert:pem},app);
  await new Promise<void>((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const host="127.0.0.1:"+(server.address() as AddressInfo).port;
  const origin="https://"+host;
  let browser:import("../../../../explorers-earth/node_modules/playwright").Browser|undefined;
  const walkthrough=seeding?"/hub/walkthrough":"/walkthrough";
  const gate="__Host-ee_pilot="+localToken();
  const id=randomUUID();
  let seedIntake:Awaited<ReturnType<typeof pilotIntake>>|undefined;
  let released=false;
  let gateway:ReturnType<typeof attachSupportGateway>|undefined;
  let realtimeAvailable=true;
  const status=(phase:string)=>{
    if(!manual)return;
    mkdirSync(review,{recursive:true});
    writeFileSync(resolve(review,"pilot-"+id+".json"),JSON.stringify({
      phase,at:new Date().toISOString(),revision:process.env.MUSIC_C10_STANDALONE_POSTGRES_COMMIT,
      synthetic:true,minutes:60,mode:combined?"combined":"interactive",
    })+"\n");
  };
  async function close(){
    if(released)return;
    released=true;
    try { await browser?.close(); } finally {
      gateway?.close();
      server.closeAllConnections();
      await new Promise<void>(ok=>server.close(()=>ok()));
      await seedIntake?.close();
      await command.query("SELECT ops.shutdown_workspace('test')");
      status("closed");
    }
  }
  try {
    if(seeding&&!shared){
      seedIntake=await pilotIntake(db,origin);
      supportKeys=seedIntake.keys;
    }
    const config=parseConfig({origin,keys,creatorClientId:"ordinary",clientId:"admin",clientSecret:"test-only",
      reader:"postgresql://ops_reader_login:demo@postgres:5432/fixture",
      command:"postgresql://ops_command_login:distinct@postgres:5432/fixture",
      supportKeys, capabilities:["records","analytics","operations","audit","privateInspection",
        ...(decisions ? ["decisions"] : []),...(contentUndo ? ["contentUndo"] : []),...(supportKeys ? ["support"] : []),...(moderation ? ["moderation"] : []),...(seeding ? ["seeding"] : [])]});
    const hasGate=(header:string|undefined)=>header?.split(";").some(part=>part.trim()===gate)===true;
    if(supportRealtime&&supportKeys){
      gateway=attachSupportGateway(server,{origin,path:founderSupportSocketPath,
        checkRequest:request=>realtimeAvailable&&hasGate(request.headers.cookie),
        admit:founderSupportAdmission(createSessions({reader,command,keys,capabilities:config.capabilities}),
          createInbox(command,supportKeys))});
    }
    const html=readFileSync(resolve(bundle,"index.html"),"utf8").replace("</head>",
      (supportRealtime?'<meta name="ee-support-realtime" content="founder">':"")+"</head>");
    const revision=process.env.MUSIC_C10_STANDALONE_POSTGRES_COMMIT;
    if(!revision||!/^[a-f0-9]{40}$/.test(revision))throw Error("Expected a test commit");
    const welcome=readFileSync(resolve(import.meta.dirname,"pilot-guide.html"),"utf8")
      .replace('data-combined="no"',combined?'data-combined="yes"':'data-combined="no"')
      .replace("Local preview</small>","Build "+revision.slice(0,12)+" · Run "+id.slice(0,8)+"</small>");
    app.use((req,res,next)=>{
      res.set({"Cache-Control":"private, no-store","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff",
        "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; "+
        "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'"+(supportRealtime?" wss://"+host:"")+"; "+
        (req.path===walkthrough?"script-src 'unsafe-inline'":"script-src 'self'")});
      if(req.get("host")!==host||!hasGate(req.headers.cookie)||
        req.get("sec-fetch-site")==="cross-site"||(req.method==="POST"&&req.get("origin")!==origin))return res.status(404).end();
      next();
    });
    app.get(walkthrough,(_req,res)=>res.type("html").send(welcome));
    app.get("/favicon.ico",(_req,res)=>res.status(204).end());
    app.use("/super-admin/assets",express.static(resolve(bundle,"assets"),{
      redirect:false,etag:false,lastModified:false,cacheControl:false,index:false,
    }),(_req,res)=>res.status(404).end());
    app.use("/super-admin",(req,res)=>req.method==="GET"?res.type("html").send(html):res.status(404).end());
    const testProvider=simulatedProvider(app,origin,subject,email,seeding?"/hub/pilot-identity":"/pilot-identity");
    const accountPilot=canonicalSeeds ? await canonicalSeedPilot(db) : undefined;
    const canonicalProfiles=canonicalSeeds ? new PublicProfileService(new PostgresPublicProfileGateway(guest),{ttlMs:0}) : undefined;
    if(canonicalProfiles)setupExplorersPublicProfileRoutes(app,canonicalProfiles);
    const service=createAdminApp({config,command,reader,aggregate,ready:async()=>true,
      endpoints:[...workspaceEndpoints(config,command),...(seeding?seedAdmin(
        db,config.capabilities.includes("seeding")&&config.capabilities.includes("audit"),accountPilot
      ).endpoints:[])],testProvider});
    const intake=shared?.forOrigin(origin)??seedIntake?.support;
    if(intake)app.use(seedGuestRouter(db,origin,intake,canonicalProfiles));
    app.use((req,res,next)=>req.path.startsWith(adminApi+"/")?service(req,res,next):res.status(404).end());
    app.use((_err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(400).end());

    const client=browser=await chromium.launch({
      headless:!manual,env:localMusicOsEnvironment(process.env) as Record<string,string>,
      args:["--ignore-certificate-errors-spki-list="+digest,"--disable-background-networking","--disable-sync"],
    });
    const context=await client.newContext({serviceWorkers:"block",viewport:manual?null:{width:1400,height:890}});
    await context.addCookies([{name:"__Host-ee_pilot",value:gate.split("=")[1],url:origin+"/",
      secure:true,httpOnly:true,sameSite:"Strict"}]);
    let outbound=0;
    await context.route("**/*",route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      outbound++;
      return route.abort();
    });
    const guide=await context.newPage();
    function trackDownloads(page:typeof guide) {
      if(supportRealtime)page.on("websocket",socket=>{
        const url=new URL(socket.url());
        if(url.origin!=="wss://"+host||url.pathname!==founderSupportSocketPath+"/")outbound++;
      });
      page.on("download",async download=>{
        const notes=page===guide && download.url().startsWith("blob:"+origin+"/") &&
          download.suggestedFilename()==="super-admin-walkthrough.txt";
        const qr=page!==guide && download.url().startsWith("data:image/png;base64,") &&
          download.suggestedFilename()==="explorers-qr.png";
        if(!notes&&!qr)return;
        let message="Could not save the download. Keep the guide open and try again.";
        try {
          const filename=(notes?"review-notes-":"review-qr-")+randomUUID()+(notes?".txt":".png");
          // The automated rehearsal keeps its files inside Chromium's disposable download directory.
          const folder=manual?review:dirname(await download.path());
          await download.saveAs(resolve(folder,filename));
          message="Saved "+filename+" in the local review folder.";
        } catch { /* Do not put filesystem details in browser output. */ }
        await guide.evaluate(text=>{
          const status=document.getElementById("download-status");
          if(status)status.textContent=text;
        },message).catch(()=>{});
      });
    }
    trackDownloads(guide);
    context.on("page",trackDownloads);
    const opened=await guide.goto(origin+walkthrough);
    if(!opened?.ok())throw Error("Guide unavailable");
    await guide.getByRole("link",{name:"Open dashboard",exact:true}).first().waitFor({timeout:8000});
    const waitForFounder=async()=>{
      if(!manual)throw Error("Explicit manual run required");
      // Only the launcher's browser has the local pilot cookie and certificate trust.
      // Keep the guide available for notes and start the review at the real sign-in screen.
      const dashboard=await context.newPage();
      const response=await dashboard.goto(origin+"/super-admin");
      if(!response?.ok())throw Error("Dashboard unavailable");
      await dashboard.getByRole("button",{name:"Continue with Google",exact:true}).waitFor({state:"visible",timeout:10000});
      await dashboard.bringToFront();
      status("ready");
      await new Promise<void>(resolveEnd=>{
        const timer=setTimeout(resolveEnd,duration);
        const finish=()=>{clearTimeout(timer);resolveEnd();};
        client.once("disconnected",finish);
        context.on("page",page=>page.once("close",()=>{if(!context.pages().length)finish();}));
        guide.once("close",()=>{if(!context.pages().length)finish();});
        if(!client.isConnected()||!context.pages().length)finish();
      });
    };
    const setSupportRealtimeAvailable=(available:boolean)=>{
      if(!gateway)throw Error("Support realtime rehearsal is disabled");
      realtimeAvailable=available;
      if(!available)gateway.disconnectTransports();
    };
    return {origin,browser:client,context,guide,setSupportRealtimeAvailable,externalRequests:()=>outbound,waitForFounder,close};
  } catch(error) { await close();throw error; }
}
