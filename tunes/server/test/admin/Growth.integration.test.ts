import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { workspaceDatabase } from "./workspaceDatabase";

const fixture = workspaceDatabase();
const dayMs = 86_400_000;
const dateKey = (stamp:number) => new Date(stamp).toISOString().slice(0,10);
const utcToday = () => Math.floor(Date.now()/dayMs)*dayMs;

async function capture(day:string) {
  const {db}=fixture();
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE ops_retention");
    const {rows:[row]}=await client.query<{changed:number}>("SELECT ops.capture_growth($1::date) AS changed",[day]);
    await client.query("COMMIT");
    return row.changed;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function summaries(day:string) {
  const {db}=fixture();
  const {rows}=await db.query<{metric:string;value:string|null;coverage:string;captured_at:Date}>(
    "SELECT metric,value,coverage,captured_at FROM ops.daily_snapshots WHERE definition_version=2 AND snapshot_day=$1 ORDER BY metric",[day]);
  return Object.fromEntries(rows.map(({metric,...entry})=>[metric,entry]));
}

describe("D1 · UTC growth snapshots",()=>{
  it("counts distinct events, preserves unknown coverage and revises only changed recent rows",async()=>{
    const {db,fixture:{linked,emptySignup,disconnected}}=fixture();
    const today=utcToday(), start=today-dayMs, day=dateKey(start);
    const at=(hours:number)=>new Date(start+hours*3_600_000);
    await db.query(`UPDATE public.music_schema_migrations SET applied_at=CASE
      WHEN id='0089_super_admin_activation_sources' THEN $2::timestamptz
      WHEN id='0090_super_admin_first_guest_publication' THEN $3::timestamptz
      ELSE $1::timestamptz END
      WHERE id IN ('0022_explorers_identity','0073_super_admin_operations',
        '0089_super_admin_activation_sources','0090_super_admin_first_guest_publication')`,[at(-2),at(12),at(24)]);
    await db.query("UPDATE public.auth_user SET created_at=$1",[at(25).toISOString()]);
    await db.query("UPDATE public.creator_accounts SET created_at=$1",[at(25)]);
    await db.query("UPDATE public.initial_account_bindings SET created_at=$1",[at(25)]);
    await db.query("UPDATE public.auth_user SET created_at=$2 WHERE id=$1",[emptySignup.userId,at(10).toISOString()]);
    await db.query("UPDATE public.creator_accounts SET created_at=$2 WHERE id=$1",[emptySignup.accountId,at(10)]);
    await db.query("UPDATE public.initial_account_bindings SET created_at=$2 WHERE account_id=$1",[emptySignup.accountId,at(10)]);
    await db.query(`INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
      VALUES ($1,'onboarding_complete',$3,$3,$3),($2,'onboarding_complete',$4,$4,$4)`,[linked,disconnected,at(11),at(13)]);
    await db.query("DELETE FROM ops.daily_snapshots WHERE definition_version=2 AND snapshot_day=$1",[day]);
    expect(await capture(day)).toBe(10);
    const first=await summaries(day);
    expect(first).toMatchObject({
      users:{value:"1",coverage:"partial"},
      accounts:{value:"1",coverage:"complete"},
      organicCreated:{value:"1",coverage:"partial"},
      firstOwned:{value:"1",coverage:"partial"},
      handovers:{value:"0",coverage:"complete"},
      onboardingCompleted:{value:"1",coverage:"partial"},
      firstOriginalSaves:{value:"0",coverage:"partial"},
      firstPublications:{value:null,coverage:"unavailable"}
    });
    expect(await capture(day)).toBe(0);
    expect(await summaries(day)).toEqual(first);
    const extra="growth-late-"+randomUUID();
    await db.query(`INSERT INTO public.auth_user(id,name,email,email_verified,created_at,updated_at)
      VALUES($1,'Late fixture',$1||'@example.invalid',true,$2,$2)`,[extra,at(15).toISOString()]);
    expect(await capture(day)).toBe(1);
    const changed=await summaries(day);
    expect(changed.users).toMatchObject({value:"2",coverage:"partial"});
    expect(changed.accounts).toEqual(first.accounts);
  });

  it("serializes one day, preserves frozen days, and denies reader and public runtime capture",async()=>{
    const {db,guest,reader}=fixture();
    const today=utcToday(), recent=dateKey(today-2*dayMs), frozen=dateKey(today-15*dayMs);
    await db.query("DELETE FROM ops.daily_snapshots WHERE definition_version=2 AND snapshot_day=$1",[recent]);
    await db.query(`INSERT INTO ops.daily_snapshots(snapshot_day,definition_version,metric,value,coverage,captured_at)
      VALUES ($1,2,'users',9,'partial',now()) ON CONFLICT DO NOTHING`,[frozen]);
    const lock=await db.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT pg_advisory_xact_lock(44091,$1::date-DATE '2000-01-01')",[recent]);
      expect(await capture(recent)).toBe(0);
      expect(await summaries(recent)).toEqual({});
    } finally {
      await lock.query("ROLLBACK").finally(()=>lock.release());
    }
    expect(await capture(recent)).toBe(10);
    await expect(capture(dateKey(today))).rejects.toMatchObject({code:"22023"});
    await expect(capture(frozen)).rejects.toMatchObject({code:"22023"});
    expect((await summaries(frozen)).users).toMatchObject({value:"9",coverage:"partial"});
    for(const pool of [reader,guest]) {
      await expect(pool.query("SELECT ops.capture_growth($1::date)",[recent])).rejects.toMatchObject({code:"42501"});
      await expect(pool.query("UPDATE ops.daily_snapshots SET value=42 WHERE snapshot_day=$1",[recent]))
        .rejects.toMatchObject({code:"42501"});
    }
  });
});
