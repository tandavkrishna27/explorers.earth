import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { provisionAdminRoles } from "../../db/adminRoles";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { createSupport, type SupportOptions } from "../../application/support";
import { sealSupport } from "../../application/supportCrypto";

const dbName="support_"+randomUUID().replaceAll("-","");
const role="synthetic_support_"+process.pid;
const target=validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST??"");
const cluster=new pg.Pool({connectionString:target.href,max:1});
let db:pg.Pool, requester:pg.Pool;
let loginCreated=false,creatorCreated=false;
const guest={guest:randomBytes(32).toString("base64url")};
const alice={userId:"person-a",sessionToken:randomUUID()};
const bob={userId:"person-b",sessionToken:randomUUID()};
const keys={environment:"test" as const,encryptionVersion:8,encryption:{"8":"a1".repeat(32)}};
const input={requestKey:randomUUID(),topic:"privacy",subject:"Private subject",body:"Original",sensitive:true};
const guestInput={...input,email:"synthetic@example.invalid"};
let settings:SupportOptions;
let support:ReturnType<typeof createSupport>;

describe.sequential("S1-S2 scoped requester support on an isolated support login",()=>{
  beforeAll(async()=>{
    await cluster.query("CREATE DATABASE "+dbName);
    const url=new URL(target);
    url.pathname="/"+dbName;
    db=new pg.Pool({connectionString:url.href});
    await migrateMusicDatabase(db);
    await provisionMusicRuntimeLogin(db,{loginRole:role,password:randomBytes(32).toString("hex")});
    creatorCreated=true;
    const owner=await db.connect();
    try{await provisionAdminRoles(owner);}finally{owner.release();}
    const password=randomBytes(32).toString("hex");
    await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '"+password+"'");
    loginCreated=true;
    await db.query("GRANT ops_support TO ops_support_login");
    url.username="ops_support_login";url.password=password;
    requester=new pg.Pool({connectionString:url.href,max:3});
    settings={pool:requester,keys,origin:"https://test.invalid",bindingKey:"e3".repeat(32),inbox:true,intake:true};
    support=createSupport(settings);
    for(const {userId,sessionToken} of [alice,bob]){
      await db.query("INSERT INTO public.auth_user(id,name,email,email_verified) VALUES($1,$1,$2,true)",[userId,userId+"@example.invalid"]);
      await db.query(`INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at)
        VALUES ($1,$1,'google',$1,now())`,[userId]);
      await db.query(`INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at)
        VALUES ($1,$2,$1,now()+interval '1 hour',now())`,[userId,sessionToken]);
    }
  },120_000);
  afterAll(async()=>{
    await requester?.end(); await db?.end();
    await cluster.query("DROP DATABASE IF EXISTS "+dbName);
    if(loginCreated)await cluster.query("DROP ROLE ops_support_login");
    if(creatorCreated)await cluster.query("DROP ROLE "+role);
    await cluster.end();
  });

  it("commits exactly one guest request, no signup, encrypted messages, scoped receipt and urgent deadline",async()=>{
    const {intent}=await support.context(guest,"contact");
    const [first,retry]=await Promise.all([support.submitTicket(guest,intent,guestInput),support.submitTicket(guest,intent,guestInput)]);
    expect(first).toEqual({reference:retry.reference,receivedAt:retry.receivedAt});
    expect(await createSupport(settings).submitTicket(guest,intent,guestInput)).toEqual(first);
    await expect(support.submitTicket(guest,intent,{...guestInput,subject:"Changed"})).rejects.toMatchObject({status:409});
    await expect(support.submitTicket(guest,intent,{...guestInput,requestKey:randomUUID()})).rejects.toMatchObject({status:409});
    await expect(support.readThread(guest,intent,first.reference)).rejects.toMatchObject({status:404});
    expect((await db.query(`SELECT (SELECT count(*)::int FROM ops.tickets) tickets,
      (SELECT count(*)::int FROM ops.ticket_events) events,(SELECT count(*)::int FROM ops.ticket_messages) messages,
      (SELECT count(*)::int FROM public.creator_accounts) accounts,(SELECT count(*)::int FROM public.auth_user) users`)).rows[0])
      .toEqual({tickets:1,events:1,messages:1,accounts:0,users:2});
    const {rows:[ticket]}=await db.query(`SELECT t.subject_ciphertext,m.body_ciphertext,c.reply_address_ciphertext,
      t.first_review_due_at=t.received_at+interval '4 hours' urgent
      FROM ops.tickets t JOIN ops.ticket_messages m ON m.ticket_id=t.id JOIN ops.ticket_contacts c ON c.ticket_id=t.id`);
    expect(ticket.urgent).toBe(true);
    expect(ticket.subject_ciphertext.toString()).not.toContain("Private subject");
    expect(ticket.body_ciphertext.toString()).not.toContain("Original");
    expect(ticket.reply_address_ciphertext.toString()).not.toContain("example.invalid");
    await expect(requester.query("SELECT * FROM ops.ticket_contacts")).rejects.toMatchObject({code:"42501"});
  });

  it("rejects a second key on a raced guest intent and fails closed on audit failure",async()=>{
    const {intent}=await support.context(guest,"contact");
    const raced=await Promise.allSettled([1,2].map(()=>support.submitTicket(guest,intent,{...guestInput,requestKey:randomUUID()})));
    expect(raced.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(raced.find(r=>r.status==="rejected")).toMatchObject({reason:{status:409}});
    const another=await support.context(guest,"contact");
    await db.query("ALTER TABLE ops.audit_events ADD CONSTRAINT no_support CHECK(actor<>'requester') NOT VALID");
    try{
      await expect(support.submitTicket(guest,another.intent,{...guestInput,requestKey:randomUUID()})).rejects.toThrow();
      expect((await db.query("SELECT count(*)::int n FROM ops.tickets")).rows[0].n).toBe(2);
    }finally{await db.query("ALTER TABLE ops.audit_events DROP CONSTRAINT no_support");}
  });

  it("scopes lists and replies to the original login only, preserves follow-ups and hides private notes",async()=>{
    const {intent}=await support.context(alice,"dashboard");
    const b=await support.context(bob,"dashboard");
    const {reference}=await support.submitTicket(alice,intent,input);
    const id=(await db.query("SELECT id FROM ops.tickets WHERE reference=$1",[reference])).rows[0].id;
    const account=randomUUID();
    await db.query("INSERT INTO public.creator_accounts(id) VALUES ($1)",[account]);
    await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES($1,$2)",[account,alice.userId]);
    await db.query("UPDATE public.account_memberships SET user_id=$2 WHERE account_id=$1",[account,bob.userId]);
    for(const ref of [reference,randomUUID()]){
      await expect(support.readThread(bob,b.intent,ref)).rejects.toMatchObject({status:404});
    }
    expect((await support.listTickets(bob,b.intent)).items).toEqual([]);
    const first=await support.readThread(alice,intent,reference);
    expect(first.messages.map(m=>m.body)).toEqual(["Original"]);
    expect((await support.listTickets(alice,intent)).items[0].subject).toBe("Private subject");
    for(const [audience,sequence,text] of [["internal",null,"Private note"],["requester",2,"Support reply"]] as const){
      const mid=randomUUID();
      await db.query(`INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,audience,body_ciphertext,
        requester_sequence,dedupe_digest,payload_digest,received_at)
        VALUES ($1,$2,'dashboard','system',$3,$4,$5,$6,$7,now())`,
        [mid,id,audience,sealSupport(keys,"ticket_messages.body_ciphertext",mid,text),sequence,randomBytes(32),randomBytes(32)]);
    }
    await db.query(`UPDATE ops.tickets SET status='resolved',resolution_code='reviewed',resolved_at=now(),
      version=version+1 WHERE id=$1`,[id]);
    const visible=await support.readThread(alice,intent,reference);
    expect(visible.messages.map(m=>m.body)).toEqual(["Original","Support reply"]);
    expect(visible.unread).toBe(true);
    await support.acknowledge(alice,intent,reference,first.acknowledgement);
    expect((await support.readThread(alice,intent,reference)).unread).toBe(true);
    await support.acknowledge(alice,intent,reference,visible.acknowledgement);
    expect((await support.readThread(alice,intent,reference)).unread).toBe(false);
    const reply={version:first.version,requestKey:randomUUID(),body:"Appeal",appeal:true};
    const reopened=await support.appendReply(alice,intent,reference,reply);
    expect(reopened.status).toBe("in_review");
    expect(reopened.messages.map(m=>m.body)).toEqual(["Original","Support reply","Appeal"]);
    expect(await support.appendReply(alice,intent,reference,reply)).toEqual(reopened);
    await expect(support.appendReply(alice,intent,reference,{...reply,body:"changed"})).rejects.toMatchObject({status:409});
    await db.query("DELETE FROM public.auth_session WHERE user_id=$1",[alice.userId]);
    await expect(support.submitTicket(alice,intent,input)).rejects.toMatchObject({status:401});
    await expect(support.readThread(alice,intent,reference)).rejects.toMatchObject({status:401});
  });

  it("previews only the original verified requester's retained messages without private note metadata",async()=>{
    const firstContext=await support.context(bob,"dashboard");
    const nextContext=await support.context(bob,"dashboard");
    const guestContext=await support.context(guest,"contact");
    const first=await support.submitTicket(bob,firstContext.intent,{...input,requestKey:randomUUID(),body:"First message"});
    const second=await support.submitTicket(bob,nextContext.intent,{...input,requestKey:randomUUID(),body:"Second message"});
    const unrelated=await support.submitTicket(guest,guestContext.intent,{
      ...input,requestKey:randomUUID(),email:bob.userId+"@example.invalid",body:"Separate guest message",
    });
    const preview=(cursor?:string)=>support.previewConversation(bob,firstContext.intent,cursor);
    const before=await preview();
    expect(before).toMatchObject({next:null,unread:false,more:false,coverage:"complete"});
    expect(before.tickets.map(ticket=>ticket.reference).sort()).toEqual([first.reference,second.reference].sort());
    expect(before.items.map(item=>item.body).sort()).toEqual(["First message","Second message"]);
    const {rows:[ticket]}=await db.query<{id:string}>("SELECT id FROM ops.tickets WHERE reference=$1",[first.reference]);
    const messageId=randomUUID();
    await db.query(`INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,audience,body_ciphertext,
      requester_sequence,dedupe_digest,payload_digest,received_at)
      VALUES ($1,$2,'dashboard','system','internal',$3,NULL,$4,$5,clock_timestamp())`,
      [messageId,ticket.id,sealSupport(keys,"ticket_messages.body_ciphertext",messageId,"Private staff note"),randomBytes(32),randomBytes(32)]);
    await db.query("UPDATE ops.tickets SET version=version+1,updated_at=clock_timestamp() WHERE id=$1",[ticket.id]);
    expect(await preview()).toEqual(before);
    const firstMessage=before.items.find(item=>item.ticketReference===first.reference);
    expect(firstMessage).toBeDefined();
    await db.query("UPDATE ops.ticket_messages SET body_ciphertext=NULL,redacted_at=clock_timestamp() WHERE id=$1",[firstMessage?.id]);
    expect((await preview()).items.find(item=>item.id===firstMessage?.id)).toMatchObject({body:null});
    let visible=await support.readThread(bob,firstContext.intent,second.reference);
    for(let index=0;index<24;index++){
      visible=await support.appendReply(bob,firstContext.intent,second.reference,{
        version:visible.version,requestKey:randomUUID(),body:"Public follow-up "+index,
      });
    }
    const bounded=await preview();
    expect(bounded).toMatchObject({next:expect.any(String),more:true,coverage:"complete"});
    const cursor=bounded.next!;
    let older=await preview(cursor);
    expect(older).toMatchObject({next:null,more:false,items:[{id:firstMessage?.id,body:null}]});
    expect(bounded.items.some(message=>message.id===firstMessage?.id)).toBe(false);
    expect(bounded.items).toHaveLength(25);
    const {rows:[oldest]}=await db.query<{id:string}>(`SELECT m.id FROM ops.ticket_messages m
      JOIN ops.ticket_contacts c ON c.ticket_id=m.ticket_id
      WHERE c.auth_user_id=$1 AND m.audience='requester' ORDER BY m.received_at,m.id LIMIT 1`,[bob.userId]);
    await db.query("DELETE FROM ops.support_conversation_message_refs WHERE message_id=$1 AND lane='requester'",[oldest.id]);
    expect(await preview()).toEqual({...bounded,next:null,more:false,coverage:"partial"});
    older=await preview(cursor);
    expect(older).toMatchObject({items:[],next:null,more:false,coverage:"partial"});
    await db.query("DELETE FROM ops.ticket_contacts WHERE auth_user_id=$1",[bob.userId]);
    expect(await preview()).toEqual({items:[],tickets:[],next:null,unread:false,more:false,coverage:"complete"});
    await expect(preview(cursor)).rejects.toMatchObject({status:404});
    const renewed=await support.context(bob,"dashboard");
    const newTicket=await support.submitTicket(bob,renewed.intent,{...input,requestKey:randomUUID(),body:"New conversation"});
    expect((await preview()).items).toMatchObject([{ticketReference:newTicket.reference,body:"New conversation"}]);
    await expect(preview(cursor)).rejects.toMatchObject({status:404});
    expect((await db.query("SELECT 1 FROM ops.tickets t JOIN ops.ticket_contacts c ON c.ticket_id=t.id WHERE t.reference=$1",[unrelated.reference])).rowCount).toBe(1);
    const query="SELECT ops.requester_support($1,$2,$3,'conversation',$4,'{}'::jsonb) AS result";
    const digest=createHash("sha256").update(bob.sessionToken).digest("hex");
    const forged=await requester.query(query,["test",alice.userId,digest,randomUUID()]);
    expect(forged.rows[0].result).toEqual({error:"signed_out"});
    const disabled=await requester.query(query,["production",bob.userId,digest,randomUUID()]);
    expect(disabled.rows[0].result).toEqual({error:"missing"});
    await db.query("DELETE FROM public.auth_session WHERE user_id=$1",[bob.userId]);
    await expect(preview()).rejects.toMatchObject({status:401});
  });
});
