import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { DecisionPreview, DecisionReceipt } from "../../../shared/admin/contracts";
import type { AuthKeys } from "../../admin/auth/keys";
import { createInbox } from "../../admin/inbox";
import { supportScenario } from "../uat/supportScenario";
import { createDecisions } from "../../admin/decisions";
import { configureRecordReads, readHolds } from "../../admin/lookup";
import { holdFixtures } from "./holdFixtures";
import { workspaceDatabase } from "./workspaceDatabase";

const env = workspaceDatabase();
const keys: AuthKeys = {
  environment:"test", encryptionVersion:1, pinVersion:1,
  encryption:{1:randomBytes(32).toString("hex")}, pins:{1:randomBytes(32).toString("hex")},
};
const list = randomUUID(), guide = randomUUID(), recommendation = randomUUID();
type Kind = "profile" | "list" | "guide" | "recommendation";
type Hold = {id:string; version:string};

// Recreate the API on every call. The request key, review version and
// visibility check must survive a process restart.
async function call<T>(path:string, input:unknown, params:Record<string,string>={}, moderation=true):Promise<T> {
  const handler = createDecisions(env().command,keys,moderation).endpoints.find(e=>e.path===path)?.handler;
  if (!handler) throw Error("Missing route "+path);
  return await handler(env().ctx(),input,params) as T;
}
function target(type:Kind) {
  const id = {profile:env().fixture.linked,list,guide,recommendation}[type];
  return {type,id,version:"1"};
}
function hide(type:Kind) {
  return {requestKey:randomUUID(),action:"hide",reasonCode:"moderation",target:target(type),
    change:{type:"hide",accountId:env().fixture.linked,notice:"under_review"}};
}
function restore(type:Kind, hold:Hold) {
  return {requestKey:randomUUID(),action:"restore",reasonCode:"moderation",target:target(type),
    change:{type:"restore",accountId:env().fixture.linked,holdId:hold.id,holdVersion:hold.version}};
}
const preview = (input:unknown) => call<DecisionPreview>("/actions/preview",input);
const commit = (input:unknown) => call<DecisionReceipt>("/actions/commit",input);
const receipt = (requestKey:string) => call<DecisionReceipt>("/actions/:requestKey",undefined,{requestKey});
const verify = (actionId:string|null) => call("/moderation/verify",{actionId});
const review = (hold:Hold, requestKey:string) =>
  call<Hold & {reviewDueAt:string}>("/holds/:id/review",{requestKey,version:hold.version,reasonCode:"moderation"},{id:hold.id});
async function confirmed(input:ReturnType<typeof hide | typeof restore>) {
  const {previewId,confirmation} = await preview(input);
  expect(confirmation).toBe("river-club");
  return {...input,previewId,confirmation};
}
async function visible() {
  const {guest,fixture:{linked}} = env();
  const { rows:[facts] } = await guest.query(`SELECT
    EXISTS (SELECT FROM public.guest_creator_accounts WHERE id=$1) AS profile,
    EXISTS (SELECT FROM public.guest_collections WHERE id=$2) AS list,
    EXISTS (SELECT FROM public.guest_collections WHERE id=$3) AS guide,
    EXISTS (SELECT FROM public.guest_recommendations WHERE id=$4) AS recommendation`,[linked,list,guide,recommendation]);
  return facts;
}
const all = {profile:true,list:true,guide:true,recommendation:true};

