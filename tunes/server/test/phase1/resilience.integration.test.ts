import {randomUUID} from "node:crypto";
import pg from "pg";
import request from "supertest";
import {expect,it} from "vitest";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("conserves a final seat across two API instances and replays the winning command once",async()=>{
  const {a,b,confirmed,db,decide,sql,targetId,versions}=await fixture("instant",1);
  const alternatePool=new pg.Pool({...db.runtime.options,max:2});
  try{
    const alternate=createCanonicalApp(alternatePool,attendanceAuthConfig,{accessRehearsal:true,trips:true,participation:true});
    const paths="/api/explorers/v1/participation/"+targetId;
    const firstKey=randomUUID(),secondKey=randomUUID();
    const joinAlternate=()=>request(alternate.app).post(paths+"/decision")
      .set("Origin",attendanceAuthConfig.baseURL).set("Cookie",b.cookie).set("Idempotency-Key",secondKey)
      .send({action:"join",...versions});
    const [first,second]=await Promise.all([decide(a,"join",{},firstKey),joinAlternate()]);
    expect([first.status,second.status].sort()).toEqual([200,409]);
    const winner=first.status===200?a:b;
    const loser=winner===a?second:first;
    expect(loser.body.error.code).toBe("FULL");
    const replay=winner===a?await decide(a,"join",{},firstKey):await joinAlternate();
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual((winner===a?first:second).body);
    expect(await confirmed()).toEqual([winner.userId]);
    const {rows:[counters]}=await sql.query(
      "SELECT count(DISTINCT e.id)::int AS events,count(d.id)::int AS deliveries "+
      "FROM change_events e JOIN deliveries d ON d.event_id=e.id "+
      "WHERE e.target_id=$1 AND e.event_type='approval'",[targetId]);
    expect(counters).toEqual({events:1,deliveries:2});
  } finally {
    await alternatePool.end();
  }
});
