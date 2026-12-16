// Install this draft as tunes/server/test/admin/E1-live.integration.test.ts.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createInbox } from "../../admin/inbox";
import { createSupport, type SupportCaller } from "../../application/support";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { workspaceDatabase } from "./workspaceDatabase";

const keys = {environment:"test" as const,encryptionVersion:8,encryption:{8:"aa".repeat(32)}};

async function withRequester(
  db: pg.Pool,
  run: (support: ReturnType<typeof createSupport>, requester: pg.Pool) => Promise<void>,
) {
  const url = new URL(validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? ""));
  url.pathname = "/" + (await db.query("SELECT current_database() AS name")).rows[0].name;
  url.username = "ops_support_login";
  url.password = randomBytes(32).toString("hex");
  await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '" + url.password + "'");
  const requester = new pg.Pool({connectionString:url.href,max:2,statement_timeout:5_000});
  try {
    await db.query("GRANT ops_support TO ops_support_login");
    await run(createSupport({
      pool:requester,keys,origin:"https://test.invalid",bindingKey:"bb".repeat(32),inbox:true,intake:true,
    }),requester);
  } finally {
    await requester.end();
    await db.query("DROP ROLE ops_support_login");
  }
}

async function signIn(db: pg.Pool, userId: string, email: string) {
  const sessionToken = randomUUID();
  await db.query("INSERT INTO public.auth_user(id,name,email,email_verified) VALUES($1,$1,$2,true)",[userId,email]);
  await db.query(`INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at)
    VALUES ($1,$1,'google',$1,now())`,[userId]);
  await db.query(`INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at)
    VALUES ($1,$2,$1,now()+interval '1 hour',now())`,[userId,sessionToken]);
  return {userId,sessionToken};
}

async function openTicket(
  db: pg.Pool,
  support: ReturnType<typeof createSupport>,
  caller: SupportCaller,
  subject: string,
  contact?: {email: string},
) {
  const {intent} = await support.context(caller,"userId" in caller ? "dashboard" : "contact");
  const input = {requestKey:randomUUID(),topic:"technical",subject,body:subject+" opening",...contact};
  const replay = () => support.submitTicket(caller,intent,input);
  const receipt = await replay();
  const {rows:[ticket]} = await db.query<{id:string}>("SELECT id FROM ops.tickets WHERE reference=$1",[receipt.reference]);
  return {id:ticket.id,reference:receipt.reference,intent,receipt,replay};
}

const memberships = async (db: pg.Pool) => (await db.query<{ticket_id:string;conversation_id:string}>(
  "SELECT ticket_id,conversation_id FROM ops.support_conversation_tickets ORDER BY ticket_id",
)).rows;
const conversations = async (db: pg.Pool) => (await db.query<{id:string;ticket_count:number}>(
  "SELECT id,ticket_count::int FROM ops.support_conversations ORDER BY id",
)).rows;

const referencedMessages = async (db: pg.Pool,ticketId: string) => (await db.query<{
  id:string;sender:string;audience:string;sequence:number|null;lanes:string[];
}>(`SELECT m.id,m.sender,m.audience,m.requester_sequence::int AS sequence,array_agg(r.lane ORDER BY r.lane) AS lanes
  FROM ops.support_conversation_message_refs r JOIN ops.ticket_messages m ON (m.id,m.ticket_id)=(r.message_id,r.ticket_id)
  WHERE r.ticket_id=$1 GROUP BY m.id ORDER BY m.received_at,m.id`,[ticketId])).rows;

