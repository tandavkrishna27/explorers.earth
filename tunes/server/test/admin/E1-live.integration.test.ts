import { createHash, randomBytes, randomUUID } from "node:crypto";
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

  it("resumes bounded historical message backfill without crossing ticket or audience boundaries", async () => {
    const {db,command,ctx,reader,guest:runtime} = state();
    await withRequester(db,async (support,requester)=>{
      const email = "historical-support@example.invalid";
      const user = await signIn(db,"historical-support-user",email);
      const associated = await openTicket(db,support,user,"Retained associated request");
      const unassociated = await openTicket(db,support,user,"Retained unassociated request");
      const guest = await openTicket(db,support,{guest:randomBytes(32).toString("base64url")},"Retained guest request",{email});
      const desk = createInbox(command,keys);
      await desk.update(ctx(),associated.id,{
        version:"1",operation:"note",body:"Historical founder note",key:randomUUID(),
      });
      await desk.update(ctx(),associated.id,{
        version:"2",operation:"reply",body:"Historical public reply",key:randomUUID(),
      });
      const liveRefs = await referencedMessages(db,associated.id);
      expect(liveRefs).toMatchObject([
        {sender:"requester",audience:"requester",sequence:1,lanes:["founder","requester"]},
        {sender:"founder",audience:"internal",sequence:null,lanes:["founder"]},
        {sender:"founder",audience:"requester",sequence:2,lanes:["founder","requester"]},
      ]);
      const [opening,note,reply] = liveRefs;

      // This disposable database retains the original contacts and messages.
      // Remove only generated data, including one association for the
      // authenticated ticket that the independent ticket backfill has yet to reach.
      await db.query(`DELETE FROM ops.support_conversation_message_refs
        WHERE ticket_id=$1 AND (message_id<>$2 OR lane<>'requester')`,[associated.id,reply.id]);
      expect((await db.query("DELETE FROM ops.support_conversation_tickets WHERE ticket_id=$1",[unassociated.id])).rowCount)
        .toBe(1);
      expect(await referencedMessages(db,associated.id)).toEqual([{...reply,lanes:["requester"]}]);
      expect((await memberships(db)).map(row=>row.ticket_id)).toEqual([associated.id]);
      expect((await support.readThread(user,unassociated.intent,unassociated.reference)).messages)
        .toMatchObject([{sequence:1,body:"Retained unassociated request opening"}]);

      type Slice = {outcome:"referenced"|"idle"|"busy"|"end";scanned:number;referenced:number;scan_through:string|null};
      async function step(connection: pg.Pool | pg.PoolClient, cursor: string|null = null) {
        const {rows:[slice]} = await connection.query<Slice>(
          "SELECT * FROM ops.backfill_support_conversation_messages($1::uuid,1)",[cursor],
        );
        return slice;
      }
      const sourceIds = (await db.query<{id:string}>("SELECT id FROM ops.ticket_messages ORDER BY id")).rows.map(row=>row.id);
      expect(sourceIds).toHaveLength(5);
      async function finishSweep(cursor: string|null = null) {
        const batches: Slice[] = [];
        for (let n=0;n<=sourceIds.length;n++) {
          const batch = await step(db,cursor);
          if (batch.outcome==="end") {
            expect(batch).toEqual({outcome:"end",scanned:0,referenced:0,scan_through:null});
            return batches;
          }
          expect(batch.scanned).toBe(1);
          expect(batch.scan_through).toEqual(expect.any(String));
          expect(batch.scan_through).not.toBe(cursor);
          cursor = batch.scan_through;
          batches.push(batch);
        }
        throw new Error("Support message backfill did not finish its bounded sweep");
      }
      const expectedSlice = (id: string, referenced: number) => ({
        outcome:referenced ? "referenced" : "idle",scanned:1,referenced,scan_through:id,
      });
      const whileLocked = sourceIds.map(id=>expectedSlice(id,id===note.id || id===reply.id ? 1 : 0));

      const lock = await db.connect();
      try {
        await lock.query("BEGIN");
        await lock.query("SELECT id FROM ops.ticket_messages WHERE id=$1 FOR UPDATE",[opening.id]);
        const worker = await db.connect();
        const contender = await db.connect();
        let first: Slice;
        try {
          await worker.query("BEGIN");
          await contender.query("BEGIN");
          await worker.query("SET LOCAL statement_timeout='5s'");
          await contender.query("SET LOCAL statement_timeout='5s'");
          first = await step(worker);
          expect(first).toEqual(whileLocked[0]);
          expect(await step(contender,first.scan_through)).toEqual({
            outcome:"busy",scanned:0,referenced:0,scan_through:first.scan_through,
          });
          await contender.query("COMMIT");
          await worker.query("COMMIT");
        } finally {
          await Promise.allSettled([contender.query("ROLLBACK"),worker.query("ROLLBACK")]);
          contender.release();
          worker.release();
        }
        expect(await finishSweep(first.scan_through)).toEqual(whileLocked.slice(1));
        expect(await referencedMessages(db,associated.id)).toEqual([note,reply]);
      } finally {
        await lock.query("ROLLBACK");
        lock.release();
      }

      expect(await finishSweep()).toEqual(sourceIds.map(id=>expectedSlice(id,id===opening.id ? 2 : 0)));
      expect(await referencedMessages(db,associated.id)).toEqual(liveRefs);
      expect(await finishSweep()).toEqual(sourceIds.map(id=>expectedSlice(id,0)));
      expect(await referencedMessages(db,associated.id)).toEqual(liveRefs);
      expect(await referencedMessages(db,guest.id)).toEqual([]);
      expect(await referencedMessages(db,unassociated.id)).toEqual([]);
      expect((await memberships(db)).map(row=>row.ticket_id)).toEqual([associated.id]);

      expect((await support.readThread(user,associated.intent,associated.reference)).messages.map(message=>message.body))
        .toEqual(["Retained associated request opening","Historical public reply"]);
      await expect(support.readThread(user,associated.intent,guest.reference)).rejects.toMatchObject({status:404});
      await expect(db.query("SELECT * FROM ops.backfill_support_conversation_messages(NULL,101)"))
        .rejects.toMatchObject({code:"22023"});
      for (const login of [reader,command,requester,runtime]) {
        await expect(step(login)).rejects.toMatchObject({code:"42501"});
        await expect(login.query("SELECT * FROM ops.support_conversation_message_refs")).rejects.toMatchObject({code:"42501"});
      }
    });
  });
  it("previews a bounded recent founder timeline from exact retained identity with no legacy cutover", async () => {
    const {db,command,ctx,reader,guest:runtime}=state();
    await withRequester(db,async (support,requester)=>{
      const email="preview-founder@example.invalid";
      const alice=await signIn(db,"preview-alice",email);
      const bob=await signIn(db,"preview-bob","preview-bob@example.invalid");
      const one=await openTicket(db,support,alice,"Alice first");
      const two=await openTicket(db,support,alice,"Alice second");
      const unrelated=await openTicket(db,support,bob,"Linked reporter");
      const guest=await openTicket(db,support,{guest:randomBytes(32).toString("base64url")},"Same email guest",{email});
      const desk=createInbox(command,keys);
      await desk.update(ctx(),unrelated.id,{version:"1",operation:"link",primaryId:one.id,key:randomUUID()});
      await desk.update(ctx(),one.id,{version:"1",operation:"note",body:"Founder eyes only",key:randomUUID()});
      const preview=await desk.preview(ctx(),one.id,{});
      expect(preview).toMatchObject({coverage:"complete",moreTickets:false,moreMessages:false});
      expect(preview.tickets.map(row=>row.subject).sort()).toEqual(["Alice first","Alice second"]);
      expect(preview.messages.map(({kind,body})=>[kind,body])).toEqual(expect.arrayContaining([
        ["requester","Alice first opening"],["requester","Alice second opening"],["note","Founder eyes only"],
      ]));
      expect(preview.messages).toHaveLength(3);
      expect(await support.readThread(alice,one.intent,one.reference)).toMatchObject({
        messages:[{body:"Alice first opening"}],
      });
      await expect(desk.preview(ctx(),guest.id,{})).rejects.toMatchObject({status:404});
      expect(createInbox(command,{...keys,environment:"production"}).endpoints.some(endpoint=>endpoint.path.endsWith("conversation-preview"))).toBe(false);

      await db.query(`DELETE FROM ops.support_conversation_message_refs
        WHERE ticket_id=$1 AND lane='founder'`,[two.id]);
      expect(await desk.preview(ctx(),one.id,{})).toMatchObject({coverage:"partial",moreMessages:false});
      for(let version=2;version<=27;version++) {
        await desk.update(ctx(),one.id,{version:String(version),operation:"note",body:"Recent note "+version,key:randomUUID()});
      }
      const bounded=await desk.preview(ctx(),one.id,{});
      expect(bounded).toMatchObject({coverage:"complete",moreMessages:true});
      expect(bounded.messages).toHaveLength(25);
      expect(bounded.messages.at(-1)?.body).toBe("Recent note 27");
      expect((await db.query(`SELECT 1 FROM ops.audit_events
        WHERE event_type='ticket_conversation_preview' AND ticket_id=$1`,[one.id])).rowCount).toBe(3);
      for(const instance of [reader,command,requester,runtime]){
        await expect(instance.query("SELECT 1 FROM ops.support_conversation_message_refs LIMIT 1"))
          .rejects.toMatchObject({code:"42501"});
      }
    });
  });

  it("orders committed requester references per conversation without changing normal support writes", async()=>{
    const {db,command,guest:runtime,ctx}=state();
    await withRequester(db,async(_support,requester)=>{
      const support=createSupport({pool:requester,keys:{...keys,environment:"production"},
        origin:"https://test.invalid",bindingKey:"bb".repeat(32),inbox:true,intake:true});
      const email="ordered-owner@example.invalid";
      const owner=await signIn(db,"ordered-owner",email);
      const unrelated=await signIn(db,"other-ordered-owner","other-ordered-owner@example.invalid");
      const first=await openTicket(db,support,owner,"First ordered ticket");
      const second=await openTicket(db,support,owner,"Second ordered ticket");
      const third=await openTicket(db,support,owner,"Rollback ordered ticket");
      const other=await openTicket(db,support,unrelated,"Unrelated ordered ticket");
      const guest=await openTicket(db,support,{guest:randomBytes(32).toString("base64url")},"Separate guest",{email});
      const desk=createInbox(command,keys);
      await desk.update(ctx(),first.id,{version:"1",operation:"note",body:"Private note",key:randomUUID()});

      const statement="SELECT * FROM ops.backfill_support_requester_positions($1,$2,$3)";
      const slice=async(ticketId:string,connection:pg.Pool|pg.PoolClient=db,after:string|null=null,limit=100)=>
        (await connection.query<{outcome:string;scanned:number;positioned:number;scan_through:string|null}>(
          statement,[ticketId,after,limit])).rows[0];
      const positions=async()=>(await db.query<{message_id:string;ticket_id:string;position:string;lane:string}>(
        "SELECT p.message_id,r.ticket_id,p.position::text,p.lane FROM ops.support_requester_positions p "+
        "JOIN ops.support_conversation_message_refs r ON (r.message_id,r.lane)=(p.message_id,p.lane) ORDER BY p.position",
      )).rows;
      const writer=await db.connect();
      try{
        await writer.query("BEGIN");
        expect(await slice(first.id,writer,null,1)).toMatchObject({outcome:"positioned",scanned:1,positioned:1});
        expect(await slice(second.id)).toEqual({outcome:"busy",scanned:0,positioned:0,scan_through:null});
        expect(await slice(other.id)).toMatchObject({outcome:"positioned",positioned:1});
        const thread=await support.appendReply(owner,second.intent,second.reference,{
          version:1,requestKey:randomUUID(),body:"Legacy requester follow-up",
        });
        await support.acknowledge(owner,second.intent,second.reference,thread.acknowledgement);
        expect((await support.readThread(owner,second.intent,second.reference)).unread).toBe(false);
        expect((await positions()).map(row=>row.ticket_id)).toEqual([other.id]);
        await writer.query("COMMIT");

        expect(await slice(second.id)).toMatchObject({outcome:"positioned",positioned:2});
        const original=await positions();
        const firstPosition=original.find(row=>row.ticket_id===first.id)!;
        expect(original.filter(row=>row.ticket_id===first.id)).toHaveLength(1);
        expect(original.filter(row=>row.ticket_id===second.id)).toHaveLength(2);
        expect(original.filter(row=>row.ticket_id===second.id)
          .every(row=>BigInt(row.position)>BigInt(firstPosition.position))).toBe(true);
        expect(original.every(row=>row.lane==="requester")).toBe(true);
        expect(await slice(first.id)).toMatchObject({outcome:"idle",positioned:0});
        expect(await slice(first.id,db,firstPosition.message_id)).toMatchObject({outcome:"end",scanned:0});
        expect(await slice(guest.id)).toMatchObject({outcome:"unavailable",scanned:0});

        await writer.query("BEGIN");
        expect(await slice(third.id,writer)).toMatchObject({outcome:"positioned",positioned:1});
        const abandoned=(await writer.query<{position:string}>(
          "SELECT currval('ops.support_requester_position_seq'::regclass)::text AS position",
        )).rows[0].position;
        await writer.query("ROLLBACK");
        expect(await positions()).toEqual(original);
        expect(await slice(third.id)).toMatchObject({outcome:"positioned",positioned:1});
        const retry=(await positions()).find(row=>row.ticket_id===third.id)!;
        expect(BigInt(retry.position)).toBeGreaterThan(BigInt(abandoned));
      } finally {
        await writer.query("ROLLBACK");
        writer.release();
      }

      for(const restricted of [requester,command,runtime]){
        await expect(restricted.query(statement,[first.id,null,1])).rejects.toMatchObject({code:"42501"});
        await expect(restricted.query("SELECT * FROM ops.support_requester_positions")).rejects.toMatchObject({code:"42501"});
        await expect(restricted.query("SELECT nextval('ops.support_requester_position_seq'::regclass)")).rejects.toMatchObject({code:"42501"});
      }
      await db.query("DELETE FROM ops.ticket_contacts WHERE ticket_id=$1",[first.id]);
      const remaining=(await positions()).map(row=>row.ticket_id);
      expect(remaining).not.toContain(first.id);
      expect(remaining).toEqual(expect.arrayContaining([second.id,third.id,other.id]));
    });
  });

  it("allocates once for new test requester and founder correspondence and rolls back a failed position",async()=>{
    const {db,command,ctx}=state();
    await withRequester(db,async(support,requester)=>{
      const email="fixture-live-position@example.invalid";
      const user=await signIn(db,"fixture-live-position",email);
      const opened=await openTicket(db,support,user,"Live ordered conversation");
      const positions=async()=>(await db.query<{sender:string;position:string;message_id:string}>(
        "SELECT m.sender,p.position::text,p.message_id FROM ops.support_requester_positions p "+
        "JOIN ops.ticket_messages m ON m.id=p.message_id WHERE m.ticket_id=$1 ORDER BY p.position",[opened.id],
      )).rows;
      const first=await positions();
      expect(first).toMatchObject([{sender:"requester"}]);
      expect(await opened.replay()).toEqual(opened.receipt);
      expect(await positions()).toEqual(first);
      const desk=createInbox(command,keys);
      await desk.update(ctx(),opened.id,{version:"1",operation:"note",body:"Internal discussion",key:randomUUID()});
      expect(await positions()).toEqual(first);

      const requesterReply={version:1,requestKey:randomUUID(),body:"A requester follow-up"};
      await db.query("ALTER TABLE ops.support_requester_positions ADD CONSTRAINT fixture_reject_live_position CHECK (message_id IS NULL) NOT VALID");
      try{
        await expect(support.appendReply(user,opened.intent,opened.reference,requesterReply)).rejects.toMatchObject({code:"23514"});
        expect(await positions()).toEqual(first);
        expect((await support.readThread(user,opened.intent,opened.reference)).messages).toHaveLength(1);
      } finally {
        await db.query("ALTER TABLE ops.support_requester_positions DROP CONSTRAINT fixture_reject_live_position");
      }
      const reply=await support.appendReply(user,opened.intent,opened.reference,requesterReply);
      expect(await support.appendReply(user,opened.intent,opened.reference,requesterReply)).toEqual(reply);
      expect(await positions()).toMatchObject([{sender:"requester"},{sender:"requester"}]);

      const {rows:[version]}=await db.query<{version:string}>("SELECT version::text FROM ops.tickets WHERE id=$1",[opened.id]);
      const founderReply={version:version.version,operation:"reply",body:"A founder reply",key:randomUUID()};
      const confirmed=await desk.update(ctx(),opened.id,founderReply);
      expect(await desk.update(ctx(),opened.id,founderReply)).toEqual(confirmed);
      const ordered=await positions();
      expect(ordered).toMatchObject([{sender:"requester"},{sender:"requester"},{sender:"founder"}]);
      expect(ordered.every((row,index)=>index===0||BigInt(row.position)>BigInt(ordered[index-1].position))).toBe(true);
      const guest=await openTicket(db,support,{guest:randomBytes(32).toString("base64url")},"Guest excluded",{email});
      const production=createSupport({pool:requester,keys:{...keys,environment:"production"},origin:"https://test.invalid",
        bindingKey:"bb".repeat(32),inbox:true,intake:true});
      const legacy=await openTicket(db,production,user,"Production-branch fixture");
      expect((await db.query("SELECT 1 FROM ops.support_requester_positions p JOIN ops.ticket_messages m ON m.id=p.message_id "+
        "WHERE m.ticket_id=ANY($1::uuid[])",[[guest.id,legacy.id]])).rowCount).toBe(0);
      await db.query("DELETE FROM ops.ticket_contacts WHERE ticket_id=$1",[opened.id]);
      expect(await positions()).toEqual([]);
    });
  });

  it("bounds retained contacts and rejects malformed positions through the restricted requester login",async()=>{
    const {db}=state();
    await withRequester(db,async(support,requester)=>{
      const owner=await signIn(db,"bounded-preview-owner","bounded-preview-owner@example.invalid");
      const context=await support.context(owner,"dashboard");
      for(let index=1;index<=20;index++){
        await openTicket(db,support,owner,"Retained conversation ticket "+index);
      }
      const page=await support.previewConversation(owner,context.intent);
      expect(page.tickets).toHaveLength(20);
      expect(page.items).toHaveLength(20);
      expect(page).toMatchObject({next:null,more:false,coverage:"complete"});
      const sql="SELECT ops.requester_support('test',$1,$2,'conversation',$3,$4::jsonb) AS result";
      const digest=createHash("sha256").update(owner.sessionToken).digest("hex");
      for(const invalid of [{scope:randomUUID(),before:"9223372036854775808"},{scope:randomUUID(),before:1},{before:"1"}]){
        const read=await requester.query(sql,[owner.userId,digest,randomUUID(),JSON.stringify(invalid)]);
        expect(read.rows[0].result).toEqual({error:"invalid"});
      }
      await openTicket(db,support,owner,"One retained ticket over the preview limit");
      await expect(support.previewConversation(owner,context.intent)).rejects.toMatchObject({status:409});
      const other=await signIn(db,"different-bounded-owner","different-bounded-owner@example.invalid");
      const unrelated=await support.context(other,"dashboard");
      expect(await support.previewConversation(other,unrelated.intent)).toMatchObject({items:[],tickets:[],more:false});
    });
  });
});
