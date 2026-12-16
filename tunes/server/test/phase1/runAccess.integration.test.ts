import {randomBytes,randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {ensureInitialAccount} from "../../auth/initialAccount";
import {createExplorersAuth,resolveExplorersAuthConfig} from "../../auth/betterAuth";

let db:Awaited<ReturnType<typeof phaseDatabase>>;
let auth:ReturnType<typeof createExplorersAuth>;
beforeAll(async()=>{
  db=await phaseDatabase();
  await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
  await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
  await db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
  auth=createExplorersAuth(db.runtime,resolveExplorersAuthConfig({
    EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
    GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture",
  }));
},60000);
afterAll(async()=>{await db?.close()});

async function login(){
  const userId=randomUUID();
  await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Host',$2)",[userId,userId+"@example.invalid"]);
  await db.owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$2,now())",[randomUUID(),userId]);

  const session=await (await auth.$context).internalAdapter.createSession(userId,false);
  return {userId,sessionId:session.id,sessionVersion:1};
}
async function host(){
  const actor=await login();
  return {actor,...await ensureInitialAccount(db.runtime,actor.userId)};
}

import {saveOffering} from "../../application/phase1/offerings";
const keys={version:1,keys:new Map([[1,randomBytes(32)]])};
const at=(time:string)=>({date:"2030-01-10",time,zone:"Asia/Makassar"});
const input={mode:"cohort",start:at("06:00"),end:at("10:00"),
  logistics:{meeting:"SECRET meeting",joining:"SECRET link"},
  sessions:[{id:randomUUID(),title:"Walk",start:at("07:00"),end:at("08:00"),logistics:{pickup:"SECRET pickup"}}]};
async function fixture(){
  expect((await db.owner.query("SELECT to_regclass('public.experience_runs') t")).rows[0].t).toBeTruthy();
  const {actor}=await host();
  const {offeringId}=await saveOffering(actor,{title:"Walk",family:"outdoor"},randomUUID(),db.runtime);
  const svc=await import("../../application/phase1/runs");
  return {actor,offeringId,...svc};
}
it("private_logistics_never_in_public_json",async()=>{
  const {actor,offeringId,saveRun,listRuns}=await fixture();
  const key=randomUUID();
  const saved=await saveRun(actor,input,key,db.runtime,keys,{offeringId});
  expect(await saveRun(actor,input,key,db.runtime,keys,{offeringId})).toEqual(saved);
  expect(JSON.stringify(saved)).not.toContain("SECRET");
  for(const table of ["experience_runs","experience_sessions","restricted_logistics"]){
    expect(JSON.stringify((await db.owner.query("SELECT * FROM "+table)).rows)).not.toContain("SECRET");
  }
  const outsider=(await host()).actor;
  await expect(listRuns(db.runtime,outsider,offeringId,keys)).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(saveRun(outsider,{expectedRevision:1},randomUUID(),db.runtime,keys,{runId:saved.runId})).rejects.toMatchObject({code:"NOT_FOUND"});
  const read=()=>listRuns(db.runtime,actor,offeringId,keys);
  expect((await read()).items[0]).toMatchObject(input);
  const patch={expectedRevision:1,sessions:[{id:input.sessions[0].id,title:"Revised"}]};
  const edited=await saveRun(actor,patch,randomUUID(),db.runtime,keys,{runId:saved.runId});
  // A date-only patch must keep the other instructions and child revisions.
  expect(edited.sessionTargets).toEqual(saved.sessionTargets);
  expect((await read()).items[0]).toMatchObject({revision:2,logistics:input.logistics,sessions:[{title:"Revised",logistics:input.sessions[0].logistics}]});
  const before=(await read()).items[0].sessions[0].revision;
  await saveRun(actor,{expectedRevision:2,logistics:{pickup:"Gate 3"}},randomUUID(),db.runtime,keys,{runId:saved.runId});
  expect((await read()).items[0]).toMatchObject({logistics:{...input.logistics,pickup:"Gate 3"},sessions:[{revision:before}]});
  await expect(saveRun(actor,patch,randomUUID(),db.runtime,keys,{runId:saved.runId})).rejects.toMatchObject({code:"CONFLICT"});
});
it("cohort_or_session_never_both",async()=>{
  const {actor,offeringId,saveRun}=await fixture();
  const create=(data:unknown)=>saveRun(actor,data,randomUUID(),db.runtime,keys,{offeringId});
  const single=await create({...input,sessions:[],recurrence:"Weekly"});
  expect(single.sessionTargets).toEqual([]);
  for(const invalid of [{mode:"drop_in",sessions:[]},{end:at("06:00")},{start:at("07:30")},{venueId:randomUUID()},{instructorId:randomUUID()}]){
    await expect(create({...input,sessions:[{...input.sessions[0],id:randomUUID()}],...invalid})).rejects.toMatchObject({code:"INVALID_INPUT"});
  }
  for(const mode of ["cohort","drop_in"]){
    const saved=await create({...input,mode,sessions:[{...input.sessions[0],id:randomUUID()}]});
    const {rows:[row]}=await db.owner.query("SELECT r.cutoff_at AS parent,s.cutoff_at AS child FROM experience_runs r JOIN experience_sessions s ON s.run_id=r.id WHERE r.id=$1",[saved.runId]);
    expect(row.parent?.toISOString()??null).toBe(mode==="cohort"?"2030-01-09T22:00:00.000Z":null);
    expect(row.child?.toISOString()??null).toBe(mode==="drop_in"?"2030-01-09T23:00:00.000Z":null);
  }
});

