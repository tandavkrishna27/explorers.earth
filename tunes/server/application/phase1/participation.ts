import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {seatDecision,type AttendanceState,type SeatDecision,type SeatResult} from "../../../shared/phase1/attendance";
import {commandActor,CommandError,runCommand,type CommandActor,type CommandTx} from "./command";
import {enqueue} from "./delivery";
import {openLogistics,type LogisticsKeys} from "./runs";

type Db=Pick<Pool,"query">;
type Invite={id:string;generation:number};
type Subject={user_id:string;state:AttendanceState;revision:number;roster_subject_id:string};
type Facts={
  owner_login:string;account_id:string;eligible:boolean;published:boolean;audience:string;
  access_revision:number;schedule_revision:number;status:string;mode:string;
  invites_enabled:boolean;admissions_paused:boolean;closed:boolean;full:boolean;
};

async function subject(db:Db,target:string,user:string,roster?:string){
  const {rows:[row]}=await db.query<Subject>(`SELECT user_id,state,revision::int,roster_subject_id
    FROM participations WHERE target_id=$1 AND ${roster?"roster_subject_id":"user_id"}=$2`,[target,roster??user]);
  return row as Subject|undefined;
}
async function facts(db:Db,target:string){
  const {rows:[row]}=await db.query<Facts>(`SELECT f.*,p.mode,p.admissions_paused,p.invites_enabled,p.status,
    p.cutoff_at<=clock_timestamp() closed,
    p.capacity IS NOT NULL AND p.capacity<=(SELECT count(*) FROM participations a
      WHERE a.target_id=p.target_id AND a.state='confirmed') full
    FROM participation_targets p CROSS JOIN public.phase1_seat_facts($1) f
    WHERE p.target_id=$1`,[target]);
  if(!row?.account_id)throw new CommandError("NOT_FOUND");
  return row;
}
function assertRole(f:Facts,actor:CommandActor,decision:SeatDecision){
  if(!!decision.rosterSubjectId!==(f.owner_login===actor.userId))throw new CommandError("FORBIDDEN");
}
function visible(f:Facts){
  return f.eligible && f.published && (f.audience==="public"||f.audience==="invited");
}
function result(targetId:string,status:AttendanceState,participationRevision:number,owner:boolean):SeatResult{
  const nextActions:SeatResult["nextActions"]=owner
    ?status==="confirmed"?["remove"]:status==="requested"?["approve","decline"]:[]
    :status==="confirmed"||status==="requested"?["withdraw"]:[];
  return {targetId,status,participationRevision,nextActions};
}

function transition(d:SeatDecision,old:Subject|undefined,f:Facts):AttendanceState{
  const state=old?.state;
  if(d.expectedParticipationRevision!==undefined && old?.revision!==d.expectedParticipationRevision)
    throw new CommandError("CONFLICT");
  if(d.action==="withdraw" && (state==="requested"||state==="confirmed"||state==="withdrawn"))return "withdrawn";
  if(d.action==="remove" && state==="confirmed")return "removed";
  if(d.action==="decline" && state==="requested")return "declined";
  if(d.action==="approve" && state!=="requested")throw new CommandError("CONFLICT");
  if(["remove","decline","withdraw"].includes(d.action))throw new CommandError("CONFLICT");
  if(!visible(f)) throw new CommandError("NOT_FOUND");
  if(d.action!=="accept" && (state==="removed"||state==="declined"))throw new CommandError("FORBIDDEN");
  if(d.action==="join"||d.action==="request"){
    if(f.audience!=="public" || f.mode!==(d.action==="join"?"instant":"request"))throw new CommandError("FORBIDDEN");
    if(state==="requested"||state==="confirmed")return state;
  }
  if(f.admissions_paused||f.closed||f.status!=="active"||state==="cancelled")throw new CommandError("CLOSED");
  if(d.action==="accept"&&!f.invites_enabled)throw new CommandError("FORBIDDEN");
  if(f.full && state!=="confirmed")throw new CommandError("FULL");
  return d.action==="request"?"requested":"confirmed";
}

