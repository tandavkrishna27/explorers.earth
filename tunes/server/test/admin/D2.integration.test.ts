import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { adminAuthority } from "../../admin/context";
import { growthSeries } from "../../admin/metrics";
import { workspaceDatabase } from "./workspaceDatabase";

const workspace=workspaceDatabase();
const dayMs=86_400_000;
const isoDay=(stamp:number)=>new Date(stamp).toISOString().slice(0,10);

describe("D2 · Daily growth series",()=>{
  it("reads only approved version 2 totals with independent breakdown coverage",async()=>{
    const {db,ctx,reader,guest}=workspace();
    const context=ctx();
    const today=Math.floor(context.now.valueOf()/dayMs)*dayMs;
    const from=isoDay(today-3*dayMs), middle=isoDay(today-2*dayMs), through=isoDay(today-dayMs);
    await db.query(`INSERT INTO ops.daily_snapshots(snapshot_day,definition_version,metric,dimension,bucket,value,coverage,captured_at)
      VALUES ($1,2,'users','total','all',0,'partial',now()),
        ($1,2,'accounts','total','all',3,'complete',now()),
        ($1,2,'organicCreated','total','all',2,'partial',now()),
        ($1,2,'seededCreated','total','all',1,'partial',now()),
        ($1,2,'unknownOrigin','total','all',0,'partial',now()),
        ($1,2,'handovers','total','all',0,'complete',now()),
        ($2,2,'accounts','total','all',NULL,'unavailable',now()),
        ($2,2,'organicCreated','total','all',NULL,'unavailable',now()),
        ($2,2,'handovers','total','all',4,'complete',now()),
        ($2,2,'seededCreated','source','other',99,'complete',now()),
        ($3,1,'organicCreated','total','all',99,'complete',now()),
        ($3,2,'firstPublications','total','all',99,'complete',now()),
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
    expect(report.rows.map(row => row.breakdowns)).toEqual([
      {
        organicCreated:{value:2,coverage:"partial",capturedAt:expect.any(String)},
        seededCreated:{value:1,coverage:"partial",capturedAt:expect.any(String)},
        unknownOrigin:{value:0,coverage:"partial",capturedAt:expect.any(String)},
        handovers:{value:0,coverage:"complete",capturedAt:expect.any(String)},
      },
      {
        organicCreated:{value:null,coverage:"unavailable",capturedAt:expect.any(String)},
        seededCreated:missing,unknownOrigin:missing,
        handovers:{value:4,coverage:"complete",capturedAt:expect.any(String)},
      },
      {organicCreated:missing,seededCreated:missing,unknownOrigin:missing,handovers:missing},
    ]);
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
  it("reports only mature covered retained organic activation and separates uncovered, younger and erased cohorts", async () => {
    const {db,ctx,reader,guest}=workspace();
    const today=Math.floor(ctx().now.valueOf()/dayMs)*dayMs;
    const at=(age:number,hour=0)=>new Date(today-age*dayMs+hour*3_600_000);
    const on=(age:number)=>isoDay(at(age).valueOf());
    await db.query(`UPDATE public.music_schema_migrations SET applied_at=$1
      WHERE id IN ('0089_super_admin_activation_sources','0090_super_admin_first_guest_publication')`,[at(13,12)]);
    async function organic(age:number,deleted=false) {
      const id=randomUUID(), user="activation-owner-"+id, created=at(age,9);
      await db.query("INSERT INTO public.auth_user(id,name,email,email_verified) VALUES($1,'Organic fixture',$1||'@example.invalid',true)",[user]);
      await db.query(`INSERT INTO public.creator_accounts(id,created_at,status,deleted_at)
        VALUES ($1,$2,CASE WHEN $3 THEN 'deleted' ELSE 'active' END,CASE WHEN $3 THEN now() END)`,[id,created,deleted]);
      await db.query("INSERT INTO public.account_memberships(account_id,user_id,created_at) VALUES($1,$2,$3)",[id,user,created]);
      await db.query("INSERT INTO public.initial_account_bindings(account_id,user_id,created_at) VALUES($1,$2,$3)",[id,user,created]);
      return id;
    }
    const activated=await organic(12), late=await organic(10), gap=await organic(9);
    await organic(14);
    await organic(13);
    await organic(3);
    await organic(11,true);
    await db.query(`INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
      SELECT id,key,occurred,coverage,occurred FROM (VALUES
        ($1::uuid,'onboarding_complete',$4::timestamptz,$11::timestamptz),
        ($1,'first_original_save',$5::timestamptz,$11),
        ($1,'first_publication',$6::timestamptz,$11),
        ($2,'onboarding_complete',$7::timestamptz,$11),
        ($2,'first_original_save',$8::timestamptz,$11),
        ($2,'first_publication',$9::timestamptz,$11),
        ($3,'onboarding_complete',$10::timestamptz,$10)
      ) milestone(id,key,occurred,coverage)`,[activated,late,gap,at(12,10),at(11),at(5,9),at(10,10),at(9),at(2),at(8),at(13,12)]);
    const full=(await growthSeries(ctx(),{range:"custom",from:on(14),through:on(2)})).activation;
    expect(full).toMatchObject({
      cohort:"retained_organic",coverage:"partial",rateStatus:"available",starters:2,activated:1,
      excludedUncovered:2,younger:1,excludedDeleted:1,excludedSourceGap:1,
      funnel:{setupCompleted:2,originalSaved:2},
    });
    const query=async(age:number)=>(await growthSeries(ctx(),{range:"custom",from:on(age),through:on(age)})).activation;
    expect(await query(14)).toMatchObject({rateStatus:"before_coverage",starters:null,activated:null});
    expect(await query(3)).toMatchObject({rateStatus:"awaiting_maturity",starters:null,activated:null});
    expect(await query(11)).toMatchObject({rateStatus:"only_deleted",starters:0,activated:0,excludedDeleted:1});
    expect(await query(10)).toMatchObject({rateStatus:"available",starters:1,activated:0,funnel:{setupCompleted:1,originalSaved:1}});
    expect(await query(9)).toMatchObject({rateStatus:"source_gap",starters:0,activated:0,excludedSourceGap:1});
    expect(await query(8)).toMatchObject({rateStatus:"empty",starters:0,activated:0,funnel:null});

    const outOfOrder=await organic(8);
    const afterDeadline=await organic(8);
    await db.query(`INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
      SELECT id,key,occurred,$3,occurred FROM (VALUES
        ($1::uuid,'onboarding_complete',$4::timestamptz),
        ($1,'first_original_save',$5::timestamptz),
        ($2,'onboarding_complete',$6::timestamptz)
      ) milestone(id,key,occurred)`,[outOfOrder,afterDeadline,at(13,12),at(8,12),at(8,10),at(1,10)]);
    expect(await query(8)).toMatchObject({
      rateStatus:"available",starters:2,activated:0,funnel:{setupCompleted:1,originalSaved:0},
    });
    const direct="SELECT ops.report_retained_activation(current_date-10,current_date-9,now())";
    await expect(reader.query(direct)).rejects.toMatchObject({code:"42501"});
    await expect(guest.query(direct)).rejects.toMatchObject({code:"42501"});
  });

});
