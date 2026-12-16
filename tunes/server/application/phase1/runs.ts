import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {logistics,runInput,runEdit,type RunView,type Logistics,type LocalTime} from "../../../shared/phase1/runs";
import {CommandError,runCommand,type CommandActor} from "./command";
import {editableOffering} from "./offerings";
import {resolveSchedule} from "./schedule";

export type LogisticsKeys={version:number;keys:ReadonlyMap<number,Buffer>};
type zRunEdit=import("zod").output<typeof runEdit>;
type Selector={offeringId:string}|{runId:string};
type Protected={key_version:number;ciphertext:string};
type Stored={id:string;target_id:string;details:Record<string,unknown>;revision:number;secret:Protected|null};
type Row=Stored & {sessions:Stored[]};
type Db=Pick<Pool,"query">;

function key(keys:LogisticsKeys,version:number){
  const bytes=keys.keys.get(version);
  if(bytes?.length!==32) throw new CommandError("UNAVAILABLE");
  return bytes;
}
function seal(keys:LogisticsKeys,context:string,value?:Logistics|null){
  if(!value) return value;
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key(keys,keys.version),nonce);
  cipher.setAAD(Buffer.from(context));
  const data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
  return {keyVersion:keys.version,ciphertext:Buffer.concat([nonce,cipher.getAuthTag(),data]).toString("base64")};
}
export function openLogistics(keys:LogisticsKeys,context:string,secret:Protected|null){
  if(!secret) return undefined;
  try {
    const data=Buffer.from(secret.ciphertext,"base64");
    const cipher=createDecipheriv("aes-256-gcm",key(keys,secret.key_version),data.subarray(0,12));
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(data.subarray(12,28));
    return logistics.parse(JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString()));
  } catch {
    throw new CommandError("UNAVAILABLE");
  }
}

// Keep assignment, membership and protected data in the same statement snapshot.
// This editor is owner-only. Attendance uses a separate exact-date projection.
async function owned(db:Db,actor:CommandActor,ref:Selector){
  const byRun="runId" in ref;
  const {rows:[row]}=await db.query(`SELECT o.id,o.account_id ${editableOffering}
    AND o.id=${byRun?"(SELECT offering_id FROM experience_runs WHERE id=$2)":"$2"}`,
    [actor.userId,byRun?ref.runId:ref.offeringId]);
  if(!row) throw new CommandError("NOT_FOUND");
  return row as {id:string;account_id:string};
}
async function stored(db:Db,actor:CommandActor,offeringId:string,runId?:string){
  // A revoked instructor must not leave a dangling reference in the editor.
  function visible(alias:"s"|"r"){
    return `CASE WHEN (${alias}.details->>'instructorId')::uuid=${alias}.account_id OR EXISTS(
      SELECT FROM public_credits c WHERE c.subject_id=${alias}.offering_target
        AND c.profile_id=(${alias}.details->>'instructorId')::uuid AND c.role='instructor'
        AND c.accepted_at<=now() AND c.revoked_at IS NULL)
      THEN ${alias}.details ELSE ${alias}.details-'instructorId' END`;
  }
  const {rows}=await db.query<Row>(`WITH allowed AS (SELECT o.id ${editableOffering} AND o.id=$2)
    SELECT r.id,r.target_id,r.revision::int,${visible("r")} details,to_jsonb(l) secret,
      ARRAY(SELECT jsonb_build_object('id',s.id,'target_id',s.target_id,'details',${visible('s')},'revision',s.revision,'secret',to_jsonb(sl))
        FROM experience_sessions s LEFT JOIN restricted_logistics sl ON sl.target_id=s.target_id
        WHERE s.run_id=r.id ORDER BY s.starts_at,s.id) sessions
    FROM allowed JOIN experience_runs r ON r.offering_id=allowed.id
    LEFT JOIN restricted_logistics l ON l.target_id=r.target_id
    WHERE ($3::uuid IS NULL OR r.id=$3) ORDER BY r.starts_at,r.id`,[actor.userId,offeringId,runId??null]);
  return rows;
}
export async function listRuns(pool:Pool,actor:CommandActor,offeringId:string,keys:LogisticsKeys){
  await owned(pool,actor,{offeringId});
  const rows=await stored(pool,actor,offeringId);
  const items=rows.map(r=>({
    ...r.details,runId:r.id,targetId:r.target_id,revision:r.revision,logistics:openLogistics(keys,r.id,r.secret),
    sessions:r.sessions.map(s=>({...s.details,id:s.id,targetId:s.target_id,revision:s.revision,logistics:openLogistics(keys,r.id+"/"+s.id,s.secret)}))
  })) as RunView[];
  return {items};
}

function clean(details:Stored["details"]){
  const local=(time:LocalTime)=>({date:time.date,time:time.time,zone:time.zone,offset:time.offset});
  return {...details,start:local(details.start as LocalTime),end:local(details.end as LocalTime)};
}

