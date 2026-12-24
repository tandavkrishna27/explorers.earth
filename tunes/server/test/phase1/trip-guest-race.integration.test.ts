import {randomUUID} from "node:crypto";
import pg from "pg";
import request from "supertest";
import {expect,it} from "vitest";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
type Fixture=Awaited<ReturnType<typeof fixture>>;

async function publicInstantTrip({host,get,patch,post,sql}:Fixture,capacity:number,
  departure={date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}){
  const title="Coastal route at sunrise";
  const {body:trip}=await post("trips",host).send({title,source:{kind:"blank"}}).expect(200);
  await patch("trips/"+trip.tripId,host).send({title,expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:departure.date,endDate:departure.date,timeZone:departure.zone,departure},
  }).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const target="trips/targets/"+trip.targetId;
  const {body:before}=await get(target,host).expect(200);
  const {body:access}=await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:before.accessRevision,audience:"public",
  }).expect(200);
  const {body:published}=await get(target,host).expect(200);
  await patch(target+"/participation",host).send({expectedRevision:published.revision,expectedAccessRevision:access.revision,
    mode:"instant",capacity,
  }).expect(200);
  return {title,targetId:trip.targetId,path:"participation/"+trip.targetId};
}

it("lets exactly one viewer claim and replay the last Trip place across two API instances",async()=>{
  const context=await fixture();
  const {db,sql,host,get,post,viewerLogin}=context;
  const [a,b]=await Promise.all([viewerLogin(),viewerLogin()]);
  const {title,targetId,path}=await publicInstantTrip(context,1);
  const [statusA,statusB]=await Promise.all([get(path+"/status",a).expect(200),get(path+"/status",b).expect(200)]);
  expect(statusA.body).toEqual(statusB.body);
  expect(statusA.body).toMatchObject({targetId,status:"available",nextActions:["join"]});
  const input={action:"join",expectedScheduleRevision:statusA.body.scheduleRevision,expectedAccessRevision:statusA.body.accessRevision};
  const alternatePool=new pg.Pool({...db.runtime.options,max:2});
  try{
    const alternate=createCanonicalApp(alternatePool,attendanceAuthConfig,{accessRehearsal:true,trips:true,participation:true});
    const keyA=randomUUID(),keyB=randomUUID();
    const submitA=()=>post(path+"/decision",a,keyA).send(input);
    const submitB=()=>request(alternate.app).post("/api/explorers/v1/"+path+"/decision")
      .set("Cookie",b.cookie).set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",keyB).send(input);
    const [first,second]=await Promise.all([submitA(),submitB()]);
    expect([first.status,second.status].sort()).toEqual([200,409]);
    const aWon=first.status===200;
    const winner=aWon?a:b,loser=aWon?b:a;
    const accepted=aWon?first:second,rejected=aWon?second:first;
    expect(accepted.body).toMatchObject({targetId,status:"confirmed"});
    expect(rejected.body.error.code).toBe("FULL");
    const replay=await (aWon?submitA():submitB()).expect(200);
    expect(replay.body).toEqual(accepted.body);

    const {rows}=await sql.query("SELECT user_id,state FROM participations WHERE target_id=$1",[targetId]);
    expect(rows).toEqual([{user_id:winner.userId,state:"confirmed"}]);
    const roster=(await get(path+"/roster",host).expect(200)).body;
    expect(roster.items).toEqual([{
      rosterSubjectId:expect.any(String),displayName:"Viewer",status:"confirmed",participationRevision:accepted.body.participationRevision,
      nextActions:["remove"],
    }]);
    await get(path+"/roster",loser).expect(404);
    const winnerTimeline=(await get("viewer/timeline?targetId="+targetId,winner).expect(200)).body;
    expect(winnerTimeline.items).toEqual([expect.objectContaining({targetId,title,status:"confirmed",roles:["attendee"]})]);
    await get("viewer/timeline?targetId="+targetId,loser).expect(404);
    const {rows:[notifications]}=await sql.query(
      "SELECT count(DISTINCT e.id)::int AS events,count(d.id)::int AS deliveries "+
      "FROM change_events e JOIN deliveries d ON d.event_id=e.id WHERE e.target_id=$1 AND e.event_type='approval'",[targetId]);
    expect(notifications).toEqual({events:1,deliveries:2});
  }finally{
    await alternatePool.end();
  }
});

