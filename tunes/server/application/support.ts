import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { RESERVED_HANDLES } from "../../shared/explorersReservedHandles";
import type {
  ChatReceipt, SupportChat, SupportChatSync, RequesterConversationPreview, RequesterNotices, RequesterTickets, SupportContext, TicketReceipt, TicketSummary, TicketThread,
} from "../../shared/admin/support";
import { requesterChatDelivery, requesterChatPage, revealChatMessages } from "./supportChat";
import { openSupport, sealSupport, type SupportKeys } from "./supportCrypto";

type Source = "contact" | "dashboard";
export type SupportCaller = {userId:string;sessionToken:string} | {guest:string};
export type SupportOptions = {
  pool: { query(sql:string,parameters:unknown[]):Promise<{rows:{result:unknown}[]}> };
  origin:string;
  keys:SupportKeys;
  bindingKey:string;
  inbox:boolean;
  intake:boolean;
  realtime?:true;
};
export class SupportError extends Error {
  constructor(readonly status:number) { super("Support request unavailable"); }
}
function fail(status:number):never { throw new SupportError(status); }
function bounded(max:number) {
  return z.string().trim().min(1).refine(value=>Array.from(value).length<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
}
const topic=z.enum(["account_access","broken_link_or_qr","incorrect_content","harmful_content",
  "technical","appeal","privacy","verification","complaint","feedback","feature_request","other"]);
const ticket=z.strictObject({
  requestKey:z.uuid(),topic,subject:bounded(100).refine(s=>!/[\r\n]/.test(s)),body:bounded(2000),
  link:z.string().trim().min(1).max(2048).optional(),sensitive:z.boolean().default(false),
  name:bounded(100).optional(),email:z.string().trim().max(254).pipe(z.email()).optional(),
});
const reply=z.strictObject({requestKey:z.uuid(),body:bounded(2000),version:z.number().int().positive(),appeal:z.boolean().default(false)});
const reserved:ReadonlySet<string>=new Set(RESERVED_HANDLES);

function cleanLink(raw:string,origin:string) {
  if(z.uuid().safeParse(raw).success)return raw;
  if(!/^(?:https?:\/\/|\/(?!\/))/i.test(raw)||/[\\\s]/.test(raw)||/%|\/\.{1,2}(?:\/|$)/.test(raw.split(/[?#]/)[0]))fail(422);
  let url:URL;
  try{url=new URL(raw,origin);}catch{return fail(422);}
  const route=url.pathname.match(/^\/([a-z][a-z0-9-]{2,29})(?:\/(places|guides|movies|books|games|apps|products|people)(?:\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/map)?)?)?\/?$/i);
  if(!route||reserved.has(route[1].toLowerCase())||route[4]&&route[2]!=="places"||
    url.username||url.password||url.origin!==origin)fail(422);
  return url.origin+url.pathname;
}

export function validateTicket(raw:unknown,origin:string,signedIn:boolean) {
  const result=ticket.safeParse(raw);
  if(!result.success)fail(422);
  const value=result.data;
  if(signedIn ? value.email!==undefined||value.name!==undefined : !value.email)fail(422);
  return {...value,link:value.link&&cleanLink(value.link,origin)};
}

type EncodedSummary = TicketSummary & {id:string};
type EncodedThread = EncodedSummary & {
  messages:(TicketThread["messages"][number]&{id:string})[];
  next:string|null;
};
const page=z.string().regex(/^[1-9]\d{0,7}$/).optional();

const noticePage=z.strictObject({
  items:z.array(z.strictObject({
    id:z.uuid(),type:z.enum(["profile","list","guide","recommendation"]),
    notice:z.literal("under_review"),imposedAt:z.iso.datetime({offset:true}),
  })),
  more:z.boolean(),
});

const encodedSupportText = z.string().regex(/^(?:[a-f0-9]{2})+$/).nullable();
const previewTimestamp = z.iso.datetime({offset:true});
const conversationBoundary = z.strictObject({
  scope:z.uuid(),before:z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value=>value.length<19||value<="9223372036854775807"),
});
const cursorToken = /^v1\.[0-9A-Za-z_-]{80}$/;
const cursorLifetimeMs = 15 * 60_000;
const deliveryLifetimeMs = 24 * 60 * 60_000;
const conversationPreview = z.strictObject({
  items:z.array(z.strictObject({
    id:z.uuid(),ticketReference:z.uuid(),sender:z.enum(["requester","founder","system"]),
    sequence:z.number().int().positive(),at:previewTimestamp,body:encodedSupportText,
  })).max(25),
  tickets:z.array(z.strictObject({
    id:z.uuid(),reference:z.uuid(),subject:encodedSupportText,status:z.enum(["new","in_review","waiting","resolved"]),
    updatedAt:previewTimestamp,unread:z.boolean(),version:z.number().int().positive(),
  })).max(20),
  next:conversationBoundary.nullable(),unread:z.boolean(),more:z.boolean(),coverage:z.enum(["complete","partial"]),
});

export function createSupport(options:SupportOptions) {
  const testRequesterReads=options.inbox&&options.keys.environment==="test"&&process.env.NODE_ENV==="test";
  const {keys,origin,pool}=options;
  if(!/^[a-f0-9]{64}$/.test(options.bindingKey)||Object.values(keys.encryption).includes(options.bindingKey)||
    !/^[a-f0-9]{64}$/.test(keys.encryption[keys.encryptionVersion]??"")||new URL(origin).origin!==origin) {
    throw new Error("Invalid support settings");
  }
  const secret=Buffer.from(options.bindingKey,"hex");
  const mac=(...fields:unknown[])=>createHmac("sha256",secret).update(JSON.stringify(["support/v1",keys.environment,origin,...fields])).digest("hex");
  const identity=(caller:SupportCaller)=>"userId" in caller ? ["user",caller.userId] : ["guest",caller.guest];
  const binding=(caller:SupportCaller)=>mac("session",identity(caller),"userId" in caller ? caller.sessionToken : "");
  const cursorKey=Buffer.from(mac("conversation-before-key/v1"),"hex");
  const deliveryKey=Buffer.from(mac("requester-chat-after-key/v1"),"hex");
  const cursorAad=(caller:SupportCaller)=>Buffer.from(JSON.stringify(["support/conversation/before/v1",binding(caller)]));
  const deliveryAad=(caller:SupportCaller)=>Buffer.from(JSON.stringify(["support/requester-chat/after/v1",binding(caller)]));
  function sealDeliveryCursor(caller:SupportCaller,position:string) {
    const plaintext=Buffer.alloc(16);
    plaintext.writeBigInt64BE(BigInt(position));
    plaintext.writeBigInt64BE(BigInt(Date.now()+deliveryLifetimeMs),8);
    const nonce=randomBytes(12);
    const cipher=createCipheriv("aes-256-gcm",deliveryKey,nonce);
    cipher.setAAD(deliveryAad(caller));
    return "v1."+Buffer.concat([nonce,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()]).toString("base64url");
  }
  function readDeliveryCursor(caller:SupportCaller,cursor:string) {
    if(!/^v1\.[A-Za-z0-9_-]{59}$/.test(cursor))fail(422);
    const packed=Buffer.from(cursor.slice(3),"base64url");
    if(packed.toString("base64url")!==cursor.slice(3))fail(422);
    try {
      const decipher=createDecipheriv("aes-256-gcm",deliveryKey,packed.subarray(0,12));
      decipher.setAAD(deliveryAad(caller));
      decipher.setAuthTag(packed.subarray(28));
      const plaintext=Buffer.concat([decipher.update(packed.subarray(12,28)),decipher.final()]);
      return plaintext.readBigInt64BE(8)>BigInt(Date.now()) ? plaintext.readBigInt64BE().toString() : undefined;
    }catch{return fail(422);}
  }
  function sealCursor(caller:SupportCaller,boundary:z.infer<typeof conversationBoundary>) {
    const plaintext=Buffer.alloc(32);
    Buffer.from(boundary.scope.replaceAll("-",""),"hex").copy(plaintext);
    plaintext.writeBigInt64BE(BigInt(boundary.before),16);
    plaintext.writeBigInt64BE(BigInt(Date.now()+cursorLifetimeMs),24);
    const nonce=randomBytes(12);
    const cipher=createCipheriv("aes-256-gcm",cursorKey,nonce);
    cipher.setAAD(cursorAad(caller));
    const encrypted=Buffer.concat([cipher.update(plaintext),cipher.final()]);
    return "v1."+Buffer.concat([nonce,encrypted,cipher.getAuthTag()]).toString("base64url");
  }
  function readCursor(caller:SupportCaller,cursor:string):z.infer<typeof conversationBoundary> {
    if(!cursorToken.test(cursor))fail(422);
    const packed=Buffer.from(cursor.slice(3),"base64url");
    try {
      const decipher=createDecipheriv("aes-256-gcm",cursorKey,packed.subarray(0,12));
      decipher.setAAD(cursorAad(caller));
      decipher.setAuthTag(packed.subarray(44));
      const plaintext=Buffer.concat([decipher.update(packed.subarray(12,44)),decipher.final()]);
      const scope=plaintext.subarray(0,16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
      const boundary=conversationBoundary.safeParse({scope,before:plaintext.readBigInt64BE(16).toString()});
      if(boundary.success&&plaintext.readBigInt64BE(24)>BigInt(Date.now()))return boundary.data;
    } catch {
      // Malformed, foreign and modified tokens all fail with the same response.
    }
    return fail(422);
  }
  const same=(actual:string,expected:string)=>/^[a-f0-9]{64}$/.test(actual)&&timingSafeEqual(Buffer.from(actual,"hex"),Buffer.from(expected,"hex"));
  const open=(field:Parameters<typeof openSupport>[1],id:string,hex:string|null)=>
    hex===null?null:openSupport(keys,field,id,Buffer.from(hex,"hex"));

  async function command<T>(caller:SupportCaller,op:string,data:object,chat=false):Promise<T>{
    if(!options.inbox)fail(503);
    const user="userId" in caller?caller.userId:null;
    const session="sessionToken" in caller ? createHash("sha256").update(caller.sessionToken).digest("hex"):null;
    const {rows}=await pool.query(
      chat
        ? "SELECT ops.requester_chat($1,$2,$3,$4,$5,$6::jsonb) AS result WHERE current_user='ops_support_login' AND current_user=session_user"
        : "SELECT ops.requester_support($1,$2,$3,$4,$5,$6::jsonb) AS result WHERE current_user='ops_support_login' AND current_user=session_user",
      [keys.environment,user,session,op,randomUUID(),JSON.stringify(data)]).catch((error:unknown)=>{
        if((error as {code?:string})?.code==="28000")fail(401);
        throw error;
      });
    const result=rows[0]?.result as T & {error?:string};
    if(!result)fail(503);
    switch(result.error){
      case "missing":fail(404);
      case "invalid":fail(422);
      case "signed_out":fail(401);
      case "conflict":fail(409);
      case undefined:return result;
      default:fail(503);
    }
  }
  function parseIntent(caller:SupportCaller,intent:string,allowExpired=false):{source:Source;expires:number}{
    const parts=/^(dashboard|contact)\.(\d{13})\.([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(intent);
    if(!parts)fail(401);
    const [,source,expiry,nonce,signature]=parts;
    if(!same(signature,mac("intent",binding(caller),source,expiry,nonce)))fail(401);
    if(!allowExpired && Number(expiry)<=Date.now())fail(401);
    return {source:source==="dashboard"?"dashboard":"contact",expires:Number(expiry)};
  }
  function authorized(caller:SupportCaller,intent:string,reference?:string,cursor?:string) {
    if(!("userId" in caller))fail(404);
    parseIntent(caller,intent);
    if(reference!==undefined&&!z.uuid().safeParse(reference).success)fail(404);
    if(!page.safeParse(cursor).success)fail(422);
  }
  function issueContext(caller:SupportCaller,source:Source):SupportContext {
    const signedIn="userId" in caller;
    const expiry=String(Date.now()+cursorLifetimeMs), nonce=randomBytes(24).toString("hex");
    const intent=[source,expiry,nonce,mac("intent",binding(caller),source,expiry,nonce)].join(".");
    return {signedIn,intent,expiresAt:new Date(Number(expiry)).toISOString(),intake:options.intake,
      ...(signedIn&&testRequesterReads?{notices:true as const,chat:true as const,...(options.realtime?{realtime:true as const}:{})}:{})};
  }
  function summary(row:EncodedSummary):TicketSummary{
    return {reference:row.reference,subject:open("tickets.subject_ciphertext",row.id,row.subject),
      status:row.status,updatedAt:row.updatedAt,unread:row.unread,version:row.version};
  }
  function thread(row:EncodedThread,caller:SupportCaller):TicketThread{
    const messages=row.messages.map(m=>({sender:m.sender,sequence:m.sequence,at:m.at,
      body:open("ticket_messages.body_ciphertext",m.id,m.body)}));
    const last=messages.at(-1)?.sequence;
    return {...summary(row),messages,next:row.next,
      acknowledgement:last?last+"."+mac("ack",binding(caller),row.reference,last):""};
  }
  return {
    noticesEnabled:testRequesterReads,
    conversationPreviewEnabled:testRequesterReads,
    chatEnabled:testRequesterReads,
    async context(caller:SupportCaller,source:Source):Promise<SupportContext>{
      if(!options.inbox)fail(503);
      const signedIn="userId" in caller;
      if(!signedIn&&source!=="contact")fail(401);
      if(signedIn)await command(caller,"context",{});
      return issueContext(caller,source);
    },
    async submitTicket(caller:SupportCaller,intent:string,input:unknown):Promise<TicketReceipt>{
      if(!options.intake)fail(503);
      // The database resolves matching receipts before checking expiry on new deliveries.
      const {source,expires}=parseIntent(caller,intent,true);
      const data=validateTicket(input,origin,"userId" in caller);
      const actor=mac("submission",identity(caller),source);
      const ticketId=randomUUID(), messageId=randomUUID();
      const body=data.link?data.body+"\n\nRelated link or reference\n"+data.link:data.body;
      const priority=data.sensitive||/\b(?:account takeover|hacked|exposed (?:private|personal) information)\b/i.test(data.subject+" "+data.body)?"urgent":"routine";
      return command(caller,"submit",{
        actor,source,expires,ticketId,messageId,priority,requestKey:data.requestKey,topic:data.topic,
        intent:mac("opening",intent),dedupe:mac("key",actor,data.requestKey),payload:mac("payload",actor,intent,data),
        body:sealSupport(keys,"ticket_messages.body_ciphertext",messageId,body).toString("hex"),
        subject:sealSupport(keys,"tickets.subject_ciphertext",ticketId,data.subject).toString("hex"),
        name:data.name&&sealSupport(keys,"ticket_contacts.guest_name_ciphertext",ticketId,data.name).toString("hex"),
        email:data.email&&sealSupport(keys,"ticket_contacts.reply_address_ciphertext",ticketId,data.email).toString("hex"),
      });
    },
    async readChat(caller:SupportCaller,intent:string):Promise<SupportChat>{
      if(!testRequesterReads)fail(404);
      authorized(caller,intent);
      const data=requesterChatPage.safeParse(await command(caller,"read",{},true));
      if(!data.success)fail(503);
      return {...data.data,messages:revealChatMessages(keys,data.data.messages)};
    },
    async probeChat(caller:Extract<SupportCaller,{userId:string}>,intent:string,after?:string):Promise<string>{
      if(!testRequesterReads||!options.realtime)fail(404);
      authorized(caller,intent);
      const result=requesterChatDelivery.safeParse(await command(caller,"sync",{after},true));
      if(!result.success)fail(503);
      return result.data.position;
    },
    async syncChat(caller:SupportCaller,intent:string,cursor?:string):Promise<SupportChatSync>{
      if(!testRequesterReads||!("userId" in caller))fail(404);
      // A same-session cursor allows intent renewal after a disconnect. The database still verifies live authority.
      const {source,expires}=parseIntent(caller,intent,cursor!==undefined);
      if(expires<=Date.now()-deliveryLifetimeMs)fail(401);
      const after=cursor===undefined?undefined:readDeliveryCursor(caller,cursor);
      const result=requesterChatDelivery.safeParse(await command(caller,"sync",{after},true));
      if(!result.success)fail(503);
      const {position,messages,...page}=result.data;
      return {...page,messages:revealChatMessages(keys,messages),
        cursor:cursor&&position===after&&!page.snapshot?cursor:sealDeliveryCursor(caller,position),
        ...(expires-Date.now()<180_000?{context:issueContext(caller,source)}:{})};
    },
    async sendChat(caller:SupportCaller,intent:string,input:unknown):Promise<ChatReceipt>{
      if(!testRequesterReads)fail(404);
      authorized(caller,intent);
      const data=z.strictObject({key:z.uuid(),body:bounded(2000)}).safeParse(input);
      if(!data.success)fail(422);
      const envelopeId=randomUUID();
      return command(caller,"message",{
        key:data.data.key,envelopeId,digest:mac("chat-message",identity(caller),data.data),
        body:sealSupport(keys,"support_chat_messages.body_ciphertext",envelopeId,data.data.body).toString("hex"),
      },true);
    },
    async listNotices(caller:SupportCaller,intent:string):Promise<RequesterNotices>{
      if(!testRequesterReads)fail(404);
      authorized(caller,intent);
      const result=noticePage.safeParse(await command(caller,"notices",{}));
      if(!result.success)fail(503);
      return result.data;
    },
    async previewConversation(caller:SupportCaller,intent:string,cursor?:string):Promise<RequesterConversationPreview>{
      if(!testRequesterReads)fail(404);
      authorized(caller,intent);
      const boundary=cursor===undefined ? {} : readCursor(caller,cursor);
      const result=conversationPreview.safeParse(await command(caller,"conversation",boundary));
      if(!result.success)fail(503);
      const {items,tickets,next,...page}=result.data;
      if(page.more!==(next!==null))fail(503);
      const references=new Set(tickets.map(ticket=>ticket.reference));
      if(items.some(message=>!references.has(message.ticketReference)))fail(503);
      return {...page,next:next===null ? null : sealCursor(caller,next),tickets:tickets.map(summary),items:items.map(message=>({
        ...message,body:open("ticket_messages.body_ciphertext",message.id,message.body),
      }))};
    },
    async listTickets(caller:SupportCaller,intent:string,cursor?:string):Promise<RequesterTickets>{
      authorized(caller,intent,undefined,cursor);
      const rows=await command<{items:EncodedSummary[];next:string|null}>(caller,"list",{cursor});
      return {items:rows.items.map(summary),next:rows.next};
    },
    async readThread(caller:SupportCaller,intent:string,reference:string,cursor?:string):Promise<TicketThread>{
      authorized(caller,intent,reference,cursor);
      return thread(await command(caller,"read",{reference,cursor}),caller);
    },
    async acknowledge(caller:SupportCaller,intent:string,reference:string,ack:string){
      authorized(caller,intent,reference);
      const receipt=/^([1-9]\d{0,14})\.([a-f0-9]{64})$/.exec(ack);
      if(!receipt||!same(receipt[2],mac("ack",binding(caller),reference,Number(receipt[1]))))fail(422);
      return command(caller,"ack",{reference,sequence:Number(receipt[1])});
    },
    async appendReply(caller:SupportCaller,intent:string,reference:string,input:unknown):Promise<TicketThread>{
      authorized(caller,intent,reference);
      const parsed=reply.safeParse(input);
      if(!parsed.success)fail(422);
      const data=parsed.data;
      const actor=mac("reply",identity(caller),reference);
      const messageId=randomUUID();
      return thread(await command(caller,"reply",{
        reference,messageId,actor,requestKey:data.requestKey,version:data.version,appeal:data.appeal,
        dedupe:mac("key",actor,data.requestKey),payload:mac("payload",actor,data),
        body:sealSupport(keys,"ticket_messages.body_ciphertext",messageId,data.body).toString("hex"),
      }),caller);
    },
  };
}
