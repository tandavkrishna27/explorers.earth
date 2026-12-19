import { randomUUID,createHash,createHmac } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { openSupport,sealSupport,type SupportKeys } from "../application/supportCrypto";
import { founderChatList, founderChatPage, revealChatMessages } from "../application/supportChat";
import type { ChatReceipt, FounderChat, FounderChatList } from "../../shared/admin/support";
import type { Summary,FounderThread,QueuePage,SupportConversationPreview } from "../../shared/admin/inbox";
import { AdminError,type AdminEndpoint } from "./endpoints";
import { adminAuthority,type AdminContext } from "./context";
import { withAdminTx } from "./db";

const id=z.uuid();
const query=z.strictObject({accountId:id.optional(),userId:z.string().min(1).max(255).optional(),
  cursor:id.nullish(),status:z.enum(["all","open","needs_review","new","in_review","waiting","resolved","appeals"]).default("all")});
const base={version:z.string().regex(/^[1-9][0-9]{0,18}$/),key:id};
const body=z.string().trim().min(1).max(4000);
const chatInput=z.discriminatedUnion("operation",[
  z.strictObject({key:id,operation:z.enum(["message","note"]),body}),
  z.strictObject({key:id,operation:z.enum(["open","close"]),version:z.number().int().positive().max(2147483647)}),
  z.strictObject({key:id,operation:z.literal("correct"),body,messageId:id,version:z.number().int().positive().max(2147483646),
    reason:z.enum(["accuracy","clarity","privacy"])}),
]);
const noteScope=z.strictObject({ticketId:id.optional()});
const noteInput=noteScope.extend({key:id,body});
const createTicketInput=z.strictObject({key:id,topic:z.enum(["account_access","technical","incorrect_content","other"]),
  subject:z.string().trim().min(1).max(160),body});
const storedNotes=z.strictObject({items:z.array(z.strictObject({id,ticketId:id.nullable(),authorId:id,
  at:z.iso.datetime({offset:true}),body:z.string()})).max(25),more:z.boolean()});
const idReceipt=z.strictObject({id});
const updateInput=z.discriminatedUnion("operation",[
  z.strictObject({...base,operation:z.enum(["in_review","acknowledge","reopen","unlink"])}),
  z.strictObject({...base,operation:z.enum(["note","reply"]),body}),
  z.strictObject({...base,operation:z.literal("waiting"),body,nextReviewAt:z.iso.datetime({offset:true}),responsible:z.enum(["founder","requester"])}),
  z.strictObject({...base,operation:z.literal("resolved"),body,resolution:z.enum(["answered","duplicate","no_action","completed"])}),
  z.strictObject({...base,operation:z.literal("link"),primaryId:id}),
]);
function parse<T>(schema:z.ZodType<T>,raw:unknown):T{
  const result=schema.safeParse(raw);
  if(!result.success)throw new AdminError(422,"INVALID_TICKET");
  return result.data;
}

