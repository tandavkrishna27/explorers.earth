import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAdminContext } from "../../admin/context";
import { seedPilotEndpoints } from "../../admin/seedPilot";
import { workspaceDatabase } from "./workspaceDatabase";

describe("Founder-only seed publication pilot", () => {
  const state = workspaceDatabase();

  it("publishes the exact founder-reviewed profile once and permits withdrawal after pausing", async () => {
    const { db, command, guest, reader, fixture } = state();
    const founder = randomUUID();
    const session = randomUUID();
    const token = randomBytes(32);
    await db.query(`
      INSERT INTO ops.admin_grants(id,environment,google_issuer,google_subject_digest,verified_email_digest,
        verified_email_ciphertext,pin_key_version,verified_at,provisioned_at,provision_ref)
      VALUES($1,'production','https://accounts.google.com',$2,$3,$4,1,now(),now(),$5)`,
      [founder, randomBytes(32), randomBytes(32), randomBytes(32), randomUUID()]);
    await db.query(`
      INSERT INTO ops.admin_sessions(id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
      VALUES($1,$2,1,$3,now(),now(),now(),now()+interval '15 minutes',now()+interval '1 hour')`, [session, founder, token]);

    type Mode = "preview" | "commit" | "receipt";
    const sql = "SELECT ops.admin_seed_pilot($1,1,$2,1,$3,$4,$5,$6,$7::jsonb) AS result";
    const params = (mode: Mode, body: unknown, caller = {founder,session,token,environment:"production"}) =>
      [caller.founder, caller.session, caller.token, caller.environment, randomUUID(), mode, JSON.stringify(body)];
    const run = async (mode: Mode, body: unknown) =>
      (await command.query(sql, params(mode, body))).rows[0].result;
    const now = new Date();
    const context = createAdminContext(reader, {
      grantId: founder, grantVersion: "1", sessionId: session, sessionGeneration: "1", tokenDigest: token,
      environment: "production", now, verifiedAt: now, signal: new AbortController().signal, requestId: randomUUID(),
    });
    const invoke = (mode: Mode, body: unknown) => seedPilotEndpoints(command)
      .find(endpoint => endpoint.path === "/seed-pilot/" + mode)!.handler(context, body, {});
    let requestKey = randomUUID();
    const publish = {requestKey, operation:"publish"};
    await expect(guest.query(sql,params("preview",publish))).rejects.toMatchObject({code:"42501"});
    await expect(reader.query(sql,params("preview",publish))).rejects.toMatchObject({code:"42501"});
    await expect(command.query("SELECT FROM ops.seed_pilot_source")).rejects.toMatchObject({code:"42501"});
    await expect(command.query(sql,params("preview",publish,{
      founder:fixture.founder.grantId,session:fixture.founder.sessionId,
      token:fixture.founder.tokenDigest,environment:"test",
    }))).rejects.toMatchObject({code:"42501"});
    await expect(command.query(sql,params("preview",publish,{founder,session,token:randomBytes(32),environment:"production"})))
      .rejects.toMatchObject({code:"28000"});
    expect(await run("preview",publish)).toEqual({error:"unavailable"});

    await db.query(`
      UPDATE ops.seed_pilot_source SET paused=false,username='pilot-walks',display_name='Pilot Walks',
        account_type='creator',bio='Reviewed profile',instagram_handle='pilot.walks',attribution='Account website'`);
    const draft = await run("preview",publish);
    expect(draft).toMatchObject({operation:"publish",username:"pilot-walks",source:"https://www.instagram.com/pilot.walks/"});
    expect((await guest.query("SELECT FROM public.guest_creator_accounts WHERE handle='pilot-walks'")).rowCount).toBe(0);
    let confirm = {requestKey,previewId:draft.previewId,confirmation:"pilot-walks",rightsConfirmed:true};
    expect(await run("commit",{...confirm,rightsConfirmed:false})).toEqual({error:"invalid_input"});
    expect(await run("commit",{...confirm,confirmation:"other"})).toEqual({error:"invalid_input"});

    await db.query("UPDATE ops.seed_pilot_source SET bio='Edited after preview'");
    expect(await run("commit",confirm)).toEqual({error:"conflict"});
    await db.query("UPDATE ops.seed_pilot_source SET bio='Reviewed profile'");
    expect(await run("commit",confirm)).toEqual({error:"conflict"});
    requestKey = randomUUID();
    const reviewed = await invoke("preview",{requestKey,operation:"publish"}) as { previewId:string };
    confirm = {...confirm,requestKey,previewId:reviewed.previewId};
    const [first,retry] = await Promise.all([
      invoke("commit",confirm) as Promise<{accountId:string;draftId:string;publicationId:string}>,
      run("commit",confirm),
    ]);
    expect(first).toMatchObject({operation:"publish",username:"pilot-walks",accountId:expect.any(String),publicationId:expect.any(String)});
    expect(retry).toEqual(first);
    expect(await invoke("receipt",{requestKey})).toEqual(first);
    expect((await guest.query(`SELECT account_id,instagram_handle
      FROM public.guest_seed_claim_targets WHERE handle_key='pilot-walks'`)).rows)
      .toEqual([{account_id:first.accountId,instagram_handle:"pilot.walks"}]);
    expect((await db.query(`
      SELECT
        (SELECT count(*)::int FROM public.account_memberships WHERE account_id=$1) AS memberships,
        (SELECT count(*)::int FROM ops.seed_review_events WHERE draft_id=$2 AND founder_grant_id=$3) AS reviews,
        (SELECT count(*)::int FROM ops.actions WHERE subject_uuid=$1) AS fake_actions`,
      [first.accountId,first.draftId,founder])).rows).toEqual([{memberships:0,reviews:2,fake_actions:0}]);

    await expect(db.query("UPDATE ops.seed_pilot_source SET draft_id=NULL")).rejects.toMatchObject({code:"23514"});
    await db.query("UPDATE ops.seed_pilot_source SET paused=true");
    const withdrawKey = randomUUID();
    const withdrawal = await run("preview",{requestKey:withdrawKey,operation:"withdraw"});
    expect(withdrawal).toMatchObject({operation:"withdraw",publicationId:first.publicationId});
    const withdrawn = await run("commit",{requestKey:withdrawKey,previewId:withdrawal.previewId,confirmation:"pilot-walks"});
    expect(withdrawn).toMatchObject({operation:"withdraw",accountId:first.accountId,publicationId:first.publicationId});
    expect((await guest.query("SELECT FROM public.guest_creator_accounts WHERE handle='pilot-walks'")).rowCount).toBe(0);
    expect((await guest.query("SELECT FROM public.guest_seed_claim_targets WHERE handle_key='pilot-walks'")).rowCount).toBe(0);
    await db.query("UPDATE ops.seed_pilot_source SET paused=false");
    expect(await run("preview",{requestKey:randomUUID(),operation:"publish"})).toEqual({error:"conflict"});
  }, 30_000);
});
