import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { createInbox } from "../../admin/inbox";
import { createSupport, type SupportCaller } from "../../application/support";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { workspaceDatabase } from "./workspaceDatabase";

const keys = {environment:"test" as const,encryptionVersion:8,encryption:{8:"aa".repeat(32)}};
const aliceEmail = "alice-conversations@example.invalid";

async function withRequester(
  db: pg.Pool,
  run: (support: ReturnType<typeof createSupport>, requester: pg.Pool) => Promise<void>,
) {
  const url = new URL(validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? ""));
  url.pathname = "/" + (await db.query("SELECT current_database() AS name")).rows[0].name;
  url.username = "ops_support_login";
  url.password = randomBytes(32).toString("hex");
  await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '" + url.password + "'");
  const requester = new pg.Pool({connectionString:url.href,max:2});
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
  const {reference} = await support.submitTicket(caller,intent,{
    requestKey:randomUUID(),topic:"technical",subject,body:subject+" opening",...contact,
  });
  const {rows:[ticket]} = await db.query<{id:string}>("SELECT id FROM ops.tickets WHERE reference=$1",[reference]);
  return {id:ticket.id,reference,intent};
}

type Batch = {outcome:"attached"|"busy"|"idle"|"end";attached:number;scan_through:string|null};

async function backfill(connection: pg.Pool | pg.PoolClient, after: string | null = null) {
  const {rows:[batch]} = await connection.query<Batch>(
    "SELECT * FROM ops.backfill_support_conversation_tickets($1::uuid,1)",[after],
  );
  return batch;
}

async function scan(db: pg.Pool) {
  let after: string | null = null;
  let attached = 0;
  for (let step=0;step<12;step++) {
    const batch = await backfill(db,after);
    expect(batch.attached).toBeLessThanOrEqual(1);
    expect(batch.outcome).not.toBe("busy");
    if (batch.outcome==="end") return attached;
    expect(batch.scan_through).toEqual(expect.any(String));
    expect(batch.scan_through).not.toBe(after);
    after = batch.scan_through;
    attached += batch.attached;
  }
  throw new Error("Support conversation scan did not reach the end of the fixture");
}

const readMemberships = async (db: pg.Pool) => (await db.query<{ticket_id:string;conversation_id:string}>(
  "SELECT ticket_id,conversation_id FROM ops.support_conversation_tickets ORDER BY ticket_id",
)).rows;
const readConversations = async (db: pg.Pool) => (await db.query<{id:string;ticket_count:number}>(
  "SELECT id,ticket_count::int FROM ops.support_conversations ORDER BY id",
)).rows;

