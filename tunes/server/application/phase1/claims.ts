import {completeCategorySettings} from "./categories";
import {randomUUID} from "node:crypto";
import type {Pool} from "pg";
import {claimOfferSchema,claimAttemptSchema,type ClaimAttempt,type ClaimOffer} from "../../../shared/phase1/claims";
import {type CommandActor,CommandError,runCommand} from "./command";
import {type ClaimProvider,fingerprint,resolveProof} from "./claimProof";

type Db=Pick<Pool,"query">;
type Action={op:"open";body:ClaimOffer}|{op:"cancel";id:string}|{op:"complete";id:string;proofRef:string};

async function query(db:Db,actor:CommandActor|null,operation:string,id:string|null,data:object={}){
  const {rows:[row]}=await db.query("SELECT public.phase1_claim($1,$2,$3,$4,$5) AS result",
    [operation,actor?.userId??null,actor?.sessionId??null,id,JSON.stringify(data)]);
  if(!row.result) throw new CommandError("NOT_FOUND");
  return row.result;
}

async function profileId(db:Db,handle:string){
  const {rows:[profile]}=await db.query("SELECT id FROM public.creator_accounts WHERE handle_key=$1",[handle]);
  if(!profile) throw new CommandError("NOT_FOUND");
  return profile.id as string;
}
export async function offer(db:Db,handle:string,issuer:string){
  const result=claimOfferSchema.parse(await query(db,null,"offer",await profileId(db,handle),{issuer}));
  if(result.handle!==handle) throw new CommandError("NOT_FOUND");
  return result;
}
export async function attempt(db:Db,actor:CommandActor,id:string|null){
  return claimAttemptSchema.parse(await query(db,actor,id?"status":"current",id));
}

export async function claim(pool:Pool,provider:ClaimProvider,actor:CommandActor,requestId:string,action:Action){
  const original=action.op==="open"?null:await attempt(pool,actor,action.id);
  const scopeId=action.op==="open"?await profileId(pool,action.body.handle):action.id;
  // Check the same command reservation as every other write. A new request
  // rolls back before external I/O, then repeats every check under lock.
  const needProof=new Error("Resolve proof outside transaction");
  let proof:Awaited<ReturnType<typeof resolveProof>>|undefined;
  const payload=action.op==="complete"?{digest:fingerprint(action.proofRef)}:action;
  let mutation:ClaimAttempt|undefined;
  const execute=()=>runCommand<ClaimAttempt|{state:"approved";receipt:string}>({pool,actor,requestId,operation:"claim."+action.op,scopeId,payload,expectedVersions:{},
    authorize:async client=>{
      mutation=undefined;
      if(original) await attempt(client,actor,original.id);
    },
    readResult:async({client},receipt)=>{
      const result=mutation??await attempt(client,actor,receipt.resultRef);
      if(action.op==="complete" && (receipt.revision===1)!==(result.state==="approved"))
        throw new CommandError("CONFLICT");
      if(result.state==="approved"){
        if(!mutation && (await attempt(client,actor,null)).id!==result.id) throw new CommandError("NOT_FOUND");
        return {state:"approved",receipt:result.id};
      }
      return result;
    }
  },{logins:[actor.userId]},async tx=>{
    if(action.op==="complete" && !proof){
      if(original?.state!=="pending") throw new CommandError("CONFLICT");
      throw needProof;
    }
    const data=action.op==="open"?{...action.body,id:randomUUID(),issuer:provider.issuer}:proof;
    mutation=claimAttemptSchema.parse(await query(tx.client,actor,action.op,scopeId,{...data,actionId:tx.actionId}));
    if (mutation.state === "approved") {
      const binding = await tx.client.query("SELECT account_id FROM initial_account_bindings WHERE user_id=$1", [actor.userId]);
      if (binding.rowCount !== 1) throw new CommandError("CONFLICT");
      await completeCategorySettings(tx.client, binding.rows[0].account_id);
    }
    return {resultRef:mutation.id,revision:mutation.state==="approved"?1:0};
  });
  try {return await execute();}
  catch(error){
    if(error!==needProof || action.op!=="complete" || !original) throw error;
    proof=await resolveProof(provider,action.proofRef,actor.userId,original);
    return execute();
  }
}
