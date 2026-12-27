import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("creates optional departures atomically and preserves the private draft and receipt",async()=>{
  const {host,a,post,get,sql}=await fixture();
  const key=randomUUID();
  const title="New York group departure";
  const blank={title,source:{kind:"blank"}};
  const fold={date:"2027-11-07",time:"01:30",zone:"America/New_York"};
  const selected={...fold,offset:"-05:00"};
  const scheduled={...blank,startDate:fold.date,timeZone:fold.zone,groupOrigin:"  New York  "};
  const create=(body:object)=>post("trips",host,key).send(body);
  const gap={date:"2027-03-14",time:"02:30",zone:fold.zone};
  for(const invalid of [
    {...blank,departure:selected},
    {...scheduled,timeZone:undefined,departure:selected},
    {...scheduled,timeZone:"Etc/Void"},
    {...scheduled,departure:{...selected,date:"2027-11-08"}},
    {...scheduled,departure:{...selected,zone:"America/Chicago"}},
    {...scheduled,departure:{...selected,time:"25:30"}},
    {...scheduled,groupOrigin:"New York\nExact pickup instructions"},
    {...scheduled,startDate:gap.date,departure:gap},
    {...scheduled,departure:fold},
    {...scheduled,departure:{...fold,offset:"-06:00"}},
  ]){
    expect((await create(invalid).expect(422)).body.error.code).toBe("INVALID_INPUT");
  }
  expect((await sql.query("SELECT 1 FROM trips WHERE account_id=$1",[host.accountId])).rowCount).toBe(0);
  expect((await sql.query("SELECT 1 FROM collections WHERE account_id=$1 AND trip_copy IS NOT NULL",[host.accountId])).rowCount).toBe(0);
  expect((await sql.query("SELECT 1 FROM command_receipts WHERE user_id=$1 AND action_id=$2",[host.userId,key])).rowCount).toBe(0);

  const payload={...scheduled,departure:selected};
  const {body:trip}=await create(payload).expect(200);
  expect((await create(payload).expect(200)).body).toEqual(trip);
  await create({...payload,groupOrigin:"Brooklyn"}).expect(409);
  const {body:plan}=await get("trips/"+trip.tripId+"/plan",host).expect(200);
  expect(plan).toMatchObject({startDate:fold.date,endDate:fold.date,timeZone:fold.zone,
    departureTime:fold.time,groupOrigin:"New York"});
  expect(Date.parse(plan.startsAt)).toBe(Date.parse("2027-11-07T06:30:00Z"));
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  expect(summary).toMatchObject({departureOffset:selected.offset,audience:"private",published:false,mode:"view"});
  await get("public/trips/"+trip.targetId).expect(404);
  await get("trips/"+trip.tripId+"/plan",a).expect(404);
  expect((await sql.query("SELECT 1 FROM trips WHERE account_id=$1",[host.accountId])).rowCount).toBe(1);
});
