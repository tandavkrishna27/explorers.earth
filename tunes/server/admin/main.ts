import express,{type Express,type Request,type Response} from "express";
import { createHash,randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg,{type Pool} from "pg";
import { z } from "zod";
import { parseConfig,readConfig,type AdminConfig } from "./config";
import { adminApi,createAdminAuth,type StartIntent } from "./auth/attempts";
import { createSessions,readToken } from "./auth/sessions";
import { checkProof,privateResponse,workspaceRouter } from "./auth/requireFounder";
import { createAdminPool } from "./db";
import { adminAuthRouter,cookie,cookieName } from "./router";
import { auditEndpoint } from "./settings";
import type { AdminEndpoint } from "./endpoints";

export type AdminDeps={
  config:AdminConfig;
  command:Pool;
  reader:Pool;
  aggregate:Pool;
  ready:()=>Promise<boolean>;
  endpoints?:AdminEndpoint[];
  testProvider?:Parameters<typeof createAdminAuth>[1];
};
const inspection=z.strictObject({accountId:z.uuid(),purpose:z.enum(["support","moderation","diagnosis"]),
  sessionId:z.uuid(),generation:z.string(),csrf:z.string()});

export function createAdminApp(deps:AdminDeps):Express{
  const app=express();
  app.disable("x-powered-by");app.disable("etag");app.enable("case sensitive routing");app.enable("strict routing");
  const config=parseConfig(deps.config);
  const {origin,keys,capabilities}=config;
  const sessions=createSessions({...deps,keys,capabilities});
  const auth=createAdminAuth({...config,pool:deps.command},deps.testProvider);
  app.use((_req,res,next)=>{privateResponse(res);next();});
  app.get("/internal/ready",async(_req,res)=>{
    const ready=await deps.ready().catch(()=>false);
    res.status(ready?200:503).json({ready});
  });
  app.use(adminApi,adminAuthRouter({origin,auth,browserRedirect:true,
    handoff:sessions.handoff,activeSession:sessions.activeSession}));
  app.post(adminApi+"/auth/inspection",express.urlencoded({extended:false,limit:"2kb",parameterLimit:5}),async(req,res)=>{
    const fail=()=>res.status(303).location("/super-admin?entry=denied").end();
    try{
      if(!capabilities.includes("privateInspection")||req.get("origin")!==origin||
        req.originalUrl!==adminApi+"/auth/inspection")return fail();
      const live=await sessions.resolve(readToken(req));
      if(!live)return fail();
      const form=inspection.parse(req.body);
      checkProof(live,form.sessionId,form.generation,form.csrf);
      const intent:StartIntent={origin,purpose:"inspection",session:live.binding,accountId:form.accountId,
        purposeDigest:createHash("sha256").update(form.purpose).digest()};
      const {location,browserBinding}=await auth.startAdminAuth(intent);
      res.cookie(cookieName(location.searchParams.get("state")),browserBinding,{...cookie,maxAge:300_000});
      res.status(303).location(location.href).end();
    }catch{return fail();}
  });
  const endpoints=[...(capabilities.includes("audit")?[auditEndpoint]:[]),...(deps.endpoints??[])];
  app.use(adminApi,workspaceRouter({sessions,origin,endpoints}));
  app.use((_req,res)=>res.status(404).json({code:"UNAVAILABLE",requestId:randomUUID()}));
  app.use((_err:unknown,_req:Request,res:Response,_next:express.NextFunction)=>{
    if(!res.headersSent)res.status(400).json({code:"INVALID_REQUEST",requestId:randomUUID()});
  });
  return app;
}

export async function boot(){
  const config=readConfig();
  const command=new pg.Pool({connectionString:config.command,max:3,connectionTimeoutMillis:1500,
    statement_timeout:3000,query_timeout:4000,idleTimeoutMillis:10000});
  if(process.argv[2]==="--revoke-all" && process.argv.length===3){
    try{await command.query("SELECT ops.shutdown_workspace($1)",[config.keys.environment]);}
    finally{await command.end();}
    return;
  }
  if(process.argv.length!==2)throw Error("Unexpected workspace arguments");
  const reader=createAdminPool(config.reader,"interactive"),aggregate=createAdminPool(config.reader,"aggregate");
  const pools=[reader,aggregate,command];
  for(const pool of pools)pool.on("error",()=>console.error("Workspace connection unavailable"));
  async function ready(){
    const pilotFunction="ops.admin_seed_pilot(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)";
    const pilotEnabled=config.capabilities.includes("seedPilot");
    const states=await Promise.all([reader,command].map(async(pool,index)=>{
      const login=index?["ops_command_login","ops.workspace_session(text,bytea,text,uuid,uuid)","ops.workspace_access(uuid,bigint,uuid,bigint,bytea,text,uuid)"]
        :["ops_reader_login","ops.workspace_access(uuid,bigint,uuid,bigint,bytea,text,uuid)","ops.workspace_session(text,bytea,text,uuid,uuid)"];
      const {rows:[row]}=await pool.query(`SELECT session_user=current_user AND current_user=$1::name
        AND NOT has_table_privilege(current_user,'ops.admin_grants','SELECT,UPDATE,DELETE,INSERT')
        AND has_function_privilege(current_user,$2::text,'EXECUTE')
        AND NOT has_function_privilege(current_user,$3::text,'EXECUTE')
        AND (NOT $4::boolean OR (to_regprocedure($5) IS NOT NULL
          AND has_function_privilege(current_user,to_regprocedure($5),'EXECUTE')=$6::boolean)) AS ready`,
        [...login,pilotEnabled,pilotFunction,index===1]);
      return row?.ready===true;
    }));
    return states.every(Boolean);
  }
  if(!await ready())throw Error("Workspace unavailable");
  const {workspaceEndpoints}=await import("./workspace");
  const server=createAdminApp({config,command,reader,aggregate,ready,endpoints:workspaceEndpoints(config,command)}).listen(5001,"0.0.0.0");
  for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>{
    server.close(()=>{void Promise.all(pools.map(pool=>pool.end()));});
    setTimeout(()=>process.exit(1),10000).unref();
  });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  void boot().catch(()=>{console.error("Workspace startup failed");process.exitCode=1;});