it("allows a Trip join one microsecond before cutoff and closes admission at equality",async()=>{
  const context=await fixture();
  const {db,sql,viewerLogin}=context;
  const [a,b]=await Promise.all([viewerLogin(),viewerLogin()]);
  const {rows:[boundary]}=await sql.query<{date:string;time:string;cutoff:string;lastInstant:string}>(`
    WITH utc AS (
      SELECT date_trunc('minute',pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')+interval '10 minutes' AS cutoff
    ) SELECT cutoff::date::text AS date,to_char(cutoff,'HH24:MI') AS time,
      to_char(cutoff,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff,
      to_char(cutoff-interval '1 microsecond','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "lastInstant"
      FROM utc`);
  const {targetId,path}=await publicInstantTrip(context,2,{date:boundary.date,time:boundary.time,zone:"UTC"});

  // Scope the exact clock to these API pools. The migration functions still use
  // pg_catalog and the real wall clock, and normal connections cannot resolve this function.
  await sql.query(`CREATE SCHEMA trip_cutoff_fixture;
    CREATE FUNCTION trip_cutoff_fixture.clock_timestamp() RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog
      AS $$ SELECT current_setting('trip_cutoff_fixture.instant')::timestamptz $$;
    REVOKE ALL ON FUNCTION trip_cutoff_fixture.clock_timestamp() FROM PUBLIC;
    GRANT USAGE ON SCHEMA trip_cutoff_fixture TO music_runtime;
    GRANT EXECUTE ON FUNCTION trip_cutoff_fixture.clock_timestamp() TO music_runtime`);
  const poolAt=(instant:string)=>new pg.Pool({...db.runtime.options,max:2,
    options:[db.runtime.options.options,"-c search_path=trip_cutoff_fixture,pg_catalog,public","-c trip_cutoff_fixture.instant="+instant]
      .filter(Boolean).join(" ")});
  const earlier=poolAt(boundary.lastInstant),exact=poolAt(boundary.cutoff);
  try{
    const guestAt=async(pool:pg.Pool,instant:string,cookie:string)=>{
      const {rows:[clock]}=await pool.query("SELECT clock_timestamp()=$1::timestamptz AS exact, "+
        "pg_catalog.clock_timestamp()<$2::timestamptz AS real_departure_pending",[instant,boundary.cutoff]);
      expect(clock).toEqual({exact:true,real_departure_pending:true});
      const api=request(createCanonicalApp(pool,attendanceAuthConfig,{accessRehearsal:true,trips:true,participation:true}).app);
      const url="/api/explorers/v1/"+path;
      const {body:status}=await api.get(url+"/status").set("Cookie",cookie).expect(200);
      const join=()=>api.post(url+"/decision").set("Cookie",cookie).set("Origin",attendanceAuthConfig.baseURL)
        .set("Idempotency-Key",randomUUID()).send({action:"join",expectedScheduleRevision:status.scheduleRevision,
          expectedAccessRevision:status.accessRevision});
      return {status,join};
    };
    const before=await guestAt(earlier,boundary.lastInstant,a.cookie);
    expect(before.status).toMatchObject({targetId,status:"available",nextActions:["join"]});
    expect((await before.join().expect(200)).body).toMatchObject({targetId,status:"confirmed"});

    const atCutoff=await guestAt(exact,boundary.cutoff,b.cookie);
    expect(atCutoff.status).toMatchObject({targetId,status:"unavailable",nextActions:[]});
    expect((await atCutoff.join().expect(409)).body.error.code).toBe("CLOSED");
    const {rows}=await sql.query("SELECT user_id,state FROM participations WHERE target_id=$1",[targetId]);
    expect(rows).toEqual([{user_id:a.userId,state:"confirmed"}]);
  }finally{
    await Promise.all([earlier.end(),exact.end()]);
    await sql.query("DROP FUNCTION trip_cutoff_fixture.clock_timestamp(); DROP SCHEMA trip_cutoff_fixture");
  }
});