function prepare(input:unknown,previous:Row|undefined,id:string,keys:LogisticsKeys){
  const patch=previous?runEdit.parse(input):undefined;
  const sessions=new Map<string,unknown>();
  for(const s of previous?.sessions??[])sessions.set(s.id,{...clean(s.details),id:s.id});
  if(patch){
    const ids=new Set<string>();
    for(const s of patch.sessions??[]){
      if(ids.has(s.id))throw new CommandError("INVALID_INPUT");
      ids.add(s.id);
      sessions.set(s.id,{...(sessions.get(s.id) as object),...s});
    }
  }
  const {expectedRevision:_,...fields}=patch??{};
  const parsed=runInput.safeParse(previous?{...clean(previous.details),...fields,sessions:[...sessions.values()]}:input);
  if(!parsed.success)throw new CommandError("INVALID_INPUT");
  const data=parsed.data;
  if((data.mode==="drop_in"&&!data.sessions.length)||new Set(data.sessions.map(s=>s.id)).size!==data.sessions.length)
    throw new CommandError("INVALID_INPUT");
  const prior=new Map(previous?.sessions.map(s=>[id+"/"+s.id,s.secret]));
  if(previous)prior.set(id,previous.secret);
  function resolve(item:{start:LocalTime;end:LocalTime;logistics?:Logistics|null},context:string){
    const start=resolveSchedule(item.start),end=resolveSchedule(item.end);
    if(Date.parse(start.instant)>=Date.parse(end.instant))throw new CommandError("INVALID_INPUT");
    const secret=prior.get(context);
    if(!secret || !item.logistics) return {start,end,logistics:seal(keys,context,item.logistics)};
    const original=openLogistics(keys,context,secret);
    const merged=logistics.parse({...original,...item.logistics});
    if(JSON.stringify(merged)===JSON.stringify(original)) return {start,end,logistics:undefined};
    return {start,end,logistics:Object.values(merged).some(Boolean)?seal(keys,context,merged):null};
  }
  const run=resolve(data,id);
  return {...data,...run,sessions:data.sessions.map(s=>{
    const times=resolve(s,id+"/"+s.id);
    if(times.start.instant<run.start.instant||times.end.instant>run.end.instant)throw new CommandError("INVALID_INPUT");
    return {...s,...times};
  })};
}

export async function prepareCommitmentMove(
  db:Db, actor:CommandActor, targetId:string, schedule:zRunEdit, keys:LogisticsKeys,
){
  const {rows:[row]}=await db.query<{id:string}>("SELECT id FROM experience_runs WHERE target_id=$1",[targetId]);
  if(!row) throw new CommandError("NOT_FOUND");
  const parent=await owned(db,actor,{runId:row.id});
  const [previous]=await stored(db,actor,parent.id,row.id);
  if(!previous||previous.revision!==schedule.expectedRevision) throw new CommandError("CONFLICT");
  return prepare(schedule,previous,row.id,keys);
}

export async function saveRun(actor:CommandActor,input:unknown,requestId:string,pool:Pool,keys:LogisticsKeys,ref:Selector){
  const editing="runId" in ref;
  const parsed=(editing?runEdit:runInput).safeParse(input);
  if(!parsed.success)throw new CommandError("INVALID_INPUT");
  const revision="expectedRevision" in parsed.data?parsed.data.expectedRevision:undefined;
  const parent=await owned(pool,actor,ref);
  try {
    return await runCommand({
      actor,pool,requestId,operation:editing?"run.edit":"run.create",scopeId:editing?ref.runId:parent.id,
      payload:parsed.data,expectedVersions:revision?{run:revision}:{},
      async authorize(client:PoolClient){
        const current=await owned(client,actor,ref);
        if(current.id!==parent.id||current.account_id!==parent.account_id)throw new CommandError("NOT_FOUND");
      },
      async readResult({client},{resultRef,revision}){
        const {rows:[row]}=await client.query(`SELECT r.target_id,r.revision::int,
          ARRAY(SELECT target_id FROM experience_sessions WHERE run_id=r.id ORDER BY starts_at,id) targets
          FROM experience_runs r WHERE r.id=$1 AND r.offering_id=$2`,[resultRef,parent.id]);
        if(!row)throw new CommandError("NOT_FOUND");
        if(row.revision!==revision)throw new CommandError("CONFLICT");
        return {runId:resultRef,targetId:row.target_id as string,sessionTargets:row.targets as string[],revision};
      }
    },{logins:[actor.userId],categories:[{accountId:parent.account_id,category:"experiences"}]},async({client,actionId})=>{
      const id=editing?ref.runId:actionId;
      const previous=editing?(await stored(client,actor,parent.id,id))[0]:undefined;
      if(editing&&previous?.revision!==revision)throw new CommandError("CONFLICT");
      const data=prepare(parsed.data,previous,id,keys);
      await client.query("SELECT public.phase1_save_run($1,$2,$3,$4,$5,$6)",
        [actor.userId,parent.account_id,parent.id,id,revision??null,data]);
      return {resultRef:id,revision:(revision??0)+1};
    });
  }catch(error){
    const code=(error as {code?:string}).code;
    if(code==="23505")throw new CommandError("CONFLICT");
    if(code==="42501")throw new CommandError("NOT_FOUND");
    if(code==="23514"||code==="23503"||code?.startsWith("22"))throw new CommandError("INVALID_INPUT");
    throw error;
  }
}
