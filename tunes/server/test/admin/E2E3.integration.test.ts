import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createInbox } from "../../admin/inbox";
import { createSupport } from "../../application/support";
import type { ChatReceipt, FounderChat, FounderChatList } from "../../../shared/admin/support";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { workspaceDatabase } from "./workspaceDatabase";

const keys={environment:"test" as const,encryptionVersion:1,encryption:{1:"ac".repeat(32)}};

describe("E2–E3 authenticated HTTPS chat commands",()=>{
  const state=workspaceDatabase();

  it("keeps tickets, chat lifecycle, notes, edits and receipts scoped to the right authority",async()=>{
    const {db,command,ctx}=state();
    const url=validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST??"");
    url.pathname="/"+(await db.query("SELECT current_database() AS name")).rows[0].name;
    url.username="ops_support_login";
    url.password=randomBytes(32).toString("hex");
    await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '"+url.password+"'");
    const requester=new pg.Pool({connectionString:url.href,max:3});
    try {
      await db.query("GRANT ops_support TO ops_support_login");
      const support=createSupport({pool:requester,keys,origin:"https://test.invalid",bindingKey:"bb".repeat(32),inbox:true,intake:true});
      const alice={userId:"support-chat-alice",sessionToken:randomUUID()};
      const bob={userId:"support-chat-bob",sessionToken:randomUUID()};
      for(const {userId,sessionToken} of [alice,bob]){
        await db.query("INSERT INTO public.auth_user(id,name,email,email_verified) VALUES($1,$1,$2,true)",[userId,userId+"@example.invalid"]);
        await db.query("INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$1,'google',$1,now())",[userId]);
        await db.query("INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at) VALUES($1,$2,$1,now()+interval '1 hour',now())",[userId,sessionToken]);
      }
      const aliceContext=await support.context(alice,"dashboard");
      const bobContext=await support.context(bob,"dashboard");
      const guest={guest:randomBytes(32).toString("base64url")};
      const guestContext=await support.context(guest,"contact");
      const initial={key:randomUUID(),body:"Hello without a ticket"};
      const [first,retry]=await Promise.all([
        support.sendChat(alice,aliceContext.intent,initial),support.sendChat(alice,aliceContext.intent,initial),
      ]);
      expect(first).toEqual(retry);
      await expect(support.sendChat(alice,aliceContext.intent,{...initial,body:"Changed"})).rejects.toMatchObject({status:409});
      await expect(support.readChat(bob,aliceContext.intent)).rejects.toMatchObject({status:401});
      await expect(support.readChat(guest,guestContext.intent)).rejects.toMatchObject({status:404});
      expect(await support.readChat(bob,bobContext.intent)).toEqual({state:"open",messages:[],more:false});
      expect((await support.listTickets(alice,aliceContext.intent)).items).toEqual([]);

      const createTicket=async (subject:string)=>support.submitTicket(alice,(await support.context(alice,"dashboard")).intent,
        {requestKey:randomUUID(),topic:"technical",subject,body:"Ticket message for "+subject});
      const [one,two]=await Promise.all([createTicket("Issue one"),createTicket("Issue two")]);
      await support.submitTicket(guest,guestContext.intent,
        {requestKey:randomUUID(),topic:"technical",subject:"Guest report",body:"Guest only",email:alice.userId+"@example.invalid"});

      const inbox=createInbox(command,keys);
      const endpoint=(method:string,path:string)=>inbox.endpoints.find(entry=>entry.method===method&&entry.path===path)!;
      const list=async(state:"open"|"closed")=>await endpoint("POST","/inbox/conversations/list").handler(ctx(),{state},{}) as FounderChatList;
      const {id}= (await list("open")).chats.find(item=>item.name===alice.userId)!;
      const read=async()=>await endpoint("GET","/inbox/conversations/:id").handler(ctx(),undefined,{id}) as FounderChat;
      const write=async(payload:object)=>await endpoint("POST","/inbox/conversations/:id/commands").handler(ctx(),payload,{id}) as ChatReceipt;
      expect(await read()).toMatchObject({state:"open",openIssues:2,messages:[{body:initial.body}]});
      const preview=await support.previewConversation(alice,aliceContext.intent);
      expect(preview.tickets.map(item=>item.reference).sort()).toEqual([one.reference,two.reference].sort());
      expect(JSON.stringify(preview)).not.toContain("Guest only");

      await write({key:randomUUID(),operation:"close",version:(await read()).version});
      expect((await list("closed")).chats.some(item=>item.id===id)).toBe(true);
      const closed=await support.readChat(alice,aliceContext.intent);
      await write({key:randomUUID(),operation:"note",body:"Private note to support"});
      expect(await support.readChat(alice,aliceContext.intent)).toEqual(closed);
      expect((await read()).messages.at(-1)).toMatchObject({kind:"note",body:"Private note to support"});

      const reply=await write({key:randomUUID(),operation:"message",body:"Original founder text"});
      expect((await read()).state).toBe("open");
      const correction={key:randomUUID(),operation:"correct",body:"Corrected founder text",reason:"accuracy",messageId:reply.id,version:1};
      const corrected=await write(correction);
      expect(await write(correction)).toEqual(corrected);
      await expect(write({...correction,body:"Changed after delivery"})).rejects.toMatchObject({status:409});
      await expect(write({...correction,key:randomUUID()})).rejects.toMatchObject({status:409});
      const visible=await support.readChat(alice,aliceContext.intent);
      expect(visible.messages.at(-1)).toMatchObject({id:reply.id,body:"Corrected founder text",edited:true});
      expect(JSON.stringify(visible)).not.toMatch(/Private note to support|Original founder text|envelopeId/);
      const stored=await db.query("SELECT target_ref,reason_code FROM ops.audit_events WHERE event_type='support_chat_correct'");
      expect(stored.rows).toEqual([{target_ref:expect.any(String),reason_code:"accuracy"}]);
      expect(stored.rows[0].target_ref).not.toBe(reply.id);
      await expect(requester.query("SELECT * FROM ops.support_chat_revisions")).rejects.toMatchObject({code:"42501"});

      await write({key:randomUUID(),operation:"close",version:(await read()).version});
      const beforeOther=await support.readThread(alice,aliceContext.intent,two.reference);
      const beforeTarget=await support.readThread(alice,aliceContext.intent,one.reference);
      await support.appendReply(alice,aliceContext.intent,one.reference,{requestKey:randomUUID(),body:"Ticket one specifically",version:beforeTarget.version});
      expect((await read()).state).toBe("open");
      expect(await support.readThread(alice,aliceContext.intent,two.reference)).toEqual(beforeOther);
      expect((await support.readThread(alice,aliceContext.intent,one.reference)).messages.at(-1)?.body).toBe("Ticket one specifically");

      const retentionUrl=new URL(url);
      retentionUrl.username="ops_retention_login";
      retentionUrl.password=randomBytes(32).toString("hex");
      await db.query("CREATE ROLE ops_retention_login LOGIN INHERIT PASSWORD '"+retentionUrl.password+"'");
      const retention=new pg.Pool({connectionString:retentionUrl.href,max:1});
      try {
        await db.query("GRANT ops_retention TO ops_retention_login");
        await db.query("UPDATE ops.support_chat_messages SET received_at=now()-interval '91 days' WHERE id=$1",[reply.id]);
        expect((await support.readChat(alice,aliceContext.intent)).messages.some(message=>message.id===reply.id)).toBe(false);
        expect((await retention.query("SELECT ops.expire_support_chat(1) AS cleaned")).rows).toEqual([{cleaned:1}]);
        expect((await db.query("SELECT id FROM ops.support_chat_revisions WHERE message_id=$1",[reply.id])).rows).toEqual([]);
      } finally {
        await retention.end();
        await db.query("DROP ROLE ops_retention_login");
      }

      await db.query("DELETE FROM public.auth_session WHERE user_id=$1",[alice.userId]);
      await expect(support.readChat(alice,aliceContext.intent)).rejects.toMatchObject({status:401});
      await expect(support.sendChat(alice,aliceContext.intent,initial)).rejects.toMatchObject({status:401});
    } finally {
      await requester.end();
      await db.query("DROP ROLE ops_support_login");
    }
  });
});
