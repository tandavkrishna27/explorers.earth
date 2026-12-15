import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { createSupport } from "../../application/support";
import { createInbox } from "../../admin/inbox";
import { workspaceDatabase } from "./workspaceDatabase";

describe.sequential("S2 and S3 across the restricted requester and founder logins", () => {
  const state = workspaceDatabase();

  it("keeps linked reporters separate through transfer, escalation and a stale closure", async () => {
    const { db, command, ctx } = state();
    const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
    const url = new URL(target);
    url.pathname = "/" + (await db.query("SELECT current_database() AS name")).rows[0].name;
    url.username = "ops_support_login";
    url.password = randomBytes(32).toString("base64url");
    const pool = new pg.Pool({ connectionString: url.href, max: 2 });
    const keys = {environment: "test" as const, encryptionVersion: 8, encryption: {8: "aa".repeat(32)}};
    const support = createSupport({pool, keys, origin:"https://test.invalid", bindingKey:"bb".repeat(32), inbox:true, intake:true});
    const desk = createInbox(command, keys);

    await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '" + url.password + "'");
    try {
      await db.query("GRANT ops_support TO ops_support_login");
      async function open(person: string, sensitive = false) {
        const caller = {userId: person, sessionToken: randomUUID()};
        await db.query("INSERT INTO public.auth_user(id,name,email,email_verified) VALUES($1,$1,$2,true)",
          [person,person+"@example.invalid"]);
        await db.query("INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$1,'google',$1,now())", [person]);
        await db.query("INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at) VALUES ($1,$2,$1,now()+interval '1 hour',now())",
          [person,caller.sessionToken]);
        const {intent} = await support.context(caller, "dashboard");
        const {reference} = await support.submitTicket(caller, intent, {
          requestKey:randomUUID(), topic:"technical", subject:person+" subject", body:person+" private opening", sensitive,
        });
        const {id} = (await db.query("SELECT id FROM ops.tickets WHERE reference=$1", [reference])).rows[0];
        return {caller, intent, reference, id, read:()=>support.readThread(caller, intent, reference)};
      }
      const first = await open("reporter-a");
      const second = await open("reporter-b", true);
      const account = randomUUID();
      await db.query("INSERT INTO public.creator_accounts(id) VALUES ($1)", [account]);
      await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)", [account,first.caller.userId]);
      await db.query("UPDATE ops.tickets SET target_type='account',target_id=$1 WHERE id=$2", [account, first.id]);
      await db.query("UPDATE public.account_memberships SET user_id=$1 WHERE account_id=$2", [second.caller.userId, account]);

      await desk.update(ctx(), second.id, {version:"1", operation:"link", primaryId:first.id, key:randomUUID()});
      const grouped = await desk.queue(ctx(), {status:"needs_review"});
      expect(grouped.needsReviewCount).toBe(1);
      expect(grouped.items).toMatchObject([{priority:"urgent", threadCount:2}]);
      await desk.update(ctx(), second.id, {version:"2", operation:"note", body:"Internal evidence", key:randomUUID()});
      await desk.update(ctx(), first.id, {version:"1", operation:"reply", body:"For A only", key:randomUUID()});

      const visible = await first.read();
      expect(visible.messages.map(m=>m.body)).toEqual(["reporter-a private opening", "For A only"]);
      expect((await second.read()).messages.map(m=>m.body)).toEqual(["reporter-b private opening"]);
      expect((await second.read()).version).toBe(1);
      expect((await support.listTickets(second.caller,second.intent)).items.map(row=>row.reference)).toEqual([second.reference]);
      for (const [person, other] of [[first,second],[second,first]]) {
        await expect(support.readThread(person.caller, person.intent, other.reference)).rejects.toMatchObject({status:404});
        await expect(support.appendReply(person.caller, person.intent, other.reference,
          {body:"Wrong recipient", version:1, requestKey:randomUUID()})).rejects.toMatchObject({status:404});
      }
      await expect(support.acknowledge(second.caller,second.intent,second.reference,visible.acknowledgement))
        .rejects.toMatchObject({status:422});

      const close = {version:"2",key:randomUUID(),operation:"resolved",resolution:"answered",body:"For A only, resolved"};
      await desk.update(ctx(),first.id,close);
      const appeal = {requestKey:randomUUID(), appeal:true, body:"A seeks review", version:visible.version};
      const followup = await support.appendReply(first.caller,first.intent,first.reference,appeal);
      expect(followup.status).toBe("in_review");
      expect(await support.appendReply(first.caller,first.intent,first.reference,appeal)).toEqual(followup);
      await expect(support.appendReply(first.caller,first.intent,first.reference,{...appeal,body:"Changed"}))
        .rejects.toMatchObject({status:409});
      await expect(desk.update(ctx(),first.id,{...close,key:randomUUID()})).rejects.toMatchObject({status:409});
      await desk.update(ctx(),first.id,close);
      expect((await first.read()).status).toBe("in_review");
      expect((await desk.queue(ctx(),{status:"appeals"})).items).toMatchObject([{id:first.id}]);
      expect(JSON.stringify(await second.read())).not.toMatch(/reporter-a|Internal evidence|For A|A seeks review/);
      const founder = await desk.detail(ctx(), second.id);
      expect(founder.userId).toBe(second.caller.userId);
      expect(founder.messages.map(m=>m.body)).toEqual(["reporter-b private opening","Internal evidence"]);
      expect(founder.related.map(row=>row.id)).toEqual([first.id]);

      await db.query("DELETE FROM public.auth_session WHERE user_id=$1", [first.caller.userId]);
      await expect(first.read()).rejects.toMatchObject({status:401});
      await expect(support.readThread(second.caller, first.intent, first.reference)).rejects.toMatchObject({status:401});
      expect((await second.read()).subject).toBe("reporter-b subject");
      await db.query("UPDATE public.user_security_state SET blocked_at=now() WHERE user_id=$1", [second.caller.userId]);
      await expect(second.read()).rejects.toMatchObject({status:401});
    } finally {
      await pool.end();
      await db.query("DROP ROLE ops_support_login");
    }
  });
});
