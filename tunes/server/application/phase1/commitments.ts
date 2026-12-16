import {createCipheriv,createDecipheriv,createHmac,randomBytes} from "node:crypto";
import type {Pool} from "pg";
import type {CommitmentChange} from "../../../shared/phase1/commitments";
import {CommandError,commandDigest,runCommand,type CommandActor,type CommandTx} from "./command";
import {prepareCommitmentMove,type LogisticsKeys} from "./runs";

type Impact={accountId:string;revision:number;[field:string]:unknown};
type Db=Pick<Pool,"query">;
const operation="commitments.apply";
const lifetimeMs=10*60*1000;

async function impact(db:Db,actor:CommandActor,targetId:string,change:CommitmentChange){
  const {rows:[row]}=await db.query<{impact:Impact|null}>(
    "SELECT public.phase1_commitment_impact($1,$2,$3) AS impact",[targetId,actor.sessionId,change]);
  if(!row?.impact) throw new CommandError("NOT_FOUND");
  return row.impact;
}

function tokenKey(secret:string){
  return createHmac("sha256",secret).update("phase1.commitment").digest();
}

function signed(secret:string,value:unknown){
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",tokenKey(secret),nonce);
  const body=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),body]).toString("base64url");
}

function verify(secret:string,token:string,actor:CommandActor,targetId:string,change:CommitmentChange){
  const bytes=Buffer.from(token,"base64url");
  let proof:{actor:string;targetId:string;patch:string;expires:number;observed:Impact};
  try {
    const cipher=createDecipheriv("aes-256-gcm",tokenKey(secret),bytes.subarray(0,12));
    cipher.setAuthTag(bytes.subarray(12,28));
    proof=JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString());
  } catch {
    throw new CommandError("CONFLICT");
  }
  if(proof.actor!==actor.userId||proof.targetId!==targetId||
      proof.patch!==commandDigest(change,{}).toString("hex")||proof.expires<=Date.now())
    throw new CommandError("CONFLICT");
  return proof.observed;
}

export async function previewChange(db:Db,actor:CommandActor,targetId:string,change:CommitmentChange,secret:string,keys:LogisticsKeys){
  const observed=await impact(db,actor,targetId,change);
  if(change.action==="move") await prepareCommitmentMove(db,actor,targetId,change.schedule,keys);
  const {dates,confirmed,requested,pendingInvitations,conflicts}=observed;
  return {dates,confirmed,requested,pendingInvitations,conflicts,token:signed(secret,{
    actor:actor.userId,targetId,patch:commandDigest(change,{}).toString("hex"),
    expires:Date.now()+lifetimeMs,observed
  })};
}

export async function applyChange(tx:CommandTx,actor:CommandActor,targetId:string,change:CommitmentChange,expected:Impact,keys:LogisticsKeys){
  const prepared=change.action==="move"?await prepareCommitmentMove(tx.client,actor,targetId,change.schedule,keys):null;
  const {rows:[row]}=await tx.client.query<{result:{targetId:string;revision:number}|null}>(
    "SELECT public.phase1_apply_commitments($1,$2,$3,$4,$5,$6) AS result",
    [targetId,actor.sessionId,tx.actionId,change,expected,prepared]);
  if(!row?.result) throw new CommandError("NOT_FOUND");
  return row.result;
}

export async function changeCommitments(pool:Pool,actor:CommandActor,targetId:string,change:CommitmentChange,token:string,
  requestId:string,secret:string,keys:LogisticsKeys){
  const initial=await impact(pool,actor,targetId,change);
  return runCommand({
    actor,pool,requestId,operation,scopeId:targetId,payload:{change,token},expectedVersions:{},
    async authorize(client){
      const fresh=await impact(client,actor,targetId,change);
      if(fresh.accountId!==initial.accountId) throw new CommandError("NOT_FOUND");
    },
    async readResult(_tx,receipt){return {targetId:receipt.resultRef,revision:receipt.revision};},
  },{logins:[actor.userId],accounts:[initial.accountId],categories:[{accountId:initial.accountId,category:"experiences"}]},async tx=>{
    const expected=verify(secret,token,actor,targetId,change);
    const result=await applyChange(tx,actor,targetId,change,expected,keys);
    return {resultRef:result.targetId,revision:result.revision};
  });
}