type Card=Omit<Summary,"subject">&{subject:string|null;guestName:string|null;guestAddress:string|null;userId:string|null;accountId:string|null};
type Detail=Card&{related:{id:string;subject:string|null}[];messages:(FounderThread["messages"][number]&{id:string})[]};
export function createInbox(pool:Pool,keys:SupportKeys){
  function reveal(field:Parameters<typeof openSupport>[1],key:string,envelope:string|null) {
    return envelope?openSupport(keys,field,key,Buffer.from(envelope,"hex")):null;
  }
  function title(row:{id:string;subject:string|null}){
    return reveal("tickets.subject_ciphertext",row.id,row.subject)??"Correspondence expired";
  }
  function summary(row:Card):Summary{
    const {guestName,guestAddress,userId,accountId,subject,...rest}=row;
    return {...rest,subject:title(row),name:row.name??reveal("ticket_contacts.guest_name_ciphertext",row.id,guestName),
      email:row.email??reveal("ticket_contacts.reply_address_ciphertext",row.id,guestAddress)};
  }
  async function run<T>(ctx:AdminContext,op:string,ticket:string|null,input:unknown):Promise<T>{
    if(ctx.environment!==keys.environment||ctx.signal.aborted)throw new AdminError(403,"DENIED");
    const params=[...adminAuthority(ctx).parameters,op,ticket,input];
    const result=await pool.query<{value:T&{error?:number}}>(
      "SELECT ops.founder_support($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS value",params)
      .catch((error:{code?:string})=>{
        if(error.code==="28000")throw new AdminError(401,"SESSION_REQUIRED");
        if(["23505","23514","40001","40P01"].includes(error.code??""))throw new AdminError(409,"TICKET_CHANGED");
        throw new AdminError(503,"INBOX_UNAVAILABLE");
      });
    const value=result.rows[0]?.value;
    if(!value||ctx.signal.aborted)throw new AdminError(503,"INBOX_UNAVAILABLE");
    if(value.error)throw new AdminError(value.error,value.error===409?"TICKET_CHANGED":"TICKET_UNAVAILABLE");
    return value;
  }
  async function queue(ctx:AdminContext,raw:unknown):Promise<QueuePage>{
    const page=await run<Omit<QueuePage,"items">&{items:Card[]}>(ctx,"queue",null,parse(query,raw));
    return {...page,items:page.items.map(summary)};
  }
  async function detail(ctx:AdminContext,ticket:string):Promise<FounderThread>{
    const row=await run<Detail>(ctx,"detail",parse(id,ticket),{});
    const {related,messages,...card}=row;
    return {...summary(card),userId:card.userId,accountId:card.accountId,threadCount:related.length+1,
      related:related.map(r=>({id:r.id,subject:title(r)})),
      messages:messages.map(m=>({at:m.at,kind:m.kind,body:reveal("ticket_messages.body_ciphertext",m.id,m.body)}))};
  }
  async function update(ctx:AdminContext,ticket:string,raw:unknown){
    const change=parse(updateInput,raw);
    const digest=createHmac("sha256",Buffer.from(keys.encryption[keys.encryptionVersion],"hex"))
      .update("ops/v1:ticket-change:"+ctx.environment+":"+ticket+":"+JSON.stringify(change)).digest("hex");
    const messageId=randomUUID();
    const {body:plain,...fields}=change as typeof change & {body?:string};
    const cipher=plain?sealSupport(keys,"ticket_messages.body_ciphertext",messageId,plain).toString("hex"):undefined;
    return run<{ok:true}>(ctx,"update",parse(id,ticket),{...fields,messageId,cipher,digest});
  }

  async function preview(ctx:AdminContext,ticket:string,raw:unknown):Promise<SupportConversationPreview> {
    if(ctx.environment!=="test"||keys.environment!=="test") throw new AdminError(404,"TICKET_UNAVAILABLE");
    parse(z.strictObject({}),raw);
    const anchor=parse(id,ticket);
    const result=await withAdminTx(ctx,async tx=>{
      const {rows:[row]}=await tx.query<{value:SupportConversationPreview|{error:404|409}}>(
        "SELECT ops.support_conversation_preview($1,$2,$3,$4,$5,$6,$7,$8) AS value",
        [...adminAuthority(ctx).parameters,anchor]);
      if(!row?.value) throw new AdminError(503,"INBOX_UNAVAILABLE");
      return row.value;
    });
    if("error" in result) throw new AdminError(result.error,"CONVERSATION_PREVIEW_UNAVAILABLE");
    return {...result,
      tickets:result.tickets.map(row=>({...row,subject:reveal("tickets.subject_ciphertext",row.id,row.subject)})),
      messages:result.messages.map(row=>({...row,body:reveal("ticket_messages.body_ciphertext",row.id,row.body)}))};
  }

  async function runChat<T>(ctx:AdminContext,op:string,scope:string|null,input:unknown):Promise<T>{
    if(ctx.environment!=="test"||keys.environment!=="test"||ctx.signal.aborted)throw new AdminError(404,"CHAT_UNAVAILABLE");
    const {rows}=await pool.query<{value:T&{error?:string}}>(
      "SELECT ops.founder_chat($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS value",
      [...adminAuthority(ctx).parameters,op,scope,input]
    ).catch((error:{code?:string})=>{
      if(error.code==="28000")throw new AdminError(401,"SESSION_REQUIRED");
      if(["23505","40001","40P01"].includes(error.code??""))throw new AdminError(409,"CHAT_CHANGED");
      throw new AdminError(503,"CHAT_UNAVAILABLE");
    });
    const result=rows[0]?.value;
    if(!result||ctx.signal.aborted)throw new AdminError(503,"CHAT_UNAVAILABLE");
    if(result.error)throw new AdminError({missing:404,conflict:409,invalid:422}[result.error]??503,"CHAT_UNAVAILABLE");
    return result;
  }
  async function listChats(ctx:AdminContext,raw:unknown):Promise<FounderChatList>{
    const query=parse(z.strictObject({state:z.enum(["open","closed"])}),raw);
    return founderChatList.parse(await runChat(ctx,"list",null,query));
  }
  async function probeChat(ctx:AdminContext,scope:string):Promise<string>{
    const page=founderChatPage.parse(await runChat(ctx,"read",parse(id,scope),{}));
    return createHash("sha256").update(JSON.stringify([page.state,page.version,page.anchor,page.openIssues,
      page.messages.map(({id,version})=>[id,version])])).digest("hex");
  }
  async function readChat(ctx:AdminContext,scope:string,ticket:boolean):Promise<FounderChat>{
    const result=founderChatPage.parse(await runChat(ctx,ticket?"read_ticket":"read",parse(id,scope),{}));
    return {...result,messages:revealChatMessages(keys,result.messages)};
  }
  async function writeChat(ctx:AdminContext,scope:string,raw:unknown,ticket:boolean):Promise<ChatReceipt>{
    const change=parse(chatInput,raw);
    // The digest is over normalized content and independent of the fresh envelope.
    const digest=createHmac("sha256",Buffer.from(keys.encryption[keys.encryptionVersion],"hex"))
      .update("ops/v1:support-chat:"+ctx.environment+":"+JSON.stringify(change)).digest("hex");
    const envelopeId=randomUUID();
    const field=change.operation==="correct"?"support_chat_revisions.body_ciphertext":"support_chat_messages.body_ciphertext";
    const {body:plain,...rest}=change as typeof change & {body?:string};
    return runChat(ctx,ticket?"write_ticket":"write",parse(id,scope),{
      ...rest,digest,envelopeId,body:plain?sealSupport(keys,field,envelopeId,plain).toString("hex"):undefined,
    });
  }

  async function workspace(ctx:AdminContext,operation:string,scope:string,input:unknown):Promise<unknown>{
    if(ctx.environment!=="test"||keys.environment!=="test"||ctx.signal.aborted)throw new AdminError(403,"DENIED");
    const {parameters}=adminAuthority(ctx);
    let result:{value:unknown}|undefined;
    try {
      result=(await pool.query<{value:unknown}>(
        "SELECT ops.founder_inbox_workspace($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS value",
        [...parameters,operation,parse(id,scope),input])).rows[0];
    } catch(error) {
      const code=(error as {code?:string}).code;
      if(code==="28000")throw new AdminError(401,"SESSION_REQUIRED");
      if(code&&["23505","23514","40001","40P01"].includes(code))throw new AdminError(409,"TICKET_CHANGED");
      throw new AdminError(503,"INBOX_UNAVAILABLE");
    }
    if(ctx.signal.aborted||!result)throw new AdminError(503,"INBOX_UNAVAILABLE");
    const rejected=z.object({error:z.union([z.literal(404),z.literal(409),z.literal(422)])}).safeParse(result.value);
    if(rejected.success)throw new AdminError(rejected.data.error,"INBOX_COMMAND_UNAVAILABLE");
    return result.value;
  }
  function workspaceDigest(ctx:AdminContext,op:string,scope:string,input:unknown) {
    return createHmac("sha256",Buffer.from(keys.encryption[keys.encryptionVersion],"hex"))
      .update(JSON.stringify(["ops/v1:inbox-workspace",ctx.environment,op,scope,input])).digest("hex");
  }
  async function readNotes(ctx:AdminContext,scope:string,raw:unknown){
    const out=storedNotes.parse(await workspace(ctx,"read_notes",scope,parse(noteScope,raw)));
    return {...out,items:out.items.map(note=>({...note,body:reveal("support_account_notes.body_ciphertext",note.id,note.body)}))};
  }
  async function writeNote(ctx:AdminContext,scope:string,raw:unknown){
    const input=parse(noteInput,raw), noteId=randomUUID();
    return idReceipt.parse(await workspace(ctx,"write_note",scope,{id:noteId,key:input.key,ticketId:input.ticketId,
      digest:workspaceDigest(ctx,"write_note",scope,input),
      bodyCipher:sealSupport(keys,"support_account_notes.body_ciphertext",noteId,input.body).toString("hex")}));
  }
  async function createTicket(ctx:AdminContext,scope:string,raw:unknown){
    const input=parse(createTicketInput,raw), ticketId=randomUUID(),messageId=randomUUID();
    return idReceipt.parse(await workspace(ctx,"create_ticket",scope,{id:ticketId,messageId,key:input.key,topic:input.topic,
      digest:workspaceDigest(ctx,"create_ticket",scope,input),
      subjectCipher:sealSupport(keys,"tickets.subject_ciphertext",ticketId,input.subject).toString("hex"),
      bodyCipher:sealSupport(keys,"ticket_messages.body_ciphertext",messageId,input.body).toString("hex")}));
  }
  const endpoints:AdminEndpoint[]=[
    {method:"POST",path:"/inbox",handler:queue},
    {method:"GET",path:"/inbox/:id",handler:(ctx,_,p)=>detail(ctx,p.id)},
    {method:"POST",path:"/inbox/:id/update",handler:(ctx,input,p)=>update(ctx,p.id,input)}
  ];
  if(keys.environment==="test")endpoints.push(
    {method:"POST",path:"/inbox/:id/conversation-preview",handler:(ctx,input,p)=>preview(ctx,p.id,input)},
    {method:"POST",path:"/inbox/accounts/:id/notes/read",handler:(ctx,input,p)=>readNotes(ctx,p.id,input)},
    {method:"POST",path:"/inbox/accounts/:id/notes",handler:(ctx,input,p)=>writeNote(ctx,p.id,input)},
    {method:"POST",path:"/inbox/:id/create-ticket",handler:(ctx,input,p)=>createTicket(ctx,p.id,input)},
    {method:"POST",path:"/inbox/conversations/list",handler:listChats},
    {method:"GET",path:"/inbox/conversations/:id",handler:(ctx,_,p)=>readChat(ctx,p.id,false)},
    {method:"POST",path:"/inbox/conversations/:id/commands",handler:(ctx,input,p)=>writeChat(ctx,p.id,input,false)},
    {method:"GET",path:"/inbox/:id/chat",handler:(ctx,_,p)=>readChat(ctx,p.id,true)},
    {method:"POST",path:"/inbox/:id/chat/commands",handler:(ctx,input,p)=>writeChat(ctx,p.id,input,true)},
  );
  return {queue,detail,update,preview,probeChat,endpoints};
}