describe("E1a retained support conversation associations", () => {
  const state = workspaceDatabase();

  it("backfills an authenticated user once across accounts without merging a linked reporter or guests", async () => {
    const {db,command,ctx,reader,guest} = state();
    await withRequester(db,async (support,requester)=>{
      const alice = await signIn(db,"alice-conversations",aliceEmail);
      const aliceWork = await openTicket(db,support,alice,"Alice work");
      const alicePersonal = await openTicket(db,support,alice,"Alice personal");
      // Model contacts retained from before live association was installed.
      await db.query("DELETE FROM ops.support_conversation_tickets WHERE ticket_id=ANY($1::uuid[])",[[aliceWork.id,alicePersonal.id]]);
      const guests = await Promise.all(["Guest one","Guest two"].map(subject=>
        openTicket(db,support,{guest:randomBytes(32).toString("base64url")},subject,{email:aliceEmail})));
      const guestIds = guests.map(ticket=>ticket.id).sort();
      expect((await db.query(`SELECT ticket_id FROM ops.ticket_contacts
        WHERE auth_user_id IS NULL AND reply_address_ciphertext IS NOT NULL ORDER BY ticket_id`)).rows)
        .toEqual(guestIds.map(ticket_id=>({ticket_id})));

      const workAccount = randomUUID(), personalAccount = randomUUID();
      await db.query("INSERT INTO public.creator_accounts(id) VALUES ($1),($2)",[workAccount,personalAccount]);
      await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$3),($2,$3)",
        [workAccount,personalAccount,alice.userId]);
      await db.query("UPDATE ops.tickets SET target_type='account',target_id=$1 WHERE id=$2",[workAccount,aliceWork.id]);
      await db.query("UPDATE ops.tickets SET target_type='account',target_id=$1 WHERE id=$2",[personalAccount,alicePersonal.id]);

      const firstWorker = await db.connect();
      const contender = await db.connect();
      try {
        await firstWorker.query("BEGIN");
        await contender.query("BEGIN");
        await contender.query("SET LOCAL statement_timeout='5s'");
        expect(await backfill(firstWorker)).toMatchObject({outcome:"attached",attached:1});
        const {rows:[selected]}=await firstWorker.query<{ticket_id:string}>(
          "SELECT ticket_id FROM ops.support_conversation_tickets");
        await contender.query("SET LOCAL lock_timeout='500ms'");
        const acknowledged=await contender.query("UPDATE ops.ticket_contacts SET acknowledged_sequence=acknowledged_sequence WHERE ticket_id=$1",
          [selected.ticket_id]);
        expect(acknowledged.rowCount).toBe(1);
        expect(await backfill(contender)).toMatchObject({outcome:"busy",attached:0});
        await contender.query("COMMIT");
        await firstWorker.query("COMMIT");
      } finally {
        await Promise.allSettled([firstWorker.query("ROLLBACK"),contender.query("ROLLBACK")]);
        contender.release();
        firstWorker.release();
      }
      const [initial] = await readMemberships(db);
      expect(initial).toBeDefined();

      const bob = await signIn(db,"bob-conversations","bob-conversations@example.invalid");
      const bobWork = await openTicket(db,support,bob,"Bob work");
      await db.query("DELETE FROM ops.support_conversation_tickets WHERE ticket_id=$1",[bobWork.id]);
      await db.query("UPDATE public.account_memberships SET user_id=$1 WHERE account_id=$2",[bob.userId,workAccount]);
      await createInbox(command,keys).update(ctx(),bobWork.id,{
        version:"1",operation:"link",primaryId:aliceWork.id,key:randomUUID(),
      });
      expect((await db.query("SELECT primary_ticket_id FROM ops.tickets WHERE id=$1",[bobWork.id])).rows)
        .toEqual([{primary_ticket_id:aliceWork.id}]);
      expect(await scan(db)).toBe(2);
      const members = await readMemberships(db);
      const bobConversation = members.find(row=>row.ticket_id===bobWork.id)?.conversation_id;
      expect(bobConversation).toEqual(expect.any(String));
      expect(bobConversation).not.toBe(initial.conversation_id);
      expect(members).toHaveLength(3);
      expect(members.filter(row=>row.conversation_id===initial.conversation_id).map(row=>row.ticket_id))
        .toEqual([aliceWork.id,alicePersonal.id].sort());
      expect(await readConversations(db)).toEqual(expect.arrayContaining([
        {id:initial.conversation_id,ticket_count:2},
        {id:bobConversation,ticket_count:1},
      ]));
      expect(await scan(db)).toBe(0);
      expect(await readMemberships(db)).toEqual(members);

      for (const ticket of [...guests,bobWork]) {
        await expect(support.readThread(alice,aliceWork.intent,ticket.reference)).rejects.toMatchObject({status:404});
      }
      expect((await support.listTickets(alice,aliceWork.intent)).items.map(ticket=>ticket.reference).sort())
        .toEqual([aliceWork.reference,alicePersonal.reference].sort());
      expect((await support.readThread(alice,aliceWork.intent,aliceWork.reference)).messages)
        .toMatchObject([{sequence:1,body:"Alice work opening"}]);
      expect((await support.readThread(bob,bobWork.intent,bobWork.reference)).messages)
        .toMatchObject([{sequence:1,body:"Bob work opening"}]);

      await expect(db.query("INSERT INTO ops.support_conversation_tickets(ticket_id,conversation_id) VALUES ($1,$2)",
        [guests[0].id,initial.conversation_id])).rejects.toMatchObject({code:"23514"});
      await expect(db.query("UPDATE ops.support_conversation_tickets SET conversation_id=$2 WHERE ticket_id=$1",
        [aliceWork.id,bobConversation])).rejects.toMatchObject({code:"23514"});
      for (const login of [reader,guest,command,requester]) {
        await expect(login.query("SELECT * FROM ops.support_conversation_tickets")).rejects.toMatchObject({code:"42501"});
        await expect(login.query("SELECT * FROM ops.support_conversations")).rejects.toMatchObject({code:"42501"});
        await expect(backfill(login)).rejects.toMatchObject({code:"42501"});
      }
    });
  });

  it("follows contact erasure without retaining independent ownership or restoring redacted text", async () => {
    const {db,command,ctx} = state();
    await withRequester(db,async support=>{
      const alice = await signIn(db,"alice-conversations",aliceEmail);
      const first = await openTicket(db,support,alice,"First retained request");
      const second = await openTicket(db,support,alice,"Second retained request");
      await db.query("DELETE FROM ops.support_conversation_tickets WHERE ticket_id=ANY($1::uuid[])",[[first.id,second.id]]);
      expect(await scan(db)).toBe(2);
      const [conversation] = await readConversations(db);
      expect(conversation).toMatchObject({ticket_count:2});

      const desk = createInbox(command,keys);
      async function expireBody(ticketId: string) {
        await desk.update(ctx(),ticketId,{
          version:"1",operation:"resolved",body:"Resolved",resolution:"completed",key:randomUUID(),
        });
        await db.query("UPDATE ops.tickets SET resolved_at=now()-interval '32 days' WHERE id=$1",[ticketId]);
        await db.query("UPDATE ops.ticket_messages SET erase_after=now()-interval '1 day' WHERE ticket_id=$1",[ticketId]);
        await db.query("SELECT ops.expire_metrics()");
      }
      async function eraseContact(ticketId: string) {
        await db.query("UPDATE ops.ticket_contacts SET erase_after=now()-interval '1 day' WHERE ticket_id=$1",[ticketId]);
        await db.query("SELECT ops.expire_metrics()");
      }

      await expireBody(first.id);
      expect(await readConversations(db)).toEqual([conversation]);
      expect((await support.readThread(alice,first.intent,first.reference)).messages).toMatchObject([
        {sequence:1,body:null},{sequence:2,body:null},
      ]);
      await eraseContact(first.id);
      expect(await readMemberships(db)).toEqual([{ticket_id:second.id,conversation_id:conversation.id}]);
      expect(await readConversations(db)).toEqual([{id:conversation.id,ticket_count:1}]);
      await expect(support.readThread(alice,first.intent,first.reference)).rejects.toMatchObject({status:404});

      await expireBody(second.id);
      await eraseContact(second.id);
      expect(await readMemberships(db)).toEqual([]);
      expect(await readConversations(db)).toEqual([]);
      expect(await scan(db)).toBe(0);
      await expect(support.readThread(alice,second.intent,second.reference)).rejects.toMatchObject({status:404});
      expect((await db.query("SELECT reference FROM ops.tickets ORDER BY reference")).rows)
        .toEqual([first.reference,second.reference].sort().map(reference=>({reference})));
    });
  });
});