// The caller holds sorted login/account locks, date context and any invitation.
// Separate statements after the wait are essential for READ COMMITTED visibility.
export async function decideSeat(tx:CommandTx,actor:CommandActor,target:string,d:SeatDecision,invite?:Invite){
  const {client}=tx;
  const before=await subject(client,target,actor.userId,d.rosterSubjectId);
  if(d.rosterSubjectId&&!before)throw new CommandError("NOT_FOUND");
  const user=before?.user_id??actor.userId;
  await client.query("SELECT public.phase1_lock_pool($1)",[target]);
  await client.query("SELECT public.phase1_lock_participation($1,$2)",[target,user]);
  const current=await commandActor(client,actor.userId,actor.sessionId);
  if(current.sessionVersion!==actor.sessionVersion)throw new CommandError("UNAUTHENTICATED");
  const old=await subject(client,target,actor.userId,d.rosterSubjectId);
  if(d.rosterSubjectId&&old?.user_id!==user)throw new CommandError("NOT_FOUND");
  if(d.action==="approve"){
    const active=await client.query(`SELECT FROM user_security_state u WHERE user_id=$1 AND blocked_at IS NULL
      AND NOT EXISTS(SELECT FROM initial_account_bindings b JOIN creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.user_id AND a.status<>'active') FOR SHARE`,[user]);
    if(!active.rowCount)throw new CommandError("FORBIDDEN");
  }
  if(d.action==="accept"){
    if(!invite||!(await client.query("SELECT phase1_participant_invite_valid($1,$2,$3,$4) ok",
      [target,user,invite.id,invite.generation])).rows[0]?.ok)throw new CommandError("NOT_FOUND");
  }
  const f=await facts(client,target);
  assertRole(f,actor,d);
  if(Number(f.schedule_revision)!==d.expectedScheduleRevision || Number(f.access_revision)!==d.expectedAccessRevision)
    throw new CommandError("CONFLICT");
  const state=transition(d,old,f);
  if(old?.state===state)return result(target,state,old.revision,!!d.rosterSubjectId);
  const {rows:[row]}=await client.query("SELECT phase1_write_participation($1,$2,$3,$4,$5)::int revision",[target,user,state,actor.sessionId,invite?.id??null]);
  const recipient=d.rosterSubjectId?user:f.owner_login;
  await enqueue(tx,{eventId:randomUUID(),targetId:target,revision:row.revision,
    type:state==="requested"?"request":state==="confirmed"?"approval":"cancellation",
    recipients:[{loginId:recipient,channel:"bell"},{loginId:recipient,channel:"email"}]});
  return result(target,state,row.revision,!!d.rosterSubjectId);
}

export async function decideParticipation(pool:Pool,actor:CommandActor,target:string,input:unknown,requestId:string){
  const parsed=seatDecision.safeParse(input);
  if(!parsed.success)throw new CommandError("INVALID_INPUT");
  const d=parsed.data;
  const initial=await facts(pool,target);
  assertRole(initial,actor,d);
  const person=d.rosterSubjectId?await subject(pool,target,actor.userId,d.rosterSubjectId):undefined;
  if(d.rosterSubjectId&&!person)throw new CommandError("NOT_FOUND");
  return runCommand({
    actor,pool,operation:"participation.decision",scopeId:target,requestId,payload:d,expectedVersions:{},
    async authorize(client:PoolClient){
      await client.query("SELECT phase1_lock_seat_context($1)",[target]);
      const f=await facts(client,target);
      if(f.account_id!==initial.account_id||f.owner_login!==initial.owner_login)throw new CommandError("NOT_FOUND");
      assertRole(f,actor,d);
    },
    async readResult({client},{revision}){
      const row=await subject(client,target,actor.userId,d.rosterSubjectId);
      if(!row||row.user_id!==(person?.user_id??actor.userId))throw new CommandError("NOT_FOUND");
      if(row.revision!==revision)throw new CommandError("CONFLICT");
      const f=await facts(client,target);
      if((row.state==="confirmed"||row.state==="requested")&&(!visible(f)||f.status!=="active"))
        throw new CommandError("NOT_FOUND");
      return result(target,row.state,row.revision,!!person);
    }
  },{logins:[actor.userId,initial.owner_login,...(person?[person.user_id]:[])],accounts:[initial.account_id]},async tx=>{
    const saved=await decideSeat(tx,actor,target,d);
    return {resultRef:target,revision:saved.participationRevision};
  });
}

