import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type {
  ChatReceipt, RequesterConversationPreview, RequesterNotices, RequesterTickets, SupportChat, SupportChatSync, TicketSummary, SupportContext, TicketInput, TicketReceipt, TicketThread, TicketTopic,
} from "../../../../tunes/shared/admin/support";
import { mergeSupportTimeline } from "../../lib/supportTimeline";
import useAuthStore from "../../store/store";
import { mergeChatChanges } from "./sync";
import { supportHints } from "../../lib/supportHints";
import { watchSupportChanges } from "../../lib/watchSupportChanges";

export type Props = { source:"contact"|"dashboard"; email:string; related?:string };
const fields:Record<TicketTopic,string> = {
  account_access:"Account access",broken_link_or_qr:"Broken link or QR",incorrect_content:"Incorrect content",
  harmful_content:"Harmful content",technical:"Technical issue",privacy:"Privacy",verification:"Verification",
  complaint:"Complaint",feedback:"Feedback",feature_request:"Feature request",appeal:"Appeal",other:"Other or unsure",
};
const noticeLabels = {profile:"Profile",list:"List",guide:"Guide",recommendation:"Recommendation"};
const statuses = {new:"New",in_review:"In review",waiting:"Waiting",resolved:"Resolved"};
const action = "min-h-11 rounded-xl bg-emerald-900 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60";
const secondary = "min-h-11 rounded-xl border border-stone-300 px-4 py-2 text-sm font-semibold hover:bg-stone-100";
const field = "mt-1 block min-h-11 w-full rounded-lg border border-stone-300 bg-white p-2 text-base text-slate-900";
const label = "block text-sm font-medium";
const api = "/api/explorers/v1/support";
const format = (date:string) => new Date(date).toLocaleString();

function newDraft(link?:string):TicketInput {
  return {subject:"",body:"",topic:"other",requestKey:crypto.randomUUID(),link};
}

class Failure extends Error {
  constructor(readonly status:number,readonly wait:number) { super(); }
}

async function request<T>(path:string,signal:AbortSignal,context?:SupportContext,body?:object):Promise<T>{
  const response=await fetch(api+path,{
    method:body?"POST":"GET",cache:"no-store",credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",
    headers:{...(body?{"Content-Type":"application/json"}:{}),...(context?{"X-Support-Intent":context.intent}:{})},
    body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
  });
  if(!response.ok)throw new Failure(response.status,Number(response.headers.get("retry-after"))||60);
  const data=response.status===204?undefined:await response.json();
  signal.throwIfAborted();
  return data;
}

// Never persist the draft, requester identity, conversation, cursor or
// submission key. Remounting disposes the whole previous session at once.
export function HelpPanel(props:Props) {
  const generation=useAuthStore(state=>state.generation);
  const pendingLogout=useAuthStore(state=>state.logoutError);
  if(pendingLogout)return <a href={"mailto:"+props.email}>{props.email}</a>;
  return <Requester key={generation} {...props}/>;
}

