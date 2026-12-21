import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { DecisionInput, DecisionPreview, DecisionReceipt, DecisionRequest } from "../../../shared/admin/contracts";
import type { AuthKeys } from "../../admin/auth/keys";
import { adminAuthority, createAdminContext } from "../../admin/context";
import { createDecisions } from "../../admin/decisions";
import { configureRecordReads, readRecord } from "../../admin/lookup";
import { workspaceDatabase } from "./workspaceDatabase";

const env = workspaceDatabase();
const keys: AuthKeys = {
  environment:"test", encryptionVersion:1, pinVersion:1,
  encryption:{1:randomBytes(32).toString("hex")}, pins:{1:randomBytes(32).toString("hex")},
};

// Re-create the handler for each request. Reconciliation must survive a new
// process with the same keys, without access to any in-memory preview state.
function endpoint(path: string) {
  const route = createDecisions(env().command,keys).endpoints.find(e => e.path === path);
  if (!route) throw new Error("Missing decision route " + path);
  return route.handler;
}
function preview(input: DecisionInput) {
  return endpoint("/actions/preview")(env().ctx(),input,{}) as Promise<DecisionPreview>;
}
function commit(input: DecisionRequest, context=env().ctx()) {
  return endpoint("/actions/commit")(context,input,{}) as Promise<DecisionReceipt>;
}
function receipt(requestKey: string, context=env().ctx()) {
  return endpoint("/actions/:requestKey")(context,undefined,{requestKey}) as Promise<DecisionReceipt>;
}
function record() {
  return readRecord(env().ctx(),"account",env().fixture.linked);
}
async function inputFor(change: DecisionInput["change"]): Promise<DecisionInput> {
  const {id,version} = await record();
  return {
    action:change.type, change, requestKey:randomUUID(), target:{type:"account",id,version},
    reasonCode:change.type === "verify" || change.type === "revoke_verification" ? "verification" : "correction",
    explanation:"Synthetic private support note",
  } as DecisionInput;
}
async function confirmed(input: DecisionInput): Promise<DecisionRequest> {
  const {previewId,confirmation} = await preview(input);
  return {...input,previewId,confirmation};
}
async function apply(change: DecisionInput["change"]) {
  const input = await inputFor(change);
  const result = await commit(await confirmed(input));
  expect(result).toMatchObject({requestKey:input.requestKey,state:"applied"});
  return result;
}

const profile = {type:"edit_profile",displayName:"River Book Club",bio:"Weekly riverside walks"} as const;

