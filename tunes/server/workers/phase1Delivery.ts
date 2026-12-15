import {createHash,createHmac} from "node:crypto";
import type {Pool} from "pg";
import {verifyDeliveryPool} from "../db/phase1-delivery-role";
import {resolveMaintenanceAdmission} from "../config/maintenance";
import {deliveryAddress} from "../application/emailSuppression";

export type Message={key:string;to:string;text:string;invitationUrl?:string};
export type Sender={
  deduplicates:boolean;
  send:(message:Message,signal:AbortSignal)=>Promise<"sent"|"retry"|"permanent"|"unknown">;
  // The sealed destination and the one-time token are resolved by the invitation adapter.
  invitation?:{
    origin:string;
    open:(envelope:Buffer,version:number,id:string,generation:number)=>{address:string;token:string;digestKey:Buffer};
  };
};
type Lease={id:string;lease:string;epoch:string};
type Prepared={login:true}|{envelope:string;version:number;invitationId:string;generation:number;tokenDigest:string;addressDigest:string};

function invitation(input:Prepared,adapter:Sender["invitation"]){
  if ("login" in input) return {};
  if (!adapter) throw Error("Missing invitation adapter");
  const origin=new URL(adapter.origin);
  if (origin.protocol!=="https:" || origin.origin!==adapter.origin) throw Error("Invalid invitation origin");
  const {address,token,digestKey}=adapter.open(Buffer.from(input.envelope,"hex"),input.version,input.invitationId,input.generation);
  const email=deliveryAddress(address);
  const addressDigest=createHmac("sha256",digestKey).update(email).digest("hex");
  const tokenDigest=createHash("sha256").update(token).digest("hex");
  if(!/^[A-Za-z0-9_-]{32,256}$/.test(token) || tokenDigest!==input.tokenDigest || addressDigest!==input.addressDigest)
    throw Error("Invalid invitation");
  return {address:email,addressDigest,tokenDigest,invitationUrl:origin.origin+"/recommendations/invite#"+token};
}

export function createDeliveryWorker(pool:Pool,sender:Sender,env:Record<string,string|undefined>){
  const {paused}=resolveMaintenanceAdmission(env);
  let stopping=false, running:Promise<void>|undefined;
  async function call<T>(op:string,arg:object={}):Promise<T|null>{
    const {rows:[row]}=await pool.query("SELECT public.phase1_dispatch($1,$2) AS result",[op,arg]);
    return row.result;
  }
  async function deliver(job:Lease){
    const prepared=await call<Prepared>("prepare",job);
    if(!prepared) return;
    let details;
    try { details=invitation(prepared,sender.invitation); }
    catch { await call("finish",{...job,result:"permanent"}); return; }
    const {invitationUrl,...proof}=details;
    const recipient=await call<{address:string;type:string}>("authorize",{...job,...proof,dedup:sender.deduplicates});
    if (!recipient) return;
    let to:string;
    try {to=deliveryAddress(recipient.address); if(to!==recipient.address) throw Error("Invalid normalized address");}
    catch {await call("finish",{...job,result:"permanent"});return;}
    let result="unknown";
    try {
      result=await sender.send({key:job.id,to,text:invitationUrl?"You have an invitation on Explorers.earth.":
        "You have an update on Explorers.earth.",...(invitationUrl?{invitationUrl}:{})},AbortSignal.timeout(15000));
    } catch { /* May have reached the provider. Never log provider errors or retry blindly. */ }
    await call("finish",{...job,result});
  }
  async function run(){
    await verifyDeliveryPool(pool);
    if(paused){await call("pause");return;}
    if(stopping) return;
    const jobs=await call<Lease[]>("claim",{limit:5});
    const results=await Promise.allSettled((jobs??[]).map(deliver));
    if(results.some(r=>r.status==="rejected")) throw Error("Delivery batch interrupted");
  }
  return {
    tick(){
      if(stopping) return Promise.resolve();
      return running??=run().finally(()=>{running=undefined;});
    },
    async drain(){stopping=true;await running;},
    async metrics(){await verifyDeliveryPool(pool);return call("metrics");}
  };
}
