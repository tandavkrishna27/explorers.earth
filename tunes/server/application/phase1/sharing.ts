import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import type {InvitationStatus,SharedView} from "../../../shared/phase1/sharing";
import {type CommandActor,CommandError,runCommand} from "./command";
import {digest,type SharingKeys} from "./invitations";
import {enqueue} from "./delivery";
import {decideSeat} from "./participation";
import {ownerPolicy} from "./access";

type Db=Pick<Pool,"query">;
type Input={actor:CommandActor;requestId:string};
type Status=Omit<InvitationStatus,"email">&{targetId:string;title?:string;scheduleRevision?:number;accessRevision?:number};
type Link={id:string;version:number};
type OwnerAction={expectedRevision:number;action:"issue"|"rotate"|"revoke"}|
 {expectedRevision:number;email:string;role:InvitationStatus["role"];invitationId?:string;generation?:number};

async function call<T>(db:Db,actor:CommandActor|null,op:string,id:string,data:object={},participation=false){
  const {rows:[row]}=await db.query<{result:T|null}>(`SELECT public.${participation?"phase1_participant_share":"phase1_share"}($1,$2,$3,$4,$5::jsonb) AS result`,
    [op,actor?.userId??null,actor?.sessionId??null,id,JSON.stringify(data)]);
  if(!row.result) throw new CommandError("NOT_FOUND");
  return row.result;
}

export async function exchange(pool:Pool,keys:SharingKeys,id:string,token:string){
  const hash=digest(token);
  await call(pool,null,"exchange",id,{digest:hash});
  return {proof:keys.ticket("view",id,hash)};
}

// Snapshot the exact parent and project only independently published entries.
// A public profile or a different membership cannot stand in for the requested list.
export async function sharedView(pool:Pool,id:string,actor:CommandActor|null,proof?:string){
  const {rows:[row]}=await pool.query<SharedView>(`WITH scope AS MATERIALIZED (
    SELECT public.phase1_policy('target',$1,$2,$3,$4) p
  ) SELECT c.title,c.category,CASE WHEN (p->>'viewer')::boolean THEN public.phase1_share('mine',$2,$3,$1,'{}') ELSE '[]'::jsonb END grants,CASE WHEN c.category='guides' THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',d.id,'title',coalesce(nullif(d.title,''),'Day '||(d.display_order+1))) ORDER BY d.display_order)
    FROM (
      SELECT gs.id,gs.title,gs.display_order FROM public.guide_sections gs
      WHERE gs.collection_id=c.id AND gs.account_id=c.account_id AND gs.archived_at IS NULL
      ORDER BY gs.display_order,gs.id LIMIT 50
    ) d
  ),'[]'::jsonb) ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',r.id,'title',e.title) ORDER BY i.display_order)
    FROM public.collection_items i JOIN public.recommendations r ON r.id=i.recommendation_id
      AND r.account_id=c.account_id AND r.category=c.category
    JOIN public.entities e ON e.id=r.entity_id
    WHERE i.collection_id=c.id AND r.archived_at IS NULL AND NOT r.is_sample
      AND r.publication_state='published' AND public.phase1_public('recommendation',r.id)
      AND public.phase1_public('entity',e.id)
  ),'[]'::jsonb) END items FROM scope JOIN public.collections c ON c.id=(p->>'parentId')::uuid
  WHERE p->>'kind'='collection' AND ((p->>'published')::boolean OR (p->>'editor')::boolean) AND
    (CASE WHEN $4::bytea IS NOT NULL THEN (p->>'linked')::boolean
      ELSE (p->>'viewer')::boolean OR (p->>'owner')::boolean END)`,
    [id,actor?.userId??null,actor?.sessionId??null,proof?Buffer.from(proof,"hex"):null]);
  if(row)return row;
  const {rows:[trip]}=await pool.query<{result:SharedView|null}>(
    "SELECT public.phase1_trip_summary($1,$2,$3,$4,false) result",
    [id,actor?.userId??null,actor?.sessionId??null,proof?Buffer.from(proof,"hex"):null]);
  if(!trip?.result)throw new CommandError("NOT_FOUND");
  if(actor&&!proof&&trip.result.grants?.some(grant=>grant.role==="editor")){
    const {rows:[editor]}=await pool.query(
      "SELECT (p->>'parentId')::uuid AS id FROM (SELECT public.phase1_policy('target',$1,$2,$3,NULL) p OFFSET 0) access "+
      "WHERE p->>'kind'='trip' AND (p->>'editor')::boolean",[id,actor.userId,actor.sessionId]);
    if(editor?.id)trip.result.tripEditorId=editor.id;
  }
  return trip.result;
}

export async function roster(pool:Pool,keys:SharingKeys,actor:CommandActor,id:string,after?:string,participation=false){
  const rows=await call<(InvitationStatus&{version:number;ciphertext:string|null})[]>(pool,actor,"list",id,{after},participation);
  return {invitations:rows.map(({version,ciphertext,...row})=>({...row,email:ciphertext?
    keys.open(Buffer.from(ciphertext,"hex"),version,row.id,row.generation).address:null}))};
}