describe.sequential("S6 synthetic moderation decisions and guest enforcement",()=>{
  beforeEach(async()=>{
    configureRecordReads({publicOrigin:"https://example.invalid",privateInspection:false});
    const {db,fixture:{linked}} = env();
    await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[linked]);
    await db.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
      VALUES ($1,'books',true,0),($1,'guides',true,1)`,[linked]);
    await db.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($2,$1,'books','River reading','river-reading',0,'public','published'),
             ($3,$1,'guides','River trail','river-trail',0,'public','published')`,[linked,list,guide]);
    await db.query("INSERT INTO guide_collection_details(collection_id,account_id) VALUES($1,$2)",[guide,linked]);
    const entity=randomUUID();
    await db.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','River journeys','manual')",[entity]);
    await db.query(`INSERT INTO recommendations(id,account_id,entity_id,category,publication_state)
      VALUES ($1,$2,$3,'books','published')`,[recommendation,linked,entity]);
    await db.query(`INSERT INTO collection_items(collection_id,account_id,recommendation_id,category,display_order)
      VALUES ($1,$2,$3,'books',0)`,[list,linked,recommendation]);
  });

  it.each([
    ["profile",{profile:false,list:false,guide:false,recommendation:false}],
    ["list",{...all,list:false,recommendation:false}],
    ["guide",{...all,guide:false}],
    ["recommendation",{...all,recommendation:false}],
  ] as const)("applies one %s hold, verifies guest visibility and releases only that hold",async(type,hidden)=>{
    expect(await visible()).toEqual(all);
    const input = hide(type);
    const request = await confirmed(input);
    expect(await visible()).toEqual(all);
    const applied = await commit(request);
    expect(applied).toMatchObject({state:"applied",target:input.target,requestKey:input.requestKey});
    expect(await commit(request)).toEqual(applied);
    expect(await receipt(request.requestKey)).toEqual(applied);
    expect(await visible()).toEqual(hidden);
    const verification = {actionId:applied.receiptId,verified:true,guestVisible:false};
    expect(await verify(applied.receiptId)).toEqual(verification);
    expect(await verify(applied.receiptId)).toEqual(verification);
    const queue = await readHolds(env().ctx(),{});
    expect(queue).toMatchObject({total:1,items:[{type,targetId:input.target.id,version:"1",due:false}]});
    const release = await confirmed(restore(type,queue.items[0]));
    const restored = await commit(release);
    expect(await commit(release)).toEqual(restored);
    expect(await verify(restored.receiptId)).toEqual({actionId:restored.receiptId,verified:true,guestVisible:true});
    expect(await visible()).toEqual(all);
    expect((await readHolds(env().ctx(),{})).total).toBe(0);
    const {rows} = await env().db.query(`SELECT imposed_by_action_id,released_by_action_id,owner_notice_code,ticket_id
      FROM ops.visibility_holds WHERE target_id=$1`,[input.target.id]);
    expect(rows).toEqual([{imposed_by_action_id:applied.receiptId,released_by_action_id:restored.receiptId,
      owner_notice_code:"under_review",ticket_id:null}]);
  });

  it("renews an overdue hold exactly once and makes old reviews and approvals stale",async()=>{
    await holdFixtures(env).hide("list",list);
    const {ctx,db}=env();
    const [hold]=(await readHolds(ctx(),{status:"due"})).items;
    const frozenRelease=await confirmed(restore("list",hold));
    const requestKey=randomUUID();
    const renewed=await review(hold,requestKey);
    expect(renewed).toMatchObject({id:hold.id,version:"2"});
    expect(await review(hold,requestKey)).toEqual(renewed);
    expect((await readHolds(ctx(),{status:"due"})).total).toBe(0);
    expect((await readHolds(ctx(),{})).items[0]).toMatchObject(renewed);
    const {rows}=await db.query(`SELECT hold_id,hold_version::text,review_due_at BETWEEN
      now()+interval '6 days 23 hours' AND now()+interval '7 days 1 hour' AS week
      FROM ops.audit_events WHERE event_type='hold_reviewed' AND request_key=$1`,[requestKey]);
    expect(rows).toEqual([{hold_id:hold.id,hold_version:"1",week:true}]);
    await expect(review(hold,randomUUID())).rejects.toMatchObject({status:409});
    await expect(commit(frozenRelease)).rejects.toMatchObject({status:409});
    expect((await visible()).list).toBe(false);
    expect((await commit(await confirmed(restore("list",renewed)))).state).toBe("applied");
    expect(await visible()).toEqual(all);
  });

  it("serializes two distinct review keys on one hold version",async()=>{
    await holdFixtures(env).hide("profile",env().fixture.linked);
    const [hold]=(await readHolds(env().ctx(),{})).items;
    const results=await Promise.allSettled([review(hold,randomUUID()),review(hold,randomUUID())]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(r=>r.status==="rejected")).toMatchObject([{reason:{status:409}}]);
    const current=await readHolds(env().ctx(),{});
    expect(current.items).toMatchObject([{id:hold.id,version:"2",due:false}]);
    expect((await visible()).profile).toBe(false);
  });

  it("releases only the selected hold and verifies that the other restriction still hides the list",async()=>{
    const {hide:addHold}=holdFixtures(env);
    await addHold("list",list);
    await addHold("list",list);
    const [one,two]=(await readHolds(env().ctx(),{})).items;
    const released=await commit(await confirmed(restore("list",one)));
    expect(await verify(released.receiptId)).toEqual({actionId:released.receiptId,verified:true,guestVisible:false});
    expect((await readHolds(env().ctx(),{})).items.map(h=>h.id)).toEqual([two.id]);
    expect((await visible()).list).toBe(false);
  });

  it("cannot republish a list the owner made private while hidden",async()=>{
    const {ctx,db}=env();
    await commit(await confirmed(hide("list")));
    const [hold]=(await readHolds(ctx(),{})).items;
    await db.query("UPDATE collections SET visibility='private',revision=revision+1 WHERE id=$1",[list]);
    const input=restore("list",hold);
    input.target.version="2";
    const released=await commit(await confirmed(input));
    expect(await verify(released.receiptId)).toEqual({actionId:released.receiptId,verified:true,guestVisible:false});
    expect(await visible()).toEqual({...all,list:false,recommendation:false});
    expect((await db.query("SELECT visibility FROM collections WHERE id=$1",[list])).rows).toEqual([{visibility:"private"}]);
  });

  it("rejects a different account, a guide disguised as a list, and a release against a sibling",async()=>{
    const wrong=hide("list");
    wrong.change.accountId=env().fixture.disconnected;
    const mislabeled=hide("list");
    mislabeled.target.id=guide;
    for (const invalid of [wrong,mislabeled]) {
      await expect(preview(invalid)).rejects.toMatchObject({status:expect.toBeOneOf([404,409])});
    }
    const applied=await commit(await confirmed(hide("list")));
    const [hold]=(await readHolds(env().ctx(),{})).items;
    await expect(preview(restore("guide",hold))).rejects.toMatchObject({status:expect.toBeOneOf([404,409])});
    await expect(call("/actions/:requestKey",undefined,{requestKey:applied.requestKey},false)).rejects.toMatchObject({status:404});
    expect(await visible()).toEqual({...all,list:false,recommendation:false});
  });

  it("rechecks the public target revision before writing a hold",async()=>{
    const request=await confirmed(hide("list"));
    await env().db.query("UPDATE collections SET revision=revision+1 WHERE id=$1",[list]);
    await expect(commit(request)).rejects.toMatchObject({status:409,code:"stale_record"});
    expect((await readHolds(env().ctx(),{})).total).toBe(0);
    expect(await visible()).toEqual(all);
  });

  it("rolls back the hold, release and review when their audit event cannot be written",async()=>{
    const {db,ctx}=env();
    await db.query(`CREATE FUNCTION public.suppress_moderation_audit() RETURNS trigger LANGUAGE plpgsql AS $audit$
      BEGIN RETURN NULL; END; $audit$`);
    async function withoutAudit(run:()=>Promise<unknown>) {
      await db.query(`CREATE TRIGGER suppress_moderation_audit BEFORE INSERT ON ops.audit_events
        FOR EACH ROW EXECUTE FUNCTION public.suppress_moderation_audit()`);
      try { await expect(run()).rejects.toMatchObject({status:503}); }
      finally { await db.query("DROP TRIGGER suppress_moderation_audit ON ops.audit_events"); }
    }
    try {
      const request=await confirmed(hide("list"));
      await withoutAudit(()=>commit(request));
      expect((await receipt(request.requestKey)).state).toBe("previewed");
      expect((await readHolds(ctx(),{})).total).toBe(0);
      expect(await visible()).toEqual(all);
      await commit(request);
      const [hold]=(await readHolds(ctx(),{})).items;
      await withoutAudit(()=>review(hold,randomUUID()));
      const release=await confirmed(restore("list",hold));
      await withoutAudit(()=>commit(release));
      expect((await readHolds(ctx(),{})).items).toEqual([hold]);
      expect((await visible()).list).toBe(false);
      await commit(release);
      expect(await visible()).toEqual(all);
    } finally { await db.query("DROP FUNCTION public.suppress_moderation_audit()"); }
  });

  it("shows only a current authenticated owner the active moderation notice and removes it on release",async()=>{
    const {db,fixture:{linked,creator,emptySignup}}=env();
    const signIn=async(userId:string)=>{
      const token=randomUUID();
      await db.query(`INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at)
        VALUES ($1,$1,'google',$1,now())`,[userId]);
      await db.query(`INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at)
        VALUES ($1,$2,$1,now()+interval '1 hour',now())`,[userId,token]);
      return {userId,token};
    };
    const owner=await signIn(creator), unrelated=await signIn(emptySignup.userId);
    const notices=async(caller:typeof owner|null,former=false)=>{
      const client=await db.connect();
      try {
        await client.query("BEGIN");
        // This transaction models a former owner without permanently
        // changing the synthetic creator's sign-in or account binding.
        if(former) {
          await client.query("DELETE FROM public.initial_account_bindings WHERE account_id=$1",[linked]);
          await client.query("DELETE FROM public.account_memberships WHERE account_id=$1",[linked]);
        }
        await client.query("SET LOCAL ROLE ops_support");
        const {rows:[row]}=await client.query(`SELECT ops.requester_support(
          'test',$1,encode(sha256(convert_to($2::text,'UTF8')),'hex'),'notices',$3,'{}'::jsonb) AS notices`,
          [caller?.userId??null,caller?.token??null,randomUUID()]);
        return row.notices;
      } finally {
        try { await client.query("ROLLBACK"); } finally { client.release(); }
      }
    };

    const empty={items:[],more:false};
    await holdFixtures(env).hide("guide",guide);
    expect(await notices(owner)).toEqual(empty);
    const applied=await commit(await confirmed(hide("list")));
    const {rows:[hold]}=await db.query(`SELECT id,version::text,imposed_at FROM ops.visibility_holds
      WHERE imposed_by_action_id=$1`,[applied.receiptId]);
    const result=await notices(owner);
    expect(result).toEqual({items:[{id:hold.id,type:"list",notice:"under_review",imposedAt:expect.any(String)}],more:false});
    expect(new Date(result.items[0].imposedAt)).toEqual(hold.imposed_at);
    expect(await notices(null)).toEqual({error:"missing"});
    expect(await notices({...owner,token:unrelated.token})).toEqual({error:"signed_out"});
    expect(await notices(unrelated)).toEqual(empty);
    expect(await notices(owner,true)).toEqual(empty);
    await commit(await confirmed(restore("list",hold)));
    expect(await notices(owner)).toEqual(empty);
  });

  it("keeps a linked complaint open until the latest guest verification of its hide succeeds",async()=>{
    const fixture=env();
    const {db,command,ctx,fixture:{founder,linked}}=fixture;
    const scenario=await supportScenario(fixture);
    try {
      const desk=createInbox(command,scenario.keys);
      const id=scenario.primary.id;
      await desk.update(ctx(),id,{operation:"in_review",version:"1",key:randomUUID()});
      const ticket=await desk.detail(ctx(),id);
      expect(ticket.accountId).toBe(linked);
      const request={...hide("list"),ticket:{id,version:Number(ticket.version)}};
      const applied=await commit(await confirmed(request));
      expect(applied.state).toBe("applied");
      const {rows}=await db.query("SELECT ticket_id FROM ops.actions WHERE id=$1",[applied.receiptId]);
      expect(rows).toEqual([{ticket_id:id}]);
      const summary="We checked the guest listing.";
      const resolve=async()=>{
        const {version}=await desk.detail(ctx(),id);
        return desk.update(ctx(),id,{version,key:randomUUID(),operation:"resolved",resolution:"completed",body:summary});
      };
      const blocked=async()=>{
        await expect(resolve()).rejects.toMatchObject({status:409});
        expect((await desk.detail(ctx(),id)).status).toBe("in_review");
        expect((await scenario.reader()).messages.map(m=>m.body)).toEqual([scenario.primary.body]);
      };
      await blocked();
      const success={actionId:applied.receiptId,verified:true,guestVisible:false};
      expect(await verify(applied.receiptId)).toEqual(success);
      // A later failed check must supersede the earlier successful result.
      await db.query(`INSERT INTO ops.audit_events
        (environment,actor,actor_grant_id,action_id,request_id,event_type,target_type,target_ref,
         account_scope_ref,outcome_code,occurred_at)
        VALUES ('test','founder',$1,$2,gen_random_uuid(),'visibility_verified','list',$3,
          sha256(convert_to('account:'||$4::text,'UTF8')),'failed',clock_timestamp())`,
        [founder.grantId,applied.receiptId,list,linked]);
      await blocked();
      expect(await verify(applied.receiptId)).toEqual(success);
      expect(await resolve()).toEqual({ok:true});
      const closed=await scenario.reader();
      expect(closed.status).toBe("resolved");
      expect(closed.messages.map(m=>m.body)).toEqual([scenario.primary.body,summary]);
    } finally { await scenario.close(); }
  });
});