describe("E1b live support conversation references", () => {
  const state = workspaceDatabase();

  it("groups authenticated intake, projects correspondence to the right audiences, and cascades erased contacts", async () => {
    const {db,command,ctx} = state();
    await withRequester(db,async (support,requester)=>{
      const email = "live-support@example.invalid";
      const user = await signIn(db,"live-support-user",email);
      const [first,second] = await Promise.all([
        openTicket(db,support,user,"First current request"),
        openTicket(db,support,user,"Second current request"),
      ]);
      const guest = await openTicket(db,support,{guest:randomBytes(32).toString("base64url")},"Guest request",{email});

      const liveRows = await memberships(db);
      const [activeConversation] = await conversations(db);
      expect(activeConversation).toMatchObject({ticket_count:2});
      expect(liveRows).toEqual([first.id,second.id].sort().map(ticket_id=>({
        ticket_id,conversation_id:activeConversation.id,
      })));
      const publicLanes = ["founder","requester"];
      for (const ticket of [first,second]) {
        expect(await referencedMessages(db,ticket.id)).toMatchObject([
          {sender:"requester",audience:"requester",sequence:1,lanes:publicLanes},
        ]);
      }
      expect(await referencedMessages(db,guest.id)).toEqual([]);
      expect((await db.query("SELECT auth_user_id FROM ops.ticket_contacts WHERE ticket_id=$1",[guest.id])).rows)
        .toEqual([{auth_user_id:null}]);
      await expect(support.readThread(user,first.intent,guest.reference)).rejects.toMatchObject({status:404});

      const desk = createInbox(command,keys);
      await desk.update(ctx(),first.id,{
        version:"1",operation:"note",body:"Founder private note",key:randomUUID(),
      });
      const publicReply = {version:"2",operation:"reply",body:"Founder public reply",key:randomUUID()};
      const replyReceipt = await desk.update(ctx(),first.id,publicReply);
      const firstRefs = await referencedMessages(db,first.id);
      expect(firstRefs).toMatchObject([
        {sender:"requester",audience:"requester",sequence:1,lanes:publicLanes},
        {sender:"founder",audience:"internal",sequence:null,lanes:["founder"]},
        {sender:"founder",audience:"requester",sequence:2,lanes:publicLanes},
      ]);
      const requesterThread = await support.readThread(user,first.intent,first.reference);
      expect(requesterThread.messages.map(({sequence,body})=>({sequence,body}))).toEqual([
        {sequence:1,body:"First current request opening"},{sequence:2,body:"Founder public reply"},
      ]);
      expect((await desk.detail(ctx(),first.id)).messages.map(message=>message.body))
        .toEqual(["First current request opening","Founder private note","Founder public reply"]);
      await expect(db.query(`INSERT INTO ops.support_conversation_message_refs(ticket_id,message_id,lane)
        VALUES ($1,$2,'requester')`,[first.id,firstRefs[1].id])).rejects.toMatchObject({code:"23514"});
      await expect(db.query(`INSERT INTO ops.support_conversation_message_refs(ticket_id,message_id,lane)
        VALUES ($1,$2,'requester')`,[second.id,firstRefs[0].id])).rejects.toMatchObject({code:"23514"});
      expect(await desk.update(ctx(),first.id,publicReply)).toEqual(replyReceipt);
      expect(await first.replay()).toEqual(first.receipt);
      expect(await referencedMessages(db,first.id)).toEqual(firstRefs);
      expect(await memberships(db)).toEqual(liveRows);

      const historical = await openTicket(db,support,user,"Historical request");
      const historicalRefs = await referencedMessages(db,historical.id);
      expect(historicalRefs).toMatchObject([{sender:"requester",sequence:1,lanes:publicLanes}]);
      // This test owns the disposable DB. Remove only the derived association
      // and references to reproduce precisely the stored shape of an old
      // ticket. The genuine requester, contact, ticket and message remain.
      expect((await db.query("DELETE FROM ops.support_conversation_tickets WHERE ticket_id=$1",[historical.id])).rowCount)
        .toBe(1);
      expect(await memberships(db)).toEqual(liveRows);
      expect(await referencedMessages(db,historical.id)).toEqual([]);
      expect((await support.readThread(user,historical.intent,historical.reference)).messages)
        .toMatchObject([{sequence:1,body:"Historical request opening"}]);

      const followUp = {requestKey:randomUUID(),body:"Requester historical follow-up",version:1};
      const historicalReply = await support.appendReply(user,historical.intent,historical.reference,followUp);
      expect(historicalReply.messages.map(message=>message.sequence)).toEqual([1,2]);
      expect(await support.appendReply(user,historical.intent,historical.reference,followUp)).toEqual(historicalReply);
      expect(await referencedMessages(db,historical.id)).toMatchObject([
        {sender:"requester",audience:"requester",sequence:2,lanes:publicLanes},
      ]);
      expect(await conversations(db)).toEqual([{id:activeConversation.id,ticket_count:3}]);

      expect((await db.query("DELETE FROM ops.ticket_contacts WHERE ticket_id=$1",[first.id])).rowCount).toBe(1);
      expect(await referencedMessages(db,first.id)).toEqual([]);
      expect(await memberships(db)).toEqual([second.id,historical.id].sort().map(ticket_id=>({
        ticket_id,conversation_id:activeConversation.id,
      })));
      expect(await conversations(db)).toEqual([{id:activeConversation.id,ticket_count:2}]);
      expect((await db.query("SELECT id FROM ops.ticket_messages WHERE ticket_id=$1 ORDER BY id",[first.id])).rows)
        .toEqual(firstRefs.map(({id})=>id).sort().map(id=>({id})));
      await expect(support.readThread(user,first.intent,first.reference)).rejects.toMatchObject({status:404});
      for (const login of [command,requester]) {
        await expect(login.query("SELECT * FROM ops.support_conversation_message_refs")).rejects.toMatchObject({code:"42501"});
      }
    });
  });
});