describe.sequential("R5b / H3 founder decisions on synthetic accounts", () => {
  beforeEach(async () => {
    configureRecordReads({publicOrigin:"https://example.invalid",privateInspection:false});
    await env().db.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[env().fixture.linked]);
  });

  it("recovers a lost preview and commit reply by key without repeating edits or exposing private explanations", async () => {
    const {db,fixture:{linked,creator}} = env();
    const input = await inputFor(profile);
    const first = await preview(input);
    expect(first.requestKey).toBe(input.requestKey);
    expect(first.confirmation).toBe("river-club");
    expect(await preview(input)).toEqual(first);
    expect(await receipt(input.requestKey)).toMatchObject({state:"previewed",requestKey:input.requestKey});
    expect((await record()).name).toBe("River Club");
    const stored = (await db.query(`SELECT preview_ciphertext
      FROM ops.actions WHERE request_key=$1`,[input.requestKey])).rows[0];
    expect(stored.preview_ciphertext.toString("utf8")).not.toContain(profile.bio);
    expect(stored.preview_ciphertext.toString("utf8")).not.toContain("Synthetic private support note");

    const request = {...input,previewId:first.previewId,confirmation:first.confirmation};
    await commit(request); // The first HTTP response is lost.
    const note=await db.query("SELECT explanation_ciphertext,explanation_erase_after=created_at+interval '30 days' AS bounded FROM ops.actions WHERE request_key=$1",[input.requestKey]);
    expect(note.rows[0]).toMatchObject({bounded:true,explanation_ciphertext:expect.any(Buffer)});
    const recovered = await receipt(input.requestKey);
    expect(recovered).toMatchObject({requestKey:input.requestKey,state:"applied",receiptId:expect.any(String)});
    expect(await commit(request)).toEqual(recovered);
    expect(await record()).toMatchObject({id:linked,manager:{id:creator},name:profile.displayName,bio:profile.bio,
      version:String(Number(input.target.version)+1),type:"Business",guestVisible:true,onboarding:"complete"});
    const proof = await db.query(`SELECT a.receipt_state,a.preview_ciphertext,e.event_type,e.target_ref,
      e.reason_code,e.outcome_code FROM ops.actions a JOIN ops.audit_events e ON e.action_id=a.id
      WHERE a.request_key=$1 AND e.event_type='decision_applied'`,[input.requestKey]);
    expect(proof.rows).toEqual([{receipt_state:"applied",preview_ciphertext:null,event_type:"decision_applied",
      target_ref:linked,reason_code:input.reasonCode,outcome_code:recovered.outcome}]);
    expect(JSON.stringify([first,recovered,proof.rows])).not.toContain("Synthetic private support note");
  });

  it("refuses a wrong username and an unrelated preview even for the same founder",async()=>{
    const request=await confirmed(await inputFor(profile));
    await expect(commit({...request,confirmation:"someone-else"})).rejects.toMatchObject({status:422});
    await expect(commit({...request,previewId:randomUUID()})).rejects.toMatchObject({status:409});
    expect((await receipt(request.requestKey)).state).toBe("previewed");
    expect((await record()).name).toBe("River Club");
  });

  it("Q2 shuts down with a pending review and preserves only the already applied change",async()=>{
    const {db,command,fixture:{linked}}=env();
    const applied=await apply(profile);
    const request=await confirmed(await inputFor({type:"change_type",accountType:"Creator"}));
    await command.query("SELECT ops.shutdown_workspace('test')");
    await expect(commit(request)).rejects.toMatchObject({status:401});
    await expect(receipt(applied.requestKey)).rejects.toMatchObject({status:401});
    expect((await db.query("SELECT display_name,account_type FROM creator_accounts WHERE id=$1",[linked])).rows)
      .toEqual([{display_name:profile.displayName,account_type:"Business"}]);
    expect((await db.query("SELECT receipt_state,preview_ciphertext FROM ops.actions WHERE request_key IN ($1,$2) ORDER BY receipt_state",
      [applied.requestKey,request.requestKey])).rows).toEqual([
      {receipt_state:"applied",preview_ciphertext:null},{receipt_state:"cancelled",preview_ciphertext:null}]);
    expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='decision_applied'")).rowCount).toBe(1);
  });

  it("invalidates verification when the owner changes their own account type",async()=>{
    const {guest,fixture:{linked}}=env();
    await apply({type:"verify"});
    await apply(profile);
    expect((await record()).verified).toBe(true);
    await guest.query("UPDATE public.creator_accounts SET account_type='Personal',revision=revision+1 WHERE id=$1",[linked]);
    expect(await record()).toMatchObject({type:"Personal",verified:false});
    await guest.query("UPDATE public.creator_accounts SET account_type='Business',revision=revision+1 WHERE id=$1",[linked]);
    expect((await record()).verified).toBe(false);
    await apply({type:"verify"});
    expect((await record()).verified).toBe(true);
  });

  it("allows routine edits after five minutes but requires fresh verification for type changes",async()=>{
    const {db,reader,fixture:{founder}}=env();
    const sessionId=randomUUID(), tokenDigest=randomBytes(32), at=new Date(Date.now()-360000);
    await db.query("UPDATE ops.admin_grants SET provisioned_at=$1,verified_at=$1 WHERE id=$2",[at,founder.grantId]);
    await db.query("INSERT INTO ops.admin_sessions(id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at) VALUES ($1,$2,1,$3,$4,$4,$4,$4::timestamptz+interval '15 minutes',$4::timestamptz+interval '8 hours')",
      [sessionId,founder.grantId,tokenDigest,at]);
    const older=()=>createAdminContext(reader,{...founder,sessionId,tokenDigest,verifiedAt:at,
      now:new Date(),requestId:randomUUID(),signal:new AbortController().signal});
    const api=createDecisions(env().command,keys);
    await expect(api.preview(older(),await inputFor({type:"change_type",accountType:"Creator"}))).rejects.toMatchObject({status:403});
    const input=await inputFor(profile);
    const {previewId,confirmation}=await api.preview(older(),input);
    expect((await api.commit(older(),{...input,previewId,confirmation})).state).toBe("applied");
  });

  it("serializes a double submission and returns one authoritative result", async () => {
    const {db} = env();
    const request = await confirmed(await inputFor(profile));
    const [left,right] = await Promise.all([commit(request),commit(request)]);
    expect(left.state).toBe("applied");
    expect(right).toEqual(left);
    expect((await record()).version).toBe(String(Number(request.target.version)+1));
    expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='decision_applied'")).rowCount).toBe(1);
  });

  it("denies commit after the founder session is revoked, even with a valid preview", async () => {
    const {db,fixture:{founder,linked}} = env();
    const request = await confirmed(await inputFor(profile));
    await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[founder.sessionId]);
    await expect(commit(request)).rejects.toMatchObject({status:401});
    const row = (await db.query("SELECT display_name,revision::text FROM creator_accounts WHERE id=$1",[linked])).rows[0];
    expect(row).toEqual({display_name:"River Club",revision:request.target.version});
  });

  it("rejects changed payloads both before and after commit, even on the same account", async () => {
    const input = await inputFor(profile);
    const request = await confirmed(input);
    const altered = {...profile,bio:"A different change"};
    await expect(preview({...input,action:"edit_profile",change:altered})).rejects.toMatchObject({status:409});
    await expect(commit({...request,action:"edit_profile",change:altered})).rejects.toMatchObject({status:409});
    expect((await record()).name).toBe("River Club");
    const applied = await commit(request);
    await expect(commit({...request,reasonCode:"support"})).rejects.toMatchObject({status:409});
    expect(await receipt(input.requestKey)).toEqual(applied);
    expect((await record()).bio).toBe(profile.bio);
  });

  it("rechecks the account version under lock and never overwrites an intervening owner edit", async () => {
    const {db,fixture:{linked}} = env();
    const request = await confirmed(await inputFor(profile));
    await db.query("UPDATE creator_accounts SET display_name='Owner edit',revision=revision+1 WHERE id=$1",[linked]);
    await expect(commit(request)).rejects.toMatchObject({status:409});
    expect(await record()).toMatchObject({name:"Owner edit",bio:null});
    expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='decision_applied'")).rowCount).toBe(0);
  });

  it("binds previews and receipts to one live session and conceals keys from another valid session", async () => {
    const {db,reader,fixture:{founder}} = env();
    const request = await confirmed(await inputFor(profile));
    const sessionId = randomUUID(), tokenDigest = randomBytes(32), at = founder.verifiedAt;
    await db.query(`INSERT INTO ops.admin_sessions
      (id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
      VALUES ($1,$2,1,$3,$4,$4,$4,$4::timestamptz+interval '15 minutes',$4::timestamptz+interval '8 hours')`,
      [sessionId,founder.grantId,tokenDigest,at]);
    const other = () => createAdminContext(reader,{...founder,sessionId,tokenDigest,verifiedAt:at,
      now:new Date(),requestId:randomUUID(),signal:new AbortController().signal});
    // The second session can read the account normally, but has no rights to this approval.
    expect((await readRecord(other(),"account",request.target.id)).name).toBe("River Club");
    await expect(receipt(request.requestKey,other())).rejects.toMatchObject({status:404});
    await expect(commit(request,other())).rejects.toMatchObject({status:404});
    expect((await record()).name).toBe("River Club");
    expect((await commit(request)).state).toBe("applied");
    await expect(receipt(request.requestKey,other())).rejects.toMatchObject({status:404});
  });

  it("denies direct function access to the public and reader roles, and rejects invalid command authority", async () => {
    const {guest,reader,command,ctx} = env();
    const sql = "SELECT ops.admin_decision($1,$2,$3,$4,$5,$6,$7,'receipt',$8::jsonb)";
    const p = adminAuthority(ctx()).parameters.slice();
    const query = JSON.stringify({requestKey:randomUUID()});
    for (const role of [guest,reader]) {
      await expect(role.query(sql,[...p,query])).rejects.toMatchObject({code:"42501"});
    }
    p[4] = randomBytes(32);
    await expect(command.query(sql,[...p,query])).rejects.toMatchObject({code:"28000"});
  });

  it("rolls back the new username, hold and receipt if the audit insert is suppressed", async () => {
    const {db} = env();
    const request = await confirmed(await inputFor({type:"change_handle",handle:"river-library"}));
    const before = await record();
    await db.query(`CREATE FUNCTION public.skip_decision_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RETURN NULL; END; $$;
      CREATE TRIGGER skip_decision_audit BEFORE INSERT ON ops.audit_events
      FOR EACH ROW WHEN (NEW.event_type='decision_applied') EXECUTE FUNCTION public.skip_decision_audit()`);
    try {
      await expect(commit(request)).rejects.toMatchObject({status:503});
      expect(await record()).toMatchObject({handle:before.handle,version:before.version});
      expect((await db.query("SELECT FROM account_handle_holds")).rowCount).toBe(0);
      expect((await receipt(request.requestKey)).state).toBe("previewed");
    } finally {
      await db.query("DROP TRIGGER skip_decision_audit ON ops.audit_events; DROP FUNCTION public.skip_decision_audit()");
    }
    expect((await commit(request)).state).toBe("applied");
  });

  it("records explicit revocation and lets the founder verify the same account again", async () => {
    const {db,fixture:{linked}} = env();
    await apply({type:"verify"});
    expect((await record()).verified).toBe(true);
    await apply({type:"revoke_verification"});
    expect((await record()).verified).toBe(false);
    const history = await db.query(`SELECT revoked_by_action_id, invalidation_event_ref
      FROM ops.account_verifications WHERE account_id=$1 AND revoked_at IS NOT NULL`,[linked]);
    expect(history.rows).toEqual([{revoked_by_action_id:expect.any(String),invalidation_event_ref:null}]);
    await apply({type:"verify"});
    expect((await record()).verified).toBe(true);
  });

  it("invalidates Business verification when the account becomes Personal", async () => {
    const {db,fixture:{linked}} = env();
    await apply({type:"verify"});
    await apply({type:"change_type",accountType:"Personal"});
    expect(await record()).toMatchObject({type:"Personal",verified:false});
    await expect(preview(await inputFor({type:"verify"}))).rejects.toMatchObject({status:409});
    const history = await db.query(`SELECT revoked_by_action_id, invalidation_event_ref
      FROM ops.account_verifications WHERE account_id=$1 AND revoked_at IS NOT NULL`,[linked]);
    expect(history.rows).toEqual([{revoked_by_action_id:null,invalidation_event_ref:expect.any(String)}]);
  });

  it("invalidates Creator verification when the account becomes Business", async () => {
    const {db,guest,fixture:{linked}} = env();
    await guest.query("UPDATE creator_accounts SET account_type='Creator',revision=revision+1 WHERE id=$1",[linked]);
    await apply({type:"verify"});
    expect((await record()).verified).toBe(true);
    await apply({type:"change_type",accountType:"Business"});
    expect(await record()).toMatchObject({type:"Business",verified:false});
    const history = await db.query(`SELECT revoked_by_action_id, invalidation_event_ref
      FROM ops.account_verifications WHERE account_id=$1 AND revoked_at IS NOT NULL`,[linked]);
    expect(history.rows).toEqual([{revoked_by_action_id:null,invalidation_event_ref:expect.any(String)}]);
  });

  it("preserves the login, holds the old username for 30 days and refuses a second change during cooldown", async () => {
    const {db,fixture:{linked,creator}} = env();
    await apply({type:"verify"});
    await apply({type:"change_handle",handle:"river-library"});
    expect(await record()).toMatchObject({handle:"river-library",manager:{id:creator},verified:false});
    const old = await db.query(`SELECT account_id,handle_key,
      held_until=created_at+interval '30 days' AS correct_window, held_until>now() AS live
      FROM account_handle_holds WHERE account_id=$1`,[linked]);
    expect(old.rows).toEqual([{account_id:linked,handle_key:"river-club",correct_window:true,live:true}]);
    await expect(preview(await inputFor({type:"change_handle",handle:"new-library"}))).rejects.toMatchObject({status:409});
    expect((await record()).handle).toBe("river-library");
  });

  it("rechecks competing username holds at commit even when the account version has not changed", async () => {
    const {db,fixture:{disconnected}} = env();
    const request = await confirmed(await inputFor({type:"change_handle",handle:"river-library"}));
    await db.query(`INSERT INTO account_handle_holds(handle_key,account_id,held_until)
      VALUES ('river-library',$1,now()+interval '30 days')`,[disconnected]);
    await expect(commit(request)).rejects.toMatchObject({status:409});
    expect((await record()).handle).toBe("river-club");
    expect((await db.query("SELECT account_id FROM account_handle_holds")).rows).toEqual([{account_id:disconnected}]);
  });
});

