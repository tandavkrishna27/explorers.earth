import { describe, expect, it } from "vitest";
import { adminAuthority } from "../../admin/context";
import { growthSeries } from "../../admin/metrics";
import { workspaceDatabase } from "./workspaceDatabase";

const workspace=workspaceDatabase();
const dayMs=86_400_000;
const isoDay=(stamp:number)=>new Date(stamp).toISOString().slice(0,10);

describe("D2 · Daily growth series",()=>{
  it("reads only version 2 totals and preserves covered, partial and missing values",async()=>{
    const {db,ctx,reader,guest}=workspace();
    const context=ctx();
    const today=Math.floor(context.now.valueOf()/dayMs)*dayMs;
    const from=isoDay(today-3*dayMs), middle=isoDay(today-2*dayMs), through=isoDay(today-dayMs);
    await db.query(`INSERT INTO ops.daily_snapshots(snapshot_day,definition_version,metric,dimension,bucket,value,coverage,captured_at)
      VALUES ($1,2,'users','total','all',0,'partial',now()),
        ($1,2,'accounts','total','all',3,'complete',now()),
        ($2,2,'accounts','total','all',NULL,'unavailable',now()),
        ($3,2,'users','source','unused',42,'complete',now()),
        ($3,1,'accounts','total','all',99,'complete',now())`,[from,middle,through]);
    const missing={value:null,coverage:"missing",capturedAt:null};
    const report=await growthSeries(context,{range:"custom",from,through});
    expect(report).toMatchObject({
      definitionVersion:2, from, toExclusive:isoDay(today), rows:[
        {day:from,users:{value:0,coverage:"partial"},accounts:{value:3,coverage:"complete"}},
        {day:middle,users:missing,accounts:{value:null,coverage:"unavailable",capturedAt:expect.any(String)}},
        {day:through,users:missing,accounts:missing}
      ]
    });
    const audit=await db.query(`SELECT target_ref,outcome_code FROM ops.audit_events
      WHERE event_type='report_read' AND target_ref='growth_series'`);
    expect(audit.rows).toEqual([{target_ref:"growth_series",outcome_code:"allowed"}]);
    await expect(growthSeries(ctx(),{range:"today"})).rejects.toMatchObject({status:400});
    await expect(growthSeries(ctx(),{range:"7",source:"direct"})).rejects.toMatchObject({status:400});
    await expect(growthSeries(ctx(),{range:"custom",from:isoDay(today-91*dayMs),through})).rejects.toMatchObject({status:400});
    await expect(reader.query("SELECT 1 FROM ops.daily_snapshots LIMIT 1")).rejects.toMatchObject({code:"42501"});
    await expect(guest.query("SELECT 1 FROM ops.daily_snapshots LIMIT 1")).rejects.toMatchObject({code:"42501"});

    const authority=[...adminAuthority(ctx()).parameters];
    const call="SELECT ops.admin_growth_series($1,$2,$3,$4,$5,$6,$7,$8::date,$9::date)";
    await expect(reader.query(call,[...authority,from,isoDay(today+dayMs)])).rejects.toMatchObject({code:"22023"});
    authority[3]=Number(authority[3])+1;
    await expect(reader.query(call,[...authority,from,isoDay(today)])).rejects.toMatchObject({code:"28000"});
    expect((await db.query("SELECT 1 FROM ops.audit_events WHERE event_type='report_read' AND target_ref='growth_series'")).rowCount).toBe(1);
  });
});
