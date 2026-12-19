import { createHash, createHmac,randomBytes,randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Request,Response } from "express";
import { createAdminContext } from "../context";
import { AdminError } from "../endpoints";
import { adminApi, type SessionGeneration,type VerifiedFounder } from "./attempts";
import { validateKeys,type AuthKeys } from "./keys";

export const sessionCookie="__Secure-ee_admin";
const cookieOptions={secure:true,httpOnly:true,sameSite:"lax" as const,path:adminApi};
const digest=(token:string)=>createHash("sha256").update(token).digest();
const valid=/^[A-Za-z0-9_-]{43}$/;

export function readToken(req: Pick<Request,"headers">) {
  const matches=(req.headers.cookie??"").split(";").map(c=>c.trim()).filter(c=>c.startsWith(sessionCookie+"="));
  if(matches.length>1) throw new AdminError(401,"INVALID_SESSION");
  const token=matches[0]?.slice(sessionCookie.length+1);
  return token && valid.test(token) ? token : null;
}
export function clearSession(res: Response) { res.clearCookie(sessionCookie,cookieOptions); }
function device(ua:string){
  const browser=/Edg\//.test(ua)?"Edge":/Firefox\//.test(ua)?"Firefox":/Chrome\//.test(ua)?"Chrome":/Safari\//.test(ua)?"Safari":"Other";
  return [/iPad|Tablet/.test(ua)?"Tablet":/Mobi|Android/.test(ua)?"Mobile":"Desktop",browser];
}
type Row={session_id:string;generation:string;grant_id:string;grant_version:string;
  verified_at:Date;idle_expires_at:Date;expires_at:Date};
type SessionConfig={reader:Pool;command:Pool;keys:AuthKeys;capabilities:string[];aggregate?:Pool};
export type Sessions=ReturnType<typeof createSessions>;
export type Live=NonNullable<Awaited<ReturnType<Sessions["resolve"]>>>;

export function createSessions({reader,command,keys,capabilities,aggregate}:SessionConfig){
  validateKeys(keys);
  const env=keys.environment;
  async function lookup(tokenDigest:Buffer,operation:string,target:string|null,signal:AbortSignal,pool=reader){
    const requestId=randomUUID();
    const result=await command.query<Row>("SELECT * FROM ops.workspace_session($1,$2,$3,$4,$5)",
      [env,tokenDigest,operation,target,requestId]);
    const row=result.rows[0];
    if(!row)return null;
    const binding={sessionId:row.session_id,sessionGeneration:row.generation,tokenDigest};
    const ctx=createAdminContext(pool,{...binding,grantId:row.grant_id,grantVersion:row.grant_version,
      environment:env,verifiedAt:row.verified_at,now:new Date(),signal,requestId});
    const csrf=createHmac("sha256",Buffer.from(keys.pins[keys.pinVersion],"hex"))
      .update("ops/v1:"+env+":csrf:"+row.session_id+":"+row.generation+":").update(tokenDigest).digest("base64url");
    return {ctx,binding,session:{sessionId:row.session_id,generation:row.generation,csrf,environment:env,capabilities,
      verifiedAt:row.verified_at.toISOString(),idleExpiresAt:row.idle_expires_at.toISOString(),expiresAt:row.expires_at.toISOString()}};
  }
  async function resolve(token:string|null,signal=new AbortController().signal,report=false){
    if(!token||!valid.test(token))return null;
    if (report && (!aggregate || aggregate === reader || aggregate === command)) throw new AdminError(503,"UNAVAILABLE");
    return lookup(digest(token),"read",null,signal,report ? aggregate : reader);
  }
  async function change(live:NonNullable<Awaited<ReturnType<typeof resolve>>>,op:"logout"|"revoke"|"activity",target?:string){
    const current=await lookup(live.binding.tokenDigest,op,target??null,live.ctx.signal);
    if(!current)throw new AdminError(op==="revoke"?409:401,"SESSION_CHANGED");
    return current;
  }
  async function issue(v:VerifiedFounder,active:SessionGeneration|null,ua:string){
    const token=randomBytes(32).toString("base64url");
    const inspection=v.purpose==="inspection"?v:null;
    const preview=v.purpose==="reauthenticate"?v:null;
    const result=await command.query<{admitted:boolean}>(
      "SELECT ops.issue_admin_session($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) AS admitted",
      [env,v.attemptId,v.grantId,v.grantVersion,v.purpose,active?.sessionId,active?.sessionGeneration,active?.tokenDigest,
        inspection?.accountId,inspection?.purposeDigest,preview?.actionId,preview?.previewId,digest(token),...device(ua),randomUUID()]);
    if(!result.rows[0]?.admitted)throw new AdminError(403,"ENTRY_UNAVAILABLE");
    return token;
  }
  async function activeSession(req:Request){return (await resolve(readToken(req)))?.binding??null;}
  async function handoff(v:VerifiedFounder,req:Request,res:Response){
    const active=await activeSession(req);
    const token=await issue(v,active,req.get("user-agent")??"");
    res.cookie(sessionCookie,token,cookieOptions);
  }
  return {resolve,issue,change,activeSession,handoff,keys};
}