// Only the exact date, or its enclosing cohort, can authorize this projection.
// A drop-in never gains access to a sibling class.
export async function attendanceLogistics(db:Db,actor:CommandActor,target:string,keys:LogisticsKeys){
  await commandActor(db,actor.userId,actor.sessionId);
  const {rows:[row]}=await db.query(`WITH requested AS (
    SELECT r.id AS run_id,s.id AS session_id,coalesce(s.target_id,r.target_id) AS date_id,
      CASE WHEN r.mode='cohort' THEN r.target_id ELSE s.target_id END AS pool_id
    FROM experience_runs r LEFT JOIN experience_sessions s ON s.run_id=r.id AND s.target_id=$1
    WHERE (r.target_id=$1 OR s.id IS NOT NULL)
      AND r.cancelled_at IS NULL AND s.cancelled_at IS NULL
  ) SELECT d.run_id,d.session_id,to_jsonb(l) AS secret
    FROM requested d JOIN participation_targets p ON p.target_id=d.pool_id
    CROSS JOIN LATERAL phase1_seat_facts(p.target_id) f
    LEFT JOIN restricted_logistics l ON l.target_id=d.date_id
    WHERE p.status='active' AND f.eligible AND f.published AND f.audience IN ('public','invited')
      AND (f.owner_login=$2 OR EXISTS(SELECT FROM participations a WHERE a.target_id=p.target_id
        AND a.user_id=$2 AND a.state='confirmed'))`,[target,actor.userId]);
  if(!row)throw new CommandError("NOT_FOUND");
  const context=row.session_id?row.run_id+"/"+row.session_id:row.run_id;
  return {targetId:target,logistics:openLogistics(keys,context,row.secret)??{}};
}

export async function participationStatus(db:Db,actor:CommandActor,targetId:string){
  const scope=await facts(db,targetId);
  const owner=scope.owner_login===actor.userId;
  const current=await subject(db,targetId,actor.userId);
  if(!owner&&(!visible(scope)||(!current&&scope.audience!=="public"))) throw new CommandError("NOT_FOUND");
  const revisions={scheduleRevision:Number(scope.schedule_revision),accessRevision:Number(scope.access_revision)};
  if(owner) return {targetId,...revisions,status:"manage",nextActions:[]};
  if(current?.state==="confirmed"||current?.state==="requested") {
    return {...result(targetId,current.state,current.revision,false),...revisions};
  }
  const available=scope.status==="active"&&!scope.admissions_paused&&!scope.closed&&!scope.full&&
    scope.audience==="public"&&(!current||current.state==="withdrawn");
  const action=available&&({instant:"join",request:"request"} as const)[scope.mode as "instant"|"request"];
  return {targetId,...revisions,status:current?.state??(action?"available":"unavailable"),nextActions:action?[action]:[]};
}

export async function participationRoster(db:Db,actor:CommandActor,targetId:string,cursor?:string){
  const scope=await facts(db,targetId);
  if(scope.owner_login!==actor.userId) throw new CommandError("NOT_FOUND");
  const query=[
    "SELECT p.state,p.revision::int,p.roster_subject_id,coalesce(u.name,'Participant') display_name",
    "FROM public.participations p JOIN public.auth_user u ON u.id=p.user_id",
    "CROSS JOIN LATERAL public.phase1_seat_facts(p.target_id) f",
    "WHERE p.target_id=$1 AND f.owner_login=$2 AND ($3::uuid IS NULL OR p.roster_subject_id>$3)",
    "ORDER BY p.roster_subject_id LIMIT 51",
  ].join(" ");
  const {rows}=await db.query<Subject&{display_name:string}>(query,[targetId,actor.userId,cursor??null]);
  return {
    items:rows.slice(0,50).map(row=>({
      rosterSubjectId:row.roster_subject_id,displayName:row.display_name,status:row.state,
      participationRevision:row.revision,nextActions:result(targetId,row.state,row.revision,true).nextActions
    })),
    nextCursor:rows.length>50?rows[49].roster_subject_id:null,
    scheduleRevision:Number(scope.schedule_revision),accessRevision:Number(scope.access_revision)
  };
}