export async function manage(pool:Pool,keys:SharingKeys,origin:string,{actor,requestId}:Input,targetId:string,body:OwnerAction,participation=false){
  const participant="email" in body && body.role==="participant";
  if(participant && !participation) throw new CommandError("NOT_FOUND");
  const owner=(db:Db)=>participant?call<{ownerId:string}>(db,actor,"owner",targetId,{},true):ownerPolicy(db,actor,targetId);
  const policy=await owner(pool);
  if(!policy) throw new CommandError("NOT_FOUND");
  const action="action" in body?body.action:body.invitationId?"resend":"invite";
  const {expectedRevision}=body;
  return runCommand({pool,actor,operation:"sharing."+action,scopeId:targetId,requestId,
    payload:"email" in body?{...body,email:keys.addressDigest(body.email)}:body,expectedVersions:{target:expectedRevision},
    authorize:async client=>{
      if((await owner(client))?.ownerId!==policy.ownerId) throw new CommandError("NOT_FOUND");
    },
    readResult:async({client},receipt)=>{
      if("email" in body){
        const status=await call<Status>(client,actor,"status",receipt.resultRef,{},participant);
        if(status.generation!==receipt.revision) throw new CommandError("CONFLICT");
        return status;
      }
      if(action==="revoke") return {url:null};
      const current=await call<Link>(client,actor,"current",targetId);
      if(current.id!==receipt.resultRef) throw new CommandError("CONFLICT");
      return {url:origin+"/recommendations/access/"+targetId+"#"+keys.link(current.id,targetId,current.version)};
    },
  },{logins:[actor.userId],accounts:[policy.ownerId]},async tx=>{
    const data={actionId:tx.actionId,expectedRevision,targetId};
    if("action" in body){
      const id=randomUUID();
      const result=await call<Link>(tx.client,actor,action,targetId,{...data,id,version:keys.version,digest:digest(keys.link(id,targetId))});
      return {resultRef:result.id,revision:expectedRevision};
    }
    if(!!body.invitationId!==!!body.generation) throw new CommandError("INVALID_INPUT");
    const id=body.invitationId??randomUUID();
    const owner=await tx.client.query("SELECT 1 FROM public.auth_user WHERE id=$1 AND lower(btrim(email))=$2",[actor.userId,body.email]);
    if(owner.rowCount) throw new CommandError("INVALID_INPUT");
    const issued=keys.issue(id,(body.generation??0)+1,body.role,body.email);
    const status=await call<Status>(tx.client,actor,action,body.invitationId??targetId,{...data,...issued},participant);
    await enqueue(tx,{eventId:randomUUID(),targetId,revision:expectedRevision,type:"invitation",
      recipients:[{channel:"email",invitationId:id,generation:status.generation}]});
    return {resultRef:id,revision:status.generation};
  });
}

async function evidence(db:Db,keys:SharingKeys,actor:CommandActor,token:string){
  const {rows:[user]}=await db.query<{email:string}>("SELECT lower(btrim(email)) AS email FROM auth_user WHERE id=$1 AND email_verified",[actor.userId]);
  if(!user) throw new CommandError("NOT_FOUND");
  return {email:user.email,addressDigest:keys.addressDigest(user.email),tokenDigest:digest(token)};
}

export async function preview(pool:Pool,keys:SharingKeys,actor:CommandActor,id:string,token:string,participation=false){
  return call<Status>(pool,actor,"preview",id,await evidence(pool,keys,actor,token),participation);
}

export async function decide(pool:Pool,keys:SharingKeys,{actor,requestId}:Input,id:string,
  action:"accept"|"decline"|"revoke"|"surrender",token?:string,participation=false,
  versions:{expectedScheduleRevision?:number;expectedAccessRevision?:number}={}){
  const {targetId,ownerLogin,ownerId}=await call<{targetId:string;ownerLogin?:string;ownerId?:string}>(pool,actor,"lookup",id,{},participation);
  const participant=!!ownerId;
  if(participant && action==="surrender") throw new CommandError("NOT_FOUND");
  if(!participant && Object.keys(versions).length) throw new CommandError("INVALID_INPUT");
  const op=action==="revoke"?"cancel":action==="surrender" && await ownerPolicy(pool,actor,targetId)?"revoke-grant":action;
  const current=async(client:PoolClient)=>{
    if(participant){
      await client.query("SELECT public.phase1_lock_seat_context($1)",[targetId]);
      const fresh=await call<{targetId:string;ownerLogin:string;ownerId:string}>(client,actor,"lookup",id,{},true);
      if(fresh.targetId!==targetId || fresh.ownerLogin!==ownerLogin || fresh.ownerId!==ownerId ||
        (op==="cancel" && actor.userId!==ownerLogin)) throw new CommandError("NOT_FOUND");
      return;
    }
    if((op==="revoke-grant" || op==="cancel") && !await ownerPolicy(client,actor,targetId)) throw new CommandError("NOT_FOUND");
  };
  return runCommand({pool,actor,requestId,operation:"sharing."+op+".invitation",scopeId:id,
    payload:{action,token:token?digest(token):null},expectedVersions:{...versions},authorize:current,
    readResult:async({client})=>{
      if(action==="decline") return {state:"declined"};
      const result=await call<Status>(client,actor,"status",id,{},participant);
      if(action==="accept" && result.state!=="accepted") throw new CommandError("NOT_FOUND");
      return {state:result.state,targetId:result.targetId};
    },
  },{logins:ownerLogin?[actor.userId,ownerLogin]:[actor.userId],accounts:ownerId?[ownerId]:[]},async tx=>{
    const proof=token?await evidence(tx.client,keys,actor,token):{};
    const data={...proof,actionId:tx.actionId};
    if(participant && action==="accept"){
      const {expectedScheduleRevision,expectedAccessRevision}=versions;
      if(!expectedScheduleRevision || !expectedAccessRevision) throw new CommandError("INVALID_INPUT");
      const {generation}=await call<Status>(tx.client,actor,"verify",id,data,true);
      await decideSeat(tx,actor,targetId,{action:"accept",expectedScheduleRevision,expectedAccessRevision},{id,generation});
      await call(tx.client,actor,"accept",id,{...data,generation},true);
      return {resultRef:id,revision:generation};
    }
    const result=await call<Status>(tx.client,actor,op,id,data,participant);
    return {resultRef:id,revision:result.generation};
  });
}
