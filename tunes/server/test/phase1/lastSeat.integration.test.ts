import {expect,it} from "vitest";
import type {Pool} from "pg";
import type {Response,Test} from "supertest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

// Queue the chosen winner first. The second backend can block upstream on
// a shared parent or identity, so follow the entire wait graph to our lock.
async function compete(sql:Pool,targetId:string,first:()=>Test,second:()=>Test){
  const gate=await sql.connect();
  const pending:Promise<Response>[]=[];
  try {
    await gate.query("BEGIN");
    const {rows:[lock]}=await gate.query("SELECT pg_backend_pid() AS pid FROM participation_targets WHERE target_id=$1 FOR UPDATE",[targetId]);
    for(const start of [first,second]){
      pending.push(Promise.resolve(start()));
      await expect.poll(async()=>{
        const {rows:[row]}=await sql.query(`WITH RECURSIVE blocked(pid) AS (
          SELECT $1::int
          UNION SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid=ANY(pg_blocking_pids(a.pid))
          WHERE a.datname=current_database()
        ) SELECT count(*)::int-1 AS waiting FROM blocked`,[lock.pid]);
        return row.waiting;
      },{interval:15,timeout:1500}).toBe(pending.length);
    }
  } finally {
    await gate.query("ROLLBACK");
    gate.release();
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

for(const viaInvite of [false,true]){
  it.each([true,false])((viaInvite?"one_spot_approve_vs_invite":"one_spot_join_vs_approve")+" approval first %s",async approvalFirst=>{
    const {sql,targetId,host,a,b,decide,setMode,invite,subject,confirmed,logistics}=await fixture("request");
    await decide(a,"request").expect(200);
    const roster=await subject(a);
    if(!viaInvite) await setMode("instant");
    const invitation=viaInvite?await invite(b):undefined;
    const approve=()=>decide(host,"approve",roster);
    const other=()=>invitation?invitation.accept():decide(b,"join");
    const results=await compete(sql,targetId,approvalFirst?approve:other,approvalFirst?other:approve);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect(results[1].body.error.code).toBe("FULL");
    const [winner,loser]=approvalFirst?[a,b]:[b,a];
    expect(await confirmed()).toEqual([winner.userId]);
    expect((await sql.query("SELECT * FROM access_grants WHERE target_id=$1 AND user_id=$2",[targetId,loser.userId])).rowCount).toBe(0);
    expect((await sql.query("SELECT state FROM participations WHERE target_id=$1 AND user_id=$2",[targetId,loser.userId])).rows)
      .toEqual(approvalFirst?[]:[{state:"requested"}]);
    if(invitation) expect((await sql.query("SELECT state FROM invitations WHERE id=$1",[invitation.id])).rows)
      .toEqual([{state:approvalFirst?"pending":"accepted"}]);
    await logistics(loser).expect(404);
  },15000);
}

it("same login joins concurrently once",async()=>{
  const {sql,targetId,a,decide,confirmed}=await fixture();
  const join=()=>decide(a,"join");
  const results=await compete(sql,targetId,join,join);
  expect(results.map(r=>r.status)).toEqual([200,200]);
  expect(results[0].body).toEqual(results[1].body);
  expect(await confirmed()).toEqual([a.userId]);
},15000);
