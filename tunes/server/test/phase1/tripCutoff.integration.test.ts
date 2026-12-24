import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("enforces DST gap and fold rules on the Trip schedule write",async()=>{
  const {host,post,patch,get}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"New York departure",source:{kind:"blank"}}).expect(200);
  const update=(departure:{date:string;time:string;zone:string;offset?:string})=>patch("trips/"+trip.tripId,host).send({
    title:"New York departure",expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:departure.date,endDate:departure.date,timeZone:departure.zone,departure},
  });
  const gap=await update({date:"2027-03-14",time:"02:30",zone:"America/New_York"}).expect(422);
  expect(gap.body.error.code).toBe("INVALID_INPUT");
  const fold=await update({date:"2027-11-07",time:"01:30",zone:"America/New_York"}).expect(422);
  expect(fold.body.error.code).toBe("INVALID_INPUT");
  const selected=await update({date:"2027-11-07",time:"01:30",zone:"America/New_York",offset:"-05:00"}).expect(200);
  const plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(Date.parse(plan.startsAt)).toBe(Date.parse("2027-11-07T06:30:00.000Z"));
  const summary=await get("trips/targets/"+trip.targetId,host).expect(200);
  expect(summary.body.departureOffset).toBe("-05:00");
});

it("closes new Trip admissions while preserving existing commitments and withdrawal",async()=>{
  const {host,a,b,c,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({
    title:"Bali at midnight",source:{kind:"blank"},startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
  }).expect(200);
  const path="trips/targets/"+trip.targetId;
  const publicPath="public/trips/"+trip.targetId;
  const participation="participation/"+trip.targetId;
  const {body:initial}=await get(path,host).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {body:access}=await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:initial.accessRevision,audience:"public",
  }).expect(200);
  expect((await get(publicPath).expect(200)).body).toMatchObject({
    startDate:"2035-01-10",startsAt:null,mode:"view",
  });
  await get(participation+"/status",a).expect(404);

  await patch("trips/"+trip.tripId,host).send({
    title:"Bali at midnight",expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"00:00",zone:"Asia/Makassar"}},
  }).expect(200);
  const {body:dated}=await get(path,host).expect(200);
  expect(new Date(dated.startsAt).toISOString()).toBe("2035-01-09T16:00:00.000Z");
  await patch(path+"/participation",host).send({
    expectedRevision:dated.revision,expectedAccessRevision:access.revision,mode:"request",capacity:3,
  }).expect(200);

  const status=(actor:typeof a)=>get(participation+"/status",actor).expect(200);
  const {body:available}=await status(a);
  expect(available.nextActions).toEqual(["request"]);
  let expected={expectedScheduleRevision:available.scheduleRevision,expectedAccessRevision:available.accessRevision};
  const decide=(actor:typeof a,action:string,additional:object={})=>
    post(participation+"/decision",actor).send({action,...expected,...additional});
  await decide(a,"request").expect(200);
  await decide(b,"request").expect(200);
  const rosterSubject=async(actor:typeof a)=>{
    const {rows:[person]}=await sql.query(
      'SELECT roster_subject_id AS "rosterSubjectId",revision::int AS "expectedParticipationRevision" FROM participations WHERE user_id=$1 AND target_id=$2',
      [actor.userId,trip.targetId]);
    return person;
  };
  await decide(host,"approve",await rosterSubject(a)).expect(200);

  // Place the same fixture on the other side of the DB clock. The Trip
  // trigger updates the pool cutoff and validates it against the start.
  await sql.query(
    "WITH local AS (SELECT (timezone('Asia/Makassar',clock_timestamp())::date-1) AS day) "+
    "UPDATE trips SET start_date=local.day,end_date=local.day,starts_at=local.day::timestamp AT TIME ZONE 'Asia/Makassar' "+
    "FROM local WHERE id=$1",[trip.tripId]);
  const {body:closed}=await status(c);
  expect(closed.nextActions).toEqual([]);
  expected={expectedScheduleRevision:closed.scheduleRevision,expectedAccessRevision:closed.accessRevision};
  expect((await decide(c,"request").expect(409)).body.error.code).toBe("CLOSED");
  expect((await decide(host,"approve",await rosterSubject(b)).expect(409)).body.error.code).toBe("CLOSED");
  expect((await status(a)).body).toMatchObject({status:"confirmed",nextActions:["withdraw"]});
  await decide(a,"withdraw").expect(200);
  expect((await decide(c,"request").expect(409)).body.error.code).toBe("CLOSED");
  expect((await status(b)).body.status).toBe("requested");
});