function Requester({source,email,related}:Props) {
  const [context,setContext]=useState<SupportContext>();
  const [notices,setNotices]=useState<RequesterNotices|null>();
  const description=useRef<HTMLTextAreaElement>(null);
  const [draft,setDraft]=useState(()=>newDraft(related));
  const [chat,setChat]=useState<{current:SupportChat; history?:RequesterConversationPreview|null}>();
  const [chatVisible,showChat]=useState(false);
  const [target,setTarget]=useState<TicketSummary>();
  const [chatDrafts,saveChatDrafts]=useState<Record<string,string>>({});
  const [chatAttempt,setChatAttempt]=useState<{key:string;body:string;target?:TicketSummary;appeal:boolean}>();
  const [appeal,setAppeal]=useState(false);
  const draftName=target?.reference??"general";
  const [page,setPage]=useState<RequesterTickets>();
  const [thread,setThread]=useState<TicketThread>();
  const [receipt,setReceipt]=useState<TicketReceipt>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [copied,setCopied]=useState(false);
  const [reply,setReply]=useState({body:"",appeal:false,requestKey:crypto.randomUUID()});
  const controller=useRef<AbortController|null>(null);
  const background=useRef<AbortController|null>(null);
  const chatCursor=useRef<string>(undefined);
  const [syncDelayed,setSyncDelayed]=useState(false);
  const generation=useAuthStore(state=>state.generation);

  function clearRequester(){
    setContext(undefined);setNotices(undefined);setPage(undefined);setThread(undefined);setReceipt(undefined);
    setReply({body:"",appeal:false,requestKey:crypto.randomUUID()});
    setDraft(newDraft());
    chatCursor.current=undefined;
    setChat(undefined);showChat(false);setTarget(undefined);saveChatDrafts({});setChatAttempt(undefined);setAppeal(false);
    setError("Your session changed. Retry to start a new form.");
  }

  async function run(work:(signal:AbortSignal)=>Promise<void>) {
    controller.current?.abort();
    background.current?.abort();
    const task=new AbortController();
    controller.current=task;
    setBusy(true);setError("");
    try { await work(task.signal); }
    catch(reason) {
      if(task.signal.aborted)return;
      const problem=reason instanceof Failure?reason:undefined;
      if(problem?.status===401||problem?.status===403){
        clearRequester();
      }else if(problem?.status===429)setError("Please retry in "+problem.wait+" seconds.");
      else if(problem?.status===409)setError("This request changed. Check My tickets or contact us by email before trying again.");
      else if(problem?.status===422)setError("Check the entered fields and Explorers link, then retry.");
      else if(problem?.status===404)setError("That conversation is unavailable.");
      else setError("Support is unavailable. Retry or contact us by email.");
    } finally {
      if(!task.signal.aborted)setBusy(false);
    }
  }

  function start(){
    showChat(false);
    void run(async signal=>{
      const next=await request<SupportContext>("/context",signal,undefined,{source});
      setNotices(undefined);setContext(next);setReceipt(undefined);setCopied(false);setThread(undefined);setPage(undefined);
    });
  }
  useEffect(()=>{
    start();
    const unsubscribe=useAuthStore.subscribe(state=>{
      if(state.generation!==generation||state.logoutError){
        controller.current?.abort();background.current?.abort();
      }
    });
    return ()=>{unsubscribe();controller.current?.abort();};
  },[generation,source]);

  useEffect(()=>{
    if(!context?.signedIn||!context.notices)return;
    const current=new AbortController();
    void request<RequesterNotices>("/notices",current.signal,context).then(result=>{
      if(!current.signal.aborted)setNotices(result);
    }).catch(()=>{if(!current.signal.aborted)setNotices(null);});
    return ()=>current.abort();
  },[context]);

  useEffect(()=>{
    if(!thread?.acknowledgement||!thread.unread||!context)return;
    const current=new AbortController();
    void request("/tickets/"+thread.reference+"/ack",current.signal,context,
      {acknowledgement:thread.acknowledgement}).catch(()=>undefined);
    return ()=>current.abort();
  },[thread,context]);

  async function loadChat(signal:AbortSignal,credential=context) {
    if(!credential?.chat)return;
    const cursor=chatCursor.current;
    const next=await request<SupportChatSync>(cursor?"/chat/sync?cursor="+encodeURIComponent(cursor):"/chat/sync",signal,credential)
      .catch(reason=>{
        if(reason instanceof Failure&&reason.status===404)throw new Failure(401,0);
        throw reason;
      });
    const activeContext=next.context??credential;
    let history:RequesterConversationPreview|null|undefined;
    try {
      if(!next.pending)history=await request<RequesterConversationPreview>("/conversation",signal,activeContext);
    } catch(reason) {
      if(reason instanceof Failure&&reason.status===409)history=null;
      else throw reason;
    } finally {
      signal.throwIfAborted();
      chatCursor.current=next.cursor;
      setChat(previous=>({current:mergeChatChanges(previous?.current,next),history}));
      if(next.context)setContext(next.context);
    }
    setSyncDelayed(false);
    return {pending:next.pending,context:activeContext};
  }

  useEffect(()=>{
    if(!chatVisible||!context?.chat||busy)return;
    return watchSupportChanges(async signal=>{
      try {
        return (await loadChat(signal))?.pending??false;
      } catch(reason) {
        if(signal.aborted)return false;
        if(reason instanceof Failure&&[401,403,404].includes(reason.status)){
          clearRequester();
          return false;
        }
        setSyncDelayed(true);
        throw reason;
      }
    },background,reason=>reason instanceof Failure&&reason.status===429?reason.wait:0,
      context.realtime?supportHints(api+"/realtime",{intent:context.intent}):undefined);
  },[chatVisible,context,busy]);

  function openChat(){
    if(busy)return;
    showChat(true);setThread(undefined);setPage(undefined);setReceipt(undefined);
    void run(async signal=>{await loadChat(signal);});
  }

  function olderChat(){
    if(!context||busy||!chat?.history?.next)return;
    const {history}=chat;
    void run(async signal=>{
      let older:RequesterConversationPreview;
      try {
        older=await request<RequesterConversationPreview>("/conversation?cursor="+encodeURIComponent(history.next!),signal,context);
      } catch(reason) {
        if(!(reason instanceof Failure)||reason.status!==422)throw reason;
        setChat(previous=>previous&&({...previous,history:undefined}));
        const first=await request<RequesterConversationPreview>("/conversation",signal,context);
        setChat(previous=>previous&&({...previous,history:first}));
        return;
      }
      const retained=new Set(older.tickets.map(ticket=>ticket.reference));
      const messages=new Map([...older.items,...history.items.filter(item=>retained.has(item.ticketReference))]
        .map(item=>[item.id,item]));
      setChat(previous=>previous&&({...previous,history:{...older,items:[...messages.values()]}}));
    });
  }

  function sendChat(event:FormEvent) {
    event.preventDefault();
    if(!context?.chat||busy)return;
    const text=chatDrafts[draftName]?.trim();
    const attempt=chatAttempt??(text?{key:crypto.randomUUID(),body:text,target,appeal}:undefined);
    if(!attempt)return;
    setChatAttempt(attempt);
    void run(async signal=>{
      const {key,body,target,appeal}=attempt;
      const credential=Date.parse(context.expiresAt)<=Date.now()
        ? (await loadChat(signal,context))?.context??context
        : context;
      try {
        if(target)await request<TicketThread>("/tickets/"+target.reference+"/messages",signal,credential,
          {requestKey:key,body,version:target.version,appeal});
        else await request<ChatReceipt>("/chat",signal,credential,{key,body});
      } catch(reason) {
        if(reason instanceof Failure&&[404,409,422].includes(reason.status)){
          setChatAttempt(undefined);
          if(reason.status===409)await loadChat(signal,credential);
        }
        throw reason;
      }
      setChatAttempt(undefined);
      saveChatDrafts(previous=>({...previous,[target?.reference??"general"]:""}));
      setTarget(undefined);setAppeal(false);
      await loadChat(signal,credential);
    });
  }

  function send(event:FormEvent) {
    event.preventDefault();
    if(!context||busy)return;
    const data={...draft,link:draft.link?.trim()||undefined,name:draft.name?.trim()||undefined};
    void run(async signal=>{
      const result=await request<TicketReceipt>("/tickets",signal,context,data);
      setReceipt(result);setDraft(newDraft());
    });
  }

  function tickets(cursor?:string|null) {
    void run(async signal=>{
      const next=await request<RequesterTickets>("/tickets"+(cursor?"?cursor="+encodeURIComponent(cursor):""),signal,context);
      showChat(false);setThread(undefined);setPage(next);setReceipt(undefined);
    });
  }
  function view(reference:string,cursor?:string|null) {
    void run(async signal=>{
      const result=await request<TicketThread>("/tickets/"+reference+(cursor?"?cursor="+encodeURIComponent(cursor):""),signal,context);
      showChat(false);
      if(!cursor)setReply({body:"",appeal:false,requestKey:crypto.randomUUID()});
      setThread(cursor&&thread?{...thread,next:result.next,messages:[...result.messages,...thread.messages]}:result);
    });
  }
  function respond(event:FormEvent) {
    event.preventDefault();
    if(!context||!thread||busy)return;
    void run(async signal=>{
      const next=await request<TicketThread>("/tickets/"+thread.reference+"/messages",signal,context,{...reply,version:thread.version});
      setThread(next);setReply({body:"",appeal:false,requestKey:crypto.randomUUID()});
    });
  }

  const timeline=mergeSupportTimeline(
    (chat?.history?.items??[]).map(item=>({id:item.id,at:item.at,body:item.body,
      sender:item.sender,ticket:item.ticketReference,edited:false})),
    (chat?.current.messages??[]).map(item=>({id:item.id,at:item.at,body:item.body,
      sender:item.kind==="requester"?"requester":"founder",ticket:null,edited:item.edited})),
  );

  const inlineTickets=chat?.history?.tickets??[];
  const sources=new Map(inlineTickets.map(ticket=>[ticket.reference,ticket]));
  const firstMessages=new Map<string,string>();
  for(const entry of timeline){
    if(entry.ticket&&!firstMessages.has(entry.ticket))firstMessages.set(entry.ticket,entry.id);
  }
  function ticketCard(ticket:TicketSummary) {
    return <article className="space-y-2 rounded-lg border border-stone-300 p-3">
      <div className="flex justify-between gap-2">
        <strong>{ticket.subject??"Subject no longer available"}</strong>
        <span>{statuses[ticket.status]}</span>
      </div>
      <p className="font-mono text-xs">{ticket.reference}</p>
      <div className="flex flex-wrap gap-2">
        <button className={secondary} type="button" disabled={busy||!!chatAttempt}
          onClick={()=>{setTarget(ticket);setAppeal(false);}}>
          Reply to {ticket.subject??"ticket"}
        </button>
        <button className={secondary} type="button" disabled={busy}
          onClick={()=>view(ticket.reference)}>Open ticket</button>
      </div>
    </article>;
  }
  const staleTarget=target&&sources.get(target.reference)?.version!==target.version;

  return <div className="space-y-4 text-left text-slate-900 [overflow-wrap:anywhere]" aria-busy={busy}>
    {context?.signedIn&&<div className="flex flex-wrap gap-2">
      {context.intake&&<button className={secondary} type="button" onClick={start} disabled={busy||(!chatVisible&&!page&&!thread&&!receipt)}>New ticket</button>}
      {context.chat&&<button className={secondary} type="button" onClick={openChat} disabled={busy}>Support chat</button>}
      <button className={secondary} type="button" onClick={()=>tickets()} disabled={busy}>My tickets</button>
    </div>}
    {context?.signedIn&&context.notices&&!chatVisible&&!page&&!thread&&!receipt&&(notices===null
      ? <p className="text-sm">We could not load account notices. You can still contact support.</p>
      : notices&&notices.items.length>0&&<section aria-label="Account notices" className="space-y-3 rounded-xl bg-stone-50 p-4">
        <h3 className="font-semibold">Account notices</h3>
        <p className="text-sm">These items are hidden from public view during review.</p>
        {notices.items.map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm">
            <strong>{noticeLabels[item.type]} under review</strong>
            <time className="block text-stone-600" dateTime={item.imposedAt}>{format(item.imposedAt)}</time>
          </div>
          {context.intake?<button type="button" className={secondary} disabled={busy} onClick={()=>{
            setDraft(current=>({...current,topic:"appeal",subject:current.subject.trim()?current.subject:"Review my "+item.type,
              link:item.id,requestKey:crypto.randomUUID()}));
            description.current?.focus();
          }}>Request a review</button>:<p className="text-sm">Contact support by email with reference {item.id}.</p>}
        </div>)}
        {notices.more&&<p className="text-sm">More items are under review. Contact support for details.</p>}
      </section>)}
    {error&&<p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{error}</p>}
    {!context&&error&&<button className={secondary} type="button" onClick={start}>Retry</button>}
    {busy&&<p role="status" className="text-sm">Please wait…</p>}
    {context&&chatVisible?<section aria-label="Support chat" className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Support chat</h3>
        <button type="button" className={secondary} disabled={busy} onClick={()=>void run(async signal=>{await loadChat(signal);})}>Refresh chat</button>
      </div>
      {syncDelayed&&<p role="status" className="text-sm">Chat updates paused. Retrying when connected.</p>}
      {chat&&<>
        <p className="text-sm">{chat.current.state==="closed"?"Chat closed. Sending a message reopens it.":"Chat open"}</p>
        {chat.history===null&&<p>Some tickets are unavailable here. Use My tickets to open them.</p>}
        {chat.history?.coverage==="partial"&&<p>Some ticket history is unavailable in chat. Open a ticket to review it.</p>}
        {chat.current.more&&<p>Showing recent general messages.</p>}
        {chat.history?.next&&<button type="button" className={secondary} disabled={busy} onClick={olderChat}>Earlier ticket messages</button>}
        {!timeline.length&&!inlineTickets.length&&<p>No messages yet.</p>}
        <ol className="space-y-3">{timeline.map(entry=>{
          const ticket=entry.ticket?sources.get(entry.ticket):undefined;
          return <li className="space-y-2" key={entry.id}>
            {ticket&&firstMessages.get(ticket.reference)===entry.id&&ticketCard(ticket)}
            <article className="rounded-xl bg-stone-100 p-3">
              <p className="mb-1 text-xs text-stone-600">{entry.sender==="requester"?"You":"Support"} · {format(entry.at)}
                {entry.edited&&" · Edited"}{ticket&&" · "+(ticket.subject??"Ticket")}</p>
              <p className="whitespace-pre-wrap">{entry.body??"Message no longer available"}</p>
            </article>
          </li>;
        })}</ol>
        {inlineTickets.filter(ticket=>!firstMessages.has(ticket.reference)).map(ticket=><div key={ticket.reference}>{ticketCard(ticket)}</div>)}
        <form className="space-y-3" onSubmit={sendChat}>
          {target&&<div className="flex flex-wrap items-center gap-2">
            <span>Replying to {target.subject??target.reference}</span>
            <button className={secondary} type="button" disabled={busy||!!chatAttempt}
              onClick={()=>{setTarget(undefined);setAppeal(false);}}>Remove ticket</button>
          </div>}
          {staleTarget&&!chatAttempt&&<p role="status">The ticket changed. Select it again to send this draft.</p>}
          <label className={label}>Message to support<textarea required className={field} rows={3} maxLength={2000}
            disabled={busy||!!chatAttempt} value={chatDrafts[draftName]??""}
            onChange={event=>saveChatDrafts({...chatDrafts,[draftName]:event.target.value})}/></label>
          {target?.status==="resolved"&&<label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={appeal} disabled={busy||!!chatAttempt}
              onChange={event=>setAppeal(event.target.checked)}/>Appeal this decision
          </label>}
          {chatAttempt&&!busy&&<p role="status">Delivery is unconfirmed. Retry the same message.</p>}
          <button type="submit" className={action} disabled={busy||(!chatAttempt&&(!chatDrafts[draftName]?.trim()||
            !!staleTarget||(target?.status==="resolved"&&!appeal)))}>
            {chatAttempt?"Retry send":"Send"}
          </button>
        </form>
      </>}
    </section>:context&&(receipt?<section role="status" className="space-y-3 rounded-xl bg-emerald-50 p-4">
      <h3 className="font-semibold">Request received</h3>
      <p className="font-mono text-sm">{receipt.reference}</p>
      <button className={secondary} onClick={()=>{void navigator.clipboard.writeText(receipt.reference)
        .then(()=>setCopied(true)).catch(()=>setError("Select the reference above to copy it."));}}>
        {copied?"Copied":"Copy reference"}</button>
      {context.signedIn?<button type="button" onClick={()=>context.chat?openChat():view(receipt.reference)} className={action}>Read conversation</button>
        :<p>Keep this reference for email follow-up. We’ll use the address you provided to reply.</p>}
    </section>:thread?<section className="space-y-3">
      <h3 className="font-semibold">{thread.subject??"Subject no longer available"}</h3>
      <p className="text-sm text-stone-600">{statuses[thread.status]} · {thread.reference}</p>
      {thread.next&&<button className={secondary} disabled={busy} onClick={()=>view(thread.reference,thread.next)}>Earlier messages</button>}
      <ol className="space-y-3">{thread.messages.map(message=><li key={message.sequence} className="rounded-xl bg-stone-100 p-3">
        <p className="mb-1 text-xs text-stone-600">{message.sender==="requester"?"You":"Support"} · {format(message.at)}</p>
        <p className="whitespace-pre-wrap">{message.body??"Message no longer available"}</p>
      </li>)}</ol>
      <form onSubmit={respond} className="space-y-3">
        <label className={label}>Reply<textarea required rows={4} className={field} maxLength={2000} value={reply.body}
          onChange={e=>setReply({...reply,body:e.target.value})}/></label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={reply.appeal}
          onChange={e=>setReply({...reply,appeal:e.target.checked})}/>Appeal this decision</label>
        <button type="submit" className={action} disabled={busy||!reply.body.trim()}>Send reply</button>
      </form>
    </section>:page?<section className="space-y-2">
      {!page.items.length&&<p>No requests yet.</p>}
      {page.items.map(item=><button key={item.reference} className="block w-full rounded-xl border p-3 text-left hover:bg-stone-50"
        type="button" disabled={busy} onClick={()=>view(item.reference)}>
        <strong>{item.subject??"Subject no longer available"}</strong>
        <span className="block text-sm text-stone-600">{item.unread?"New reply · ":""}{statuses[item.status]} · {format(item.updatedAt)}</span>
      </button>)}
      {page.next&&<button className={secondary} disabled={busy} onClick={()=>tickets(page.next)}>Older tickets</button>}
    </section>:!context.intake?<p>New requests are paused. You can still email us.</p>:
    <form onSubmit={send} className="space-y-4" autoComplete="off">
      <p className="text-sm text-stone-600">Tell us what went wrong. Never include a password or recovery code.</p>
      <label className={label}>Topic<select className={field} value={draft.topic}
        onChange={e=>setDraft({...draft,topic:e.target.value as TicketTopic})}>
        {Object.entries(fields).map(([value,name])=><option key={value} value={value}>{name}</option>)}
      </select></label>
      <label className={label}>Subject<input className={field} required maxLength={100} value={draft.subject}
        onChange={e=>setDraft({...draft,subject:e.target.value})}/></label>
      <label className={label}>Description<textarea ref={description} className={field} required rows={5} maxLength={2000} value={draft.body}
        onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
      <label className={label}>Explorers link or reference (optional)<input className={field} maxLength={2048}
        value={draft.link??""} onChange={e=>setDraft({...draft,link:e.target.value})}/></label>
      {!context.signedIn&&<>
        <label className={label}>Reply email<input className={field} type="email" required maxLength={254}
          value={draft.email??""} onChange={e=>setDraft({...draft,email:e.target.value})}/></label>
        <label className={label}>Name (optional)<input className={field} maxLength={100} value={draft.name??""}
          onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
      </>}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={!!draft.sensitive}
        onChange={e=>setDraft({...draft,sensitive:e.target.checked})}/>My account may be compromised or private information is exposed</label>
      <button className={action} type="submit" disabled={busy||!draft.subject.trim()||!draft.body.trim()}>Send request</button>
    </form>)}
    <p className="text-sm text-stone-600">You can also email <a className="font-medium underline" href={"mailto:"+email}>{email}</a>.</p>
  </div>;
}

export function SupportEntry({source,email}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{if(visible)dialog.current?.showModal();},[visible]);
  return <>
    <button type="button" onClick={()=>setVisible(true)} aria-haspopup="dialog"
      className={source==="contact"?action:"min-h-11 px-3 text-sm font-semibold text-dashboard hover:underline"}>
      {source==="contact"?"Get help":"Help"}
    </button>
    {visible&&createPortal(<dialog ref={dialog} aria-labelledby="support-heading" onClose={()=>setVisible(false)}
      className="m-auto max-h-[90dvh] w-[min(92vw,34rem)] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl backdrop:bg-black/40 sm:p-7">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="support-heading" className="text-xl font-bold text-emerald-950">Get help</h2>
        <button type="button" onClick={()=>dialog.current?.close()} className={secondary}>Close</button>
      </div>
      <HelpPanel source={source} email={email}/>
    </dialog>,document.body)}
  </>;
}
