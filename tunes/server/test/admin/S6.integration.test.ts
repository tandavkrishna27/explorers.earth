import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { adminAuthority } from "../../admin/context";
import { configureRecordReads, readHolds } from "../../admin/lookup";
import { today } from "../../admin/metrics";
import { workspaceDatabase } from "./workspaceDatabase";
import { holdFixtures } from "./holdFixtures";

const env = workspaceDatabase();
const { hide } = holdFixtures(env);

function rawRead(filter: object, authority = adminAuthority(env().ctx()).parameters) {
  return env().reader.query(
    "SELECT ops.read_admin_records($1,$2,$3,$4,$5,$6,$7,'holds',$8::jsonb) AS result",
    [...authority, JSON.stringify(filter)]);
}

describe.sequential("S6 founder review queue", () => {
  beforeEach(() => configureRecordReads({publicOrigin:"https://example.invalid",privateInspection:false}));

  it("supports the audited holds operation on the existing founder reader", async () => {
    const { linked } = env().fixture;
    await hide("profile", linked);
    const {rows} = await rawRead({status:"due"});
    expect(rows[0].result).toMatchObject({coverage:"complete",total:1,next:null,
      items:[{type:"profile",targetId:linked,account:{name:"River Club"},available:true,due:true}]});
  });

  it("counts each open decision once, including nested, overlapping and future reviews", async () => {
    const {db,fixture:{linked,disconnected},ctx} = env();
    const list = randomUUID(), guide = randomUUID(), item = randomUUID(), entity = randomUUID();
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order)
      VALUES ($1,$3,'books','Confidential shelf','confidential-shelf',0),
             ($2,$3,'guides','Confidential guide','confidential-guide',0)`,[list,guide,linked]);
    await db.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','Confidential book','manual')",[entity]);
    await db.query("INSERT INTO recommendations(id,account_id,entity_id,category) VALUES ($1,$2,$3,'books')",[item,linked,entity]);
    await db.query(`INSERT INTO collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0)`,[list,linked,item]);
    const releaseProfile = await hide("profile",linked);
    const releaseFirst = await hide("list",list);
    await hide("list",list);
    await hide("recommendation",item);
    await hide("guide",guide,1);
    const page = await readHolds(ctx(),{});
    expect(page.total).toBe(5);
    expect(page.items.map(h=>h.type)).toEqual(["profile","list","list","recommendation","guide"]);
    expect(page.items[4]).toMatchObject({targetId:guide,version:"1",due:false,category:"guides",available:true});
    expect(page.items[3]).toMatchObject({targetId:item,due:true,category:"books",available:true});
    expect(JSON.stringify(page)).not.toMatch(/confidential|synthetic|reason|ticket|notice|@example/i);
    const due = await readHolds(ctx(),{status:"due"});
    expect(due.total).toBe(4);
    expect((await today(ctx())).dueHolds).toBe(due.total);
    expect((await readHolds(ctx(),{accountId:disconnected})).total).toBe(0);
    expect((await readHolds(ctx(),{type:"guide",status:"due"})).total).toBe(0);
    const scope = {accountId:linked,targetId:list,type:"list"} as const;
    expect((await readHolds(ctx(),scope)).items).toEqual(page.items.slice(1,3));
    await releaseFirst();
    await releaseProfile();
    expect((await readHolds(ctx(),scope)).items).toEqual([page.items[2]]);
    expect((await today(ctx())).dueHolds).toBe(2);
    expect((await readHolds(ctx(),{status:"due"})).items).toEqual(page.items.slice(2,4));
    // An orphaned restriction must stay in the count without linking to a different record.
    await db.query("DELETE FROM public.collections WHERE id=$1",[guide]);
    expect((await readHolds(ctx(),{type:"guide"})).items).toEqual([
      {...page.items[4],available:false,category:null,targetVersion:null}]);
  });

  it("pages beyond Today's ten issues without skipping rows when the cursor is released", async () => {
    const {ctx,fixture:{linked}} = env();
    const releases = [];
    for (let i=0;i<27;i++) releases.push(await hide("profile",linked));
    const first = await readHolds(ctx(),{status:"due"});
    expect(first.items).toHaveLength(25);
    expect(first.next).toBe(first.items[24].id+".1");
    expect(first.total).toBe((await today(ctx())).dueHolds);
    await releases[24]();
    const last = await readHolds(ctx(),{status:"due",cursor:first.next!});
    expect(last).toMatchObject({total:26,next:null});
    expect(last.items).toHaveLength(2);
    expect(new Set([...first.items,...last.items].map(row=>row.id)).size).toBe(27);
    await expect(readHolds(ctx(),{cursor:randomUUID()+".1"})).rejects.toMatchObject({status:409});
  });

  it("rejects a changed page boundary instead of skipping reviews after a renewal", async () => {
    const {db,ctx,fixture:{linked,founder}} = env();
    for (let i=0;i<26;i++) await hide("profile",linked);
    const before = await readHolds(ctx(),{});
    const boundary = before.items[24];
    await db.query(`INSERT INTO ops.audit_events
      (environment,actor,actor_grant_id,request_id,request_key,payload_digest,event_type,reason_code,
       outcome_code,hold_id,hold_version,review_due_at)
      VALUES ('test','founder',$1,gen_random_uuid(),gen_random_uuid(),sha256('renew'),'hold_reviewed',
        'fixture','renewed',$2,1,now()+interval '7 days')`,[founder.grantId,boundary.id]);
    await expect(readHolds(ctx(),{cursor:before.next!})).rejects.toMatchObject({status:409});
    const after = await readHolds(ctx(),{});
    expect(after.total).toBe(26);
    expect(after.items[24].id).not.toBe(boundary.id);
    expect((await readHolds(ctx(),{cursor:after.next!})).items).toMatchObject([
      {id:boundary.id,version:"2",due:false}]);
    expect((await readHolds(ctx(),{status:"due"})).total).toBe((await today(ctx())).dueHolds);
  });

  it("requires founder authority and audit, with no reader or guest access to underlying rows", async () => {
    const {ctx,fixture:{linked},db,guest,reader} = env();
    await hide("profile",linked);
    const identity = ctx();
    await readHolds(identity,{status:"due",accountId:linked});
    const audit = await db.query(`SELECT event_type,target_type,target_ref,outcome_code
      FROM ops.audit_events WHERE request_id=$1 AND event_type='content_read'`,[identity.requestId]);
    expect(audit.rows).toEqual([{event_type:"content_read",target_type:"content",target_ref:linked,outcome_code:"allowed"}]);
    for (const pool of [guest,reader]) {
      await expect(pool.query("SELECT * FROM ops.visibility_holds")).rejects.toMatchObject({code:"42501"});
      await expect(pool.query("SELECT ops.admin_hold_page('{}')")).rejects.toMatchObject({code:"42501"});
    }
    const invalid = adminAuthority(ctx()).parameters.slice();
    invalid[4] = Buffer.alloc(32);
    await expect(rawRead({},invalid)).rejects.toMatchObject({code:"28000"});
    for (const filter of [{status:"all"},{targetId:linked},{type:"unknown"},{status:null},{inspectionId:randomUUID()}]) {
      await expect(rawRead(filter)).rejects.toMatchObject({code:"22023"});
    }
    await db.query(`CREATE FUNCTION public.suppress_hold_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RETURN NULL; END; $$;
      CREATE TRIGGER suppress_hold_audit BEFORE INSERT ON ops.audit_events
      FOR EACH ROW WHEN (NEW.event_type='content_read') EXECUTE FUNCTION public.suppress_hold_audit()`);
    await expect(readHolds(ctx(),{})).rejects.toMatchObject({status:503});
  });
});
