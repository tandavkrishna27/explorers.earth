import { useCallback, useEffect, useState, type ReactNode, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronRight, LockKeyhole } from 'lucide-react';
import { z } from 'zod';
import type { FounderThread, QueueStatus } from '../../../../tunes/shared/admin/inbox';
import type { ChatMessage, FounderChat } from '../../../../tunes/shared/admin/support';
import { FounderChatControls, FounderChatMessage } from './FounderChatControls';
import { mergeSupportTimeline } from '../../lib/supportTimeline';
import { useAdmin } from '../session';
import { label, useRead, utc } from '../ui';
import { threadPath } from './queue';

const previewSchema = z.object({
  tickets: z.array(z.object({
    id: z.uuid(), reference: z.uuid(), subject: z.string().nullable(),
    status: z.enum(['new', 'in_review', 'waiting', 'resolved']), updatedAt: z.string(),
  })).min(1).max(20),
  messages: z.array(z.object({
    ticketId: z.uuid(), id: z.uuid(), body: z.string().nullable(),
    kind: z.enum(['note', 'reply', 'requester', 'system']), at: z.string(),
  })).max(25),
  moreTickets: z.boolean(),
  moreMessages: z.boolean(),
  coverage: z.enum(['partial', 'complete']),
});

const kinds = { note: 'Private note', reply: 'Founder reply', requester: 'Requester', system: 'System' };

type Ticket = z.infer<typeof previewSchema>['tickets'][number];

function readTimeline(value: unknown, anchor: string) {
  const result = previewSchema.safeParse(value);
  if (!result.success) return;
  const preview = result.data;
  const tickets = new Map(preview.tickets.map(ticket => [ticket.id, ticket]));
  const messageIds = new Set(preview.messages.map(message => message.id));
  if (!tickets.has(anchor) || tickets.size !== preview.tickets.length || messageIds.size !== preview.messages.length ||
      preview.messages.some(message => !tickets.has(message.ticketId))) return;
  return { preview, tickets };
}

function ticketTitle(ticket: Ticket) {
  return ticket.subject ?? 'Subject unavailable';
}