it("keeps outline days within saved runs in either edit order",async()=>{
  const {actor,offeringId,saveRun}=await fixture();
  const outline={title:"Walk",family:"outdoor",expectedRevision:1,steps:[{id:randomUUID(),day:2,title:"Return"}]};
  await saveOffering(actor,outline,randomUUID(),db.runtime,offeringId);
  const create=()=>saveRun(actor,{...input,sessions:[]},randomUUID(),db.runtime,keys,{offeringId});
  await expect(create()).rejects.toMatchObject({code:"INVALID_INPUT"});
  await saveOffering(actor,{...outline,steps:[],expectedRevision:2},randomUUID(),db.runtime,offeringId);
  await create();
  await expect(saveOffering(actor,{...outline,expectedRevision:3},randomUUID(),db.runtime,offeringId)).rejects.toMatchObject({code:"INVALID_INPUT"});
});
it("rechecks instructors and authenticates encrypted records across key rotation",async()=>{
  const {actor,offeringId,saveRun,listRuns}=await fixture();
  const instructorId=(await host()).accountId;
  await db.owner.query("INSERT INTO public_credits(subject_id,profile_id,role,accepted_at) SELECT target_id,$2,'instructor',now() FROM experience_offerings WHERE id=$1",[offeringId,instructorId]);
  const saved=await saveRun(actor,{...input,instructorId,sessions:[]},randomUUID(),db.runtime,keys,{offeringId});
  const rotated={version:2,keys:new Map([...keys.keys,[2,randomBytes(32)] as const])};
  const read=async()=>(await listRuns(db.runtime,actor,offeringId,rotated)).items[0];
  expect((await read()).instructorId).toBe(instructorId);
  await db.owner.query("UPDATE public_credits SET revoked_at=now() WHERE profile_id=$1",[instructorId]);
  expect((await read()).instructorId).toBeUndefined();
  await saveRun(actor,{expectedRevision:1,logistics:{meeting:null}},randomUUID(),db.runtime,rotated,{runId:saved.runId});
  expect((await read()).logistics).toEqual({meeting:null,joining:"SECRET link"});
  await db.owner.query("UPDATE restricted_logistics SET ciphertext='bad' WHERE target_id=$1",[saved.targetId]);
  await expect(read()).rejects.toMatchObject({code:"UNAVAILABLE"});
});