describe.sequential("production profile corrections in a disposable database", () => {
  const production = {...keys,environment:"production"} as const;
  beforeEach(async () => {
    configureRecordReads({publicOrigin:"https://example.invalid",privateInspection:false});
    const {db,fixture:{founder,linked}} = env();
    await db.query("UPDATE ops.admin_grants SET environment='production' WHERE id=$1",[founder.grantId]);
    await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[linked]);
  });

  function context() {
    const {reader,fixture:{founder}} = env();
    return createAdminContext(reader,{...founder,environment:"production",now:new Date(),requestId:randomUUID(),
      signal:new AbortController().signal});
  }

  async function correction() {
    const {id,version} = await readRecord(context(),"account",env().fixture.linked);
    return {action:"edit_profile",change:profile,requestKey:randomUUID(),target:{type:"account",id,version},
      reasonCode:"correction"} as const;
  }

  it("updates the guest profile once and records an applied audit event", async () => {
    const {db,guest,command,fixture:{linked}} = env();
    const api = createDecisions(command,production,false,true);
    const input = await correction();
    const preview = await api.preview(context(),input);
    const query = "SELECT display_name,bio_plain,handle,account_type FROM guest_creator_accounts WHERE id=$1";
    const original = (await guest.query(query,[linked])).rows[0];
    expect(original).toMatchObject({display_name:"River Club",handle:"river-club",account_type:"Business"});
    const request = {...input,previewId:preview.previewId,confirmation:preview.confirmation};
    await expect(api.commit(context(),{...request,confirmation:"someone-else"})).rejects.toMatchObject({status:422});
    const applied = await api.commit(context(),request);
    expect(applied).toMatchObject({state:"applied",outcome:"edit_profile"});
    expect(await api.commit(context(),request)).toEqual(applied);
    expect(await api.receipt(context(),input.requestKey)).toEqual(applied);
    expect((await guest.query(query,[linked])).rows).toEqual([
      {...original,display_name:profile.displayName,bio_plain:profile.bio},
    ]);
    expect((await db.query(`SELECT environment,event_type,target_ref FROM ops.audit_events
      WHERE action_id=$1 AND event_type='decision_applied'`,[applied.receiptId])).rows).toEqual([
      {environment:"production",event_type:"decision_applied",target_ref:linked},
    ]);
  });

  it("refuses stale revisions and rejects production type changes outside the UI", async () => {
    const {guest,command,fixture:{linked}} = env();
    const api = createDecisions(command,production,false,true);
    const input = await correction();
    const review = await api.preview(context(),input);
    await guest.query("UPDATE creator_accounts SET display_name='Creator corrected',revision=revision+1 WHERE id=$1",[linked]);
    await expect(api.commit(context(),{...input,previewId:review.previewId,confirmation:review.confirmation}))
      .rejects.toMatchObject({status:409,code:"stale_record"});
    expect((await api.receipt(context(),input.requestKey)).state).toBe("previewed");
    const unsafe = {...input,requestKey:randomUUID(),action:"change_type",change:{type:"change_type",accountType:"Creator"}};
    await expect(api.preview(context(),unsafe)).rejects.toMatchObject({status:422});
    const authority = adminAuthority(context()).parameters;
    for (const [mode,payload] of [["preview",input],["profile_preview",unsafe],["profile_preview",{
      ...input,change:{...profile,handle:"replacement"},
    }]]) {
      expect((await command.query("SELECT ops.admin_decision($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS result",
        [...authority,mode,JSON.stringify(payload)])).rows).toEqual([{result:{error:"invalid_input"}}]);
    }
    expect((await guest.query("SELECT display_name,account_type FROM guest_creator_accounts WHERE id=$1",[linked])).rows)
      .toEqual([{display_name:"Creator corrected",account_type:"Business"}]);
  });

  it("rejects a revoked founder before applying a prepared correction", async () => {
    const {db,command,fixture:{founder}} = env();
    const api = createDecisions(command,production,false,true);
    const input = await correction();
    const {previewId,confirmation} = await api.preview(context(),input);
    await db.query("UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[founder.sessionId]);
    await expect(api.commit(context(),{...input,previewId,confirmation})).rejects.toMatchObject({status:401});
    expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='decision_applied'")).rowCount).toBe(0);
  });
});