export function PreviewContents({id,selectedId,status,fallback,ticketList,details,replyTo,setReplyTo,onSelect,onChatReady}:{
  id:string;selectedId:string;status:QueueStatus;fallback:ReactNode;ticketList:HTMLElement|null;details:HTMLElement|null;
  replyTo?:string;setReplyTo:(id?:string)=>void;onSelect:(id:string)=>void;onChatReady:(ready:boolean)=>void;
}) {
  const {session}=useAdmin();
  const watch=session.environment==='test';
  const read = useRead<unknown>('/inbox/' + encodeURIComponent(id) + '/conversation-preview', {},0,watch,true);
  const chatPath='/inbox/'+encodeURIComponent(id)+'/chat';
  const chat=useRead<FounderChat>(chatPath,undefined,0,watch,true);
  const getTarget=useRead<FounderThread>(replyTo?'/inbox/'+encodeURIComponent(replyTo):null,undefined,0,false,true);
  const [edit,setEdit]=useState<ChatMessage>();
  const [headerActions,setHeaderActions]=useState<HTMLDivElement|null>(null);
  useEffect(()=>setEdit(undefined),[replyTo]);
  const loading = read.data === undefined && read.error === undefined;
  const timeline = readTimeline(read.data, id);
  const ready = !!chat.data && !!timeline;
  useEffect(() => { onChatReady?.(ready); }, [onChatReady, ready]);
  const {retry:retryPreview}=read;
  const {retry:retryChat}=chat;
  const {retry:retryTarget}=getTarget;
  const retry=useCallback(()=>{
    retryPreview();retryChat();retryTarget();
  },[retryPreview,retryChat,retryTarget]);
  useEffect(() => {
    window.addEventListener('ee:inbox-updated', retry);
    return () => window.removeEventListener('ee:inbox-updated', retry);
  }, [retry]);

  function selectTicket(event:MouseEvent<HTMLAnchorElement>,ticketId:string) {
    if(event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    event.preventDefault();
    onSelect(ticketId);
  }

  function card(ticket: Ticket, hasMessages: boolean) {
    return <article className="s-timeline-ticket stack tight" data-selected={ticket.id===selectedId} aria-label={ticketTitle(ticket)}>
      <div className="between">
        <h4>{ticketTitle(ticket)}</h4>
        <span className="badge">{label(ticket.status)}</span>
      </div>
      <small>Reference {ticket.reference} · Updated {utc(ticket.updatedAt)}</small>
      {!hasMessages && <p className="muted">No messages from this ticket in the current window.</p>}
      {chat.data&&ticket.status!=='resolved'&&<div><button type="button"
        onClick={()=>{setEdit(undefined);setReplyTo(ticket.id);}}>
        Reply to {ticketTitle(ticket)}
      </button></div>}
      <Link className="s-ticket-card-action" aria-label={'Open actions for '+ticketTitle(ticket)}
        to={threadPath(ticket.id, status)+'#ticket-actions'} onClick={event=>selectTicket(event,ticket.id)}>
        <span>Ticket details</span><ChevronRight size={17} aria-hidden/>
      </Link>
    </article>;
  }

  const preview = timeline?.preview;
  const firstMessages = new Map<string, string>();
  for (const message of preview?.messages ?? []) {
    if (message.kind==='note') continue;
    if (!firstMessages.has(message.ticketId)) firstMessages.set(message.ticketId, message.id);
  }

  const ordered=mergeSupportTimeline(
    (preview?.messages??[]).filter(message=>message.kind!=='note').map(message=>({legacy:message,at:message.at,id:message.id})),
    (chat.data?.messages??[]).filter(message=>message.kind!=='note').map(message=>({general:message,at:message.at,id:message.id})),
  );
  const replyTicket=replyTo?timeline?.tickets.get(replyTo):undefined;
  const target=replyTo?{id:replyTo,title:getTarget.data?.subject||replyTicket?.subject||'Selected ticket',
    version:getTarget.data?.id===replyTo?getTarget.data.version:undefined,
    blocked:getTarget.data?.id!==replyTo||getTarget.data.status==='resolved'}:undefined;
  const currentEdit=edit&&chat.data?.messages.find(message=>message.id===edit.id);

  const otherNotes = preview?.messages.filter(message=>message.ticketId!==selectedId&&message.kind==='note') ?? [];
  const chatNotes = chat.data?.messages.filter(message=>message.kind==='note') ?? [];
  return <section className="panel stack s-conversation-preview" aria-label="Requester conversation">
    <header className="between s-chat-header"><h2>Conversation</h2>
      <div className="row s-chat-header-actions">
        <button type="button" onClick={retry} disabled={loading}>Refresh conversation</button>
        <div className="row s-chat-lifecycle" ref={setHeaderActions}/>
      </div>
    </header>
    {ticketList&&preview&&createPortal(<nav className="stack tight s-ticket-directory" aria-label="Conversation tickets">
      <small>{preview.tickets.length}{preview.moreTickets?'+':''} {preview.tickets.length===1?'ticket':'tickets'} in this conversation</small>
      <div className="s-ticket-list">{preview.tickets.map(ticket=><Link key={ticket.id}
        aria-current={ticket.id===selectedId?'page':undefined} onClick={event=>selectTicket(event,ticket.id)}
        to={threadPath(ticket.id,status)+'#ticket-actions'}>
        <span>{ticketTitle(ticket)}</span><span className="badge">{label(ticket.status)}</span>
      </Link>)}
      </div>
    </nav>,ticketList)}
    {details&&createPortal(<div className="stack">
      {(otherNotes.length>0||chatNotes.length>0)&&<details className="panel stack tight" aria-label="Other private notes">
        <summary>Conversation notes</summary>
        {otherNotes.map(note=><article key={note.id} className="s-message note"><small>{utc(note.at)}</small><p>{note.body}</p></article>)}
        {chatNotes.map(note=><FounderChatMessage key={note.id} message={note}/>)}
      </details>}
    </div>,details)}
    <div className="s-chat-scroll" data-chat-scroll tabIndex={0} aria-label="Conversation history">
    {loading ? <p role="status">Loading conversation…</p> :
      !timeline || !preview ? <><p role="status">Conversation history is unavailable.</p>{fallback}</> : <>
        {(preview.coverage === 'partial' || preview.moreTickets || preview.moreMessages) &&
          <ul aria-label="Conversation coverage">
            {preview.coverage === 'partial' && <li>Some retained records are unavailable in this preview.</li>}
            {preview.moreTickets && <li>More tickets are outside this preview.</li>}
            {preview.moreMessages && <li>More messages are outside this preview.</li>}
          </ul>}
        <div className="stack tight">
            {chat.data?.more&&<small>Showing the latest 25 general messages.</small>}
            {ordered.length === 0 && <p className="muted">No messages are available in this preview.</p>}
            {ordered.map(entry => {
              if('general' in entry)return <FounderChatMessage key={entry.id} message={entry.general}
                correct={entry.general.kind==='reply'?()=>setEdit(entry.general):undefined}/>;
              const message=entry.legacy;
              const source = timeline.tickets.get(message.ticketId)!;
              return <div key={message.id} className="stack tight">
                {firstMessages.get(source.id) === message.id && card(source, true)}
                <article className={'s-message ' + message.kind}>
                  <div className="between">
                    <strong className="row">{message.kind === 'note' && <LockKeyhole size={14} aria-hidden/>}
                      {kinds[message.kind]}</strong>
                    <small>{utc(message.at)}</small>
                  </div>
                  <div className="row">
                    <Link to={threadPath(message.ticketId, status)} onClick={event=>selectTicket(event,message.ticketId)}>
                      <small>Source ticket · {ticketTitle(source)}</small>
                    </Link>
                    <small>{label(source.status)}</small>
                  </div>
                  <p>{message.body ?? 'Message no longer retained.'}</p>
                </article>
              </div>;
            })}
            {preview.tickets.filter(ticket => !firstMessages.has(ticket.id)).map(ticket =>
              <div key={ticket.id}>{card(ticket, false)}</div>)}
        </div>
      </>}
    </div>
    {chat.data&&ready&&<FounderChatControls path={chatPath} chat={chat.data} target={target}
        clearTarget={()=>setReplyTo(undefined)} edit={currentEdit} setEdit={setEdit} refresh={retry}
        privateNoteTarget={details} headerActions={headerActions}/>}
  </section>;
}
