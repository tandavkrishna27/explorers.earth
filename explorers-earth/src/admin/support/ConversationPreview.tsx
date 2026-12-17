import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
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

export function PreviewContents({id,status,close,fallback,details,onChatReady}:{
  id:string;status:QueueStatus;close?:()=>void;fallback?:ReactNode;details?:HTMLElement|null;onChatReady?:(ready:boolean)=>void;
}) {
  const {session}=useAdmin();
  const watch=session.environment==='test';
  const read = useRead<unknown>('/inbox/' + encodeURIComponent(id) + '/conversation-preview', {},0,watch);
  const chatPath='/inbox/'+encodeURIComponent(id)+'/chat';
  const chat=useRead<FounderChat>(chatPath,undefined,0,watch);
  const [replyTo,setReplyTo]=useState<string>();
  const getTarget=useRead<FounderThread>(replyTo?'/inbox/'+encodeURIComponent(replyTo):null);
  const [edit,setEdit]=useState<ChatMessage>();
  const loading = read.data === undefined && read.error === undefined;
  const timeline = readTimeline(read.data, id);
  const workspace = fallback !== undefined;
  const ready = !!chat.data && !!timeline;
  useEffect(() => { onChatReady?.(ready); }, [onChatReady, ready]);
  const cards = useRef(new Map<string, HTMLElement>());
  const [selection, select] = useState<string>();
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

  function originClick(event: MouseEvent<HTMLAnchorElement>, ticketId: string) {
    if (ticketId === id && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) close?.();
  }

  function jumpTo(ticketId: string) {
    select(ticketId);
    cards.current.get(ticketId)?.focus();
  }

  function card(ticket: Ticket, hasMessages: boolean) {
    return <article className="s-timeline-ticket stack tight" tabIndex={-1} aria-label={ticketTitle(ticket)}
      data-selected={selection === ticket.id ? '' : undefined}
      ref={element => {
        if (element) cards.current.set(ticket.id, element);
        else cards.current.delete(ticket.id);
      }}>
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
      <div><Link to={threadPath(ticket.id, status) + '#ticket-actions'} onClick={event => originClick(event, ticket.id)}>
        Open actions for {ticketTitle(ticket)}
      </Link></div>
    </article>;
  }

  const preview = timeline?.preview;
  const firstMessages = new Map<string, string>();
  for (const message of preview?.messages ?? []) {
    if (workspace && message.kind==='note') continue;
    if (!firstMessages.has(message.ticketId)) firstMessages.set(message.ticketId, message.id);
  }

  const ordered=mergeSupportTimeline(
    (preview?.messages??[]).filter(message=>!workspace||message.kind!=='note').map(message=>({legacy:message,at:message.at,id:message.id})),
    (chat.data?.messages??[]).filter(message=>!workspace||message.kind!=='note').map(message=>({general:message,at:message.at,id:message.id})),
  );
  const target=replyTo&&getTarget.data?.id===replyTo&&getTarget.data.status!=='resolved'
    ?{id:replyTo,version:getTarget.data.version,title:getTarget.data.subject}:undefined;
  const currentEdit=edit&&chat.data?.messages.find(message=>message.id===edit.id);

  const otherNotes = preview?.messages.filter(message=>message.ticketId!==id&&message.kind==='note') ?? [];
  const chatNotes = chat.data?.messages.filter(message=>message.kind==='note') ?? [];
  return <section className={workspace?'panel stack s-conversation-preview':'stack'} aria-label={workspace?'Requester conversation':undefined}>
    <div className="between">{workspace&&<h2>Conversation</h2>}
      <button type="button" onClick={retry} disabled={loading}>{workspace?'Refresh conversation':'Refresh conversation preview'}</button>
    </div>
    {workspace&&details&&createPortal(<div className="stack">
      {preview&&<section className="panel stack tight">
        <h2>Tickets</h2>
        <nav className="stack tight" aria-label="Conversation tickets">
          {preview.tickets.map(ticket=><Link key={ticket.id} aria-current={ticket.id===id?'page':undefined}
            to={threadPath(ticket.id,status)+'#ticket-actions'}>{ticketTitle(ticket)} · {label(ticket.status)}</Link>)}
        </nav>
      </section>}
      {(otherNotes.length>0||chatNotes.length>0)&&<section className="panel stack tight" aria-label="Other private notes">
        <h2>Conversation notes</h2>
        {otherNotes.map(note=><article key={note.id} className="s-message note"><small>{utc(note.at)}</small><p>{note.body}</p></article>)}
        {chatNotes.map(note=><FounderChatMessage key={note.id} message={note}/>)}
      </section>}
    </div>,details)}
    {loading ? <p role="status">Loading conversation…</p> :
      !timeline || !preview ? <><p role="status">Conversation history is unavailable.</p>{fallback}</> : <>
        {(preview.coverage === 'partial' || preview.moreTickets || preview.moreMessages) &&
          <ul aria-label="Conversation coverage">
            {preview.coverage === 'partial' && <li>Some retained records are unavailable in this preview.</li>}
            {preview.moreTickets && <li>More tickets are outside this preview.</li>}
            {preview.moreMessages && <li>More messages are outside this preview.</li>}
          </ul>}
        <div className={workspace?'stack':'s-timeline-layout'}>
          {!workspace&&<nav className="stack tight s-timeline-index" aria-label="Conversation tickets">
            <h3>Tickets</h3>
            <ul className="stack tight">
              {preview.tickets.map(ticket => <li key={ticket.id}>
                <button type="button" aria-current={selection === ticket.id ? 'true' : undefined}
                  onClick={() => jumpTo(ticket.id)}>{ticketTitle(ticket)}</button>
              </li>)}
            </ul>
          </nav>}
          <div className="stack tight">
            {!workspace&&<h3>Timeline</h3>}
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
                    <Link to={threadPath(message.ticketId, status)} onClick={event => originClick(event, message.ticketId)}>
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
        </div>
      </>}
    {replyTo&&!target&&<div className="row"><p role="status">
      {getTarget.error||getTarget.data?'This ticket is unavailable for replies.':'Checking the selected ticket…'}</p>
      <button type="button" onClick={()=>setReplyTo(undefined)}>Remove ticket</button>
    </div>}
    {chat.data&&(!workspace||ready)&&(!replyTo||target)&&<>
      {chat.data.more&&<p>Showing the latest 25 general messages.</p>}
      <FounderChatControls path={chatPath} chat={chat.data} target={target?{...target,title:target.title||'Ticket'}:undefined}
        clearTarget={()=>setReplyTo(undefined)} edit={currentEdit} setEdit={setEdit} refresh={retry}
        privateNoteTarget={workspace?details:undefined}/>
    </>}
  </section>;
}
