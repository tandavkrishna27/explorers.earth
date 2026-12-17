import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LockKeyhole, MessageSquare } from 'lucide-react';
import type { FounderThread, QueueStatus, TicketChange } from '../../../../tunes/shared/admin/inbox';
import { Coverage, Facts, Modal, Notice, Pages, Refresh, Select, Waiting } from '../Common';
import { AdminError, adminFetch } from '../api';
import { useAdmin } from '../session';
import { label, useMemory, usePages, useRead, utc } from '../ui';

import { PreviewContents } from "./ConversationPreview";
import { threadPath, useQueue } from "./queue";
import { Pending } from "../metrics/parts";
import { AccountSupportNotes, CreateSupportTicket } from "./InboxOperations";

type Change = Omit<TicketChange,'version'|'key'>;
type Operation = Change['operation'];
type Compose = 'note' | 'reply' | 'waiting' | 'resolved' | 'link';
const kinds = {note:'Private note', reply:'Founder reply', requester:'Requester', system:'System'};
const actions:Record<Operation,string> = {
  acknowledge:'Mark reviewed', note:'Save note', reply:'Send reply', in_review:'Start review', waiting:'Set follow-up',
  resolved:'Resolve ticket', reopen:'Reopen', link:'Link investigation', unlink:'Unlink thread',
};
const ticketActions = {waiting:'Schedule follow-up',resolved:'Resolve'} as const;
const resolutionOptions = {answered:'Answered',duplicate:'Duplicate',no_action:'No action needed',completed:'Completed'};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const emptyDraft = {note:'',reply:'',waiting:'',resolved:'',link:''};
type Attempt = {payload:TicketChange; state:'pending'|'uncertain'|'conflict'};

function RelatedTicketPicker({ticketId,select}:{ticketId:string;select:(id:string)=>void}) {
  const [search,setSearch]=useState('');
  const [open,setOpen]=useState(false);
  const pages=usePages('related-ticket-picker:'+ticketId,'all');
  const read=useQueue(open,{status:'all',cursor:pages.cursor});
  const term=search.trim().toLocaleLowerCase();
  const matches=read.data?.items.filter(row=>row.id!==ticketId&&
    (!term||row.subject.toLocaleLowerCase().includes(term)||row.reference.toLowerCase().includes(term)))??[];
  return <details className="stack tight" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Find tickets by subject or reference</summary>
    {open&&<>
      <label>Search this page<input value={search} maxLength={160} onChange={event=>setSearch(event.target.value)}/></label>
      {!read.data?<Pending source="Related tickets" resource={read}/>:<>
        <Coverage page={read.data} retry={read.refresh}/>
        {matches.map(row=><button type="button" key={row.id} onClick={()=>select(row.id)}>
          {row.subject} · {label(row.status)} · {row.reference}
        </button>)}
        {!matches.length&&<small>No matching tickets on this page.</small>}
        <Pages pages={pages} next={read.data.next}/>
      </>}
    </>}
  </details>;
}

function Composer({ticket, reload, allowReply}:{ticket:FounderThread;reload:(updated?:boolean)=>void;allowReply:boolean}) {
  const [mode, switchMode] = useState<Compose>('note');
  const composeHelpId = useId();
  const [draft, saveDraft] = useMemory('ticket:draft:' + ticket.id,emptyDraft);
  const [attempt,setAttempt] = useMemory<Attempt|null>('ticket:attempt:' + ticket.id,null);
  const [reason,setReason] = useState<NonNullable<Change['resolution']>>('answered');
  const [party,setParty] = useState<NonNullable<Change['responsible']>>('requester');
  const [deadline,setDeadline] = useState('');
  const [verified,verify] = useState(false);
  const [preview,show] = useState<Change>();
  const [error,fail] = useState('');
  const [working,mark] = useState(false);
  const busy = useRef(false);
  const isGuest = !ticket.userId;
  const closed = ticket.status === 'resolved';
  const body = draft[mode].trim();
  const date = Date.parse(deadline + ':00Z');
  const valid = !!body && (mode!=='waiting' || date>Date.now()) && (mode!=='resolved' || verified)
    && (mode!=='link' || uuid.test(body) && body.toLowerCase() !== ticket.id.toLowerCase());
  const inputLabel = {note:'Private note',reply:'Reply to requester',waiting:'Private waiting reason',
    resolved:isGuest ? 'Resolution summary' : 'Requester-visible resolution summary',link:'Primary ticket ID'};

  async function submit(payload: TicketChange) {
    if (busy.current) return;
    busy.current = true;
    mark(true);
    fail('');
    show(undefined);
    setAttempt({state:'pending',payload});
    try {
      const result = await adminFetch<{ok:true}>('/inbox/'+ticket.id+'/update',
        {method:'POST',body:JSON.stringify(payload)});
      if (result?.ok !== true) throw new Error('Unknown result');
      setAttempt(null);
      if (Object.prototype.hasOwnProperty.call(draft,payload.operation)) saveDraft({...draft,[payload.operation]:''});
      window.dispatchEvent(new Event('ee:inbox-updated'));
      reload(true);
    } catch (error) {
      if (error instanceof AdminError && error.status === 409) {
        setAttempt({state:'conflict',payload});
      } else if (error instanceof AdminError && [400,403,404,422].includes(error.status)) {
        setAttempt(null);
        fail('Unable to save. Review the fields and refresh the thread.');
      } else {
        setAttempt({state:'uncertain',payload});
      }
    } finally {
      mark(false);
      busy.current = false;
    }
  }

  function send(change:Change) {
    if (attempt || busy.current) return;
    void submit({...change,key:crypto.randomUUID(),version:ticket.version});
  }
  function prepare() {
    if (!valid) return;
    const change:Change = mode === 'link' ? {operation:'link',primaryId:body} : {operation:mode,body};
    if (mode === 'resolved') change.resolution = reason;
    if (mode === 'waiting') {
      change.responsible = party;
      change.nextReviewAt = new Date(date).toISOString();
    }
    if (mode === 'note' || mode === 'waiting') send(change);
    else show(change);
  }

  if (working) return <p role="status">Saving…</p>;
  if (attempt?.state === 'conflict') return <Notice title="Review the latest version">
    <p>The ticket changed since you opened it. Your draft is retained for review.</p>
    <button onClick={() => {setAttempt(null);reload();}}>Reload thread</button>
  </Notice>;
  if (attempt) return <Notice title="Outcome unknown">
    <p>Check this thread before retrying. A retry uses the same request key and version.</p>
    <button onClick={() => void submit(attempt.payload)}>Retry same request</button>
  </Notice>;

  const messaging = mode === 'note' || mode === 'reply';
  const submitButton = <button disabled={!valid} type="submit" className="primary">
    {mode==='reply' ? 'Preview reply' : mode==='resolved' ? 'Review resolution' : mode==='link' ? 'Review link' : actions[mode]}
  </button>;
  const privateHelp = 'Private to the founder. Keep credentials out of this note.';

  return <section className="panel stack">
    <h2>Ticket actions</h2>
    <div className="row">
      {closed ? <button onClick={() => send({operation:'reopen'})}>Reopen</button> : <>
        {ticket.needsReview && <button onClick={() => send({operation:'acknowledge'})}>Mark reviewed</button>}
        {ticket.status !== 'in_review' && <button onClick={() => send({operation:'in_review'})}>Start review</button>}
      </>}
    </div>
    {isGuest && <div className="callout">Guest contact has no signed-in thread. Record any separate email contact in a private note.</div>}
    <div className="tabs" role="group" aria-label="Ticket actions">
      {(Object.keys(ticketActions) as (keyof typeof ticketActions)[]).map(key =>
        !closed &&
        <button key={key} aria-current={mode===key ? 'page' : undefined} onClick={() => {switchMode(key); fail('');}}>
          {ticketActions[key]}
        </button>)}
    </div>
    <details>
      <summary>More actions</summary>
      <div className="row">
        <button type="button" onClick={()=>{switchMode('link');fail('');}}>Link related ticket</button>
        {ticket.related.length > 0 && <button type="button" onClick={() => show({operation:'unlink'})}>Unlink thread</button>}
      </div>
    </details>
    <form className="stack" onSubmit={event => {event.preventDefault(); prepare();}}>
      <div className={messaging ? 's-compose-box' : undefined} role="group" aria-label="Ticket composer">
        <div className="row s-compose-modes" role="group" aria-label="Message type">
          <button type="button" aria-pressed={mode==='note'} onClick={() => {switchMode('note'); fail('');}}>
            <LockKeyhole size={14} aria-hidden/>Private note
          </button>
          {allowReply && !isGuest && !closed && <button type="button" aria-pressed={mode==='reply'}
            onClick={() => {switchMode('reply'); fail('');}}>Reply</button>}
        </div>
        {messaging && <>
          <label className="s-compose-writing">{inputLabel[mode]}
            <textarea maxLength={4000} required value={draft[mode]} autoComplete="off" spellCheck={false}
              aria-describedby={composeHelpId} onChange={e => saveDraft({...draft,[mode]:e.target.value})}/>
          </label>
          <div className="between s-compose-footer">
            <small id={composeHelpId}>{mode==='note' ? privateHelp
              : 'Use a safe summary. The requester can read it in their signed-in thread.'}</small>
            {submitButton}
          </div>
        </>}
      </div>
      {!messaging && <>
        {mode==='resolved' && <Select name="Resolution" value={reason} choices={resolutionOptions}
          set={value => setReason(value as typeof reason)}/>}
        {mode==='link'&&<RelatedTicketPicker ticketId={ticket.id} select={id=>saveDraft({...draft,link:id})}/>}
        <label>{inputLabel[mode]}
          {mode==='link' ? <input type="text" required autoComplete="off" value={draft.link}
            onChange={e => saveDraft({...draft,link:e.target.value})}/> :
            <textarea maxLength={4000} required value={draft[mode]} autoComplete="off" spellCheck={false}
              onChange={e => saveDraft({...draft,[mode]:e.target.value})}/>}
        </label>
        {mode==='waiting' && <div className="filters">
          <Select name="Waiting for" choices={{requester:'Requester',founder:'Founder'}} value={party}
            set={value => setParty(value as typeof party)}/>
          <label>Follow up (UTC)<input required type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)}/></label>
        </div>}
        {mode==='resolved' && <label className="s-check">
          <input type="checkbox" checked={verified} onChange={event => verify(event.target.checked)}/>
          I verified the outcome of any intervention. Resolution keeps existing restrictions in place.
        </label>}
        <small>{mode==='waiting' ? privateHelp
          : mode==='link' ? 'Select a ticket above or enter its internal ID. Linked requesters keep separate threads.'
          : isGuest ? 'No automatic email will be sent.' : 'Use a safe summary. The requester can read it in their signed-in thread.'}</small>
        <div>{submitButton}</div>
      </>}
    </form>
    {error && <p className="callout" role="alert">{error}</p>}
    {preview && <Modal title={actions[preview.operation]} close={() => show(undefined)}>
      <p>{preview.operation==='reply' || preview.operation==='resolved'
        ? (isGuest ? 'Record this resolution. No automatic email will be sent.' : 'Visible to ' + (ticket.email || ticket.name || 'the requester') + ' in this thread only.')
        : 'Only the grouping changes. All requester conversations stay separate.'}</p>
      {preview.resolution && <strong>{resolutionOptions[preview.resolution]}</strong>}
      {(preview.body || preview.primaryId) && <div className="s-preview"><p>{preview.body ?? preview.primaryId}</p></div>}
      <div className="row"><button onClick={() => show(undefined)}>Cancel</button>
        <button className="primary" onClick={() => send(preview)}>{actions[preview.operation]}</button></div>
    </Modal>}
  </section>;
}

function TicketConversation({ticket,embedded=false}:{ticket:FounderThread;embedded?:boolean}) {
  return <section className={embedded?"stack":"panel stack"}>
    {!embedded&&<div className="between"><h2 className="row"><MessageSquare size={17}/>Conversation</h2>
      <span className="badge">{label(ticket.status)}</span></div>}
    {ticket.messages.filter(message=>message.kind!=='note').map((message,index) => <article key={index} className={'s-message '+message.kind}>
      <div className="between"><strong>{kinds[message.kind]}</strong><small>{utc(message.at)}</small></div>
      <p>{message.body ?? 'Message no longer retained.'}</p>
    </article>)}
    {!ticket.messages.some(message=>message.kind!=='note') && <p className="muted">No messages recorded.</p>}
  </section>;
}

function TicketHistory({userId,id,status}:{userId:string;id:string;status:QueueStatus}) {
  const [open,setOpen]=useState(false);
  const [filter,setFilter]=useState<'all'|'open'|'resolved'>('all');
  const pages=usePages('support-history:'+userId,filter);
  const read=useQueue(open,{userId,status:filter,cursor:pages.cursor});
  return <details className="panel stack tight" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Browse ticket history</summary>
    {open&&<>
      <Select name="Ticket history filter" choices={{all:'All tickets',open:'Open tickets',resolved:'Resolved tickets'}}
        value={filter} set={value=>setFilter(value as typeof filter)}/>
      {!read.data?<Pending source="Ticket history" resource={read}/>:<>
        <Coverage page={read.data} retry={read.refresh}/>
        <nav className="stack tight" aria-label="Ticket history">
          {read.data.items.map(row=><Link key={row.id} aria-current={row.id===id?'page':undefined}
            to={threadPath(row.id,status)+'#ticket-actions'}>{row.subject} · {label(row.status)}</Link>)}
        </nav>
        {!read.data.items.length&&<p>No tickets in this view.</p>}
        <Pages pages={pages} next={read.data.next}/>
      </>}
    </>}
  </details>;
}

function Details({ticket,status}:{ticket:FounderThread;status:QueueStatus}) {
  const { session } = useAdmin();
  const state = { message: { id: ticket.id, status } };
  const linked = session.environment === 'test' && session.capabilities.includes('moderation') &&
    ['new', 'in_review', 'waiting'].includes(ticket.status) && /^[1-9]\d*$/.test(ticket.version) && Number.isSafeInteger(Number(ticket.version));
  const accountState = linked ? { message: { ...state.message, accountId: ticket.accountId, version: Number(ticket.version) } } : state;
  return <aside className="stack s-side">
    <section className="panel stack tight">
      <h2>Requester</h2>
      <strong>{ticket.name || 'No name recorded'}</strong>
      <p>{ticket.email || 'No email recorded'}</p>
      <div className="row">
        {ticket.userId && <Link state={state} to={'/users/'+encodeURIComponent(ticket.userId)}>View user</Link>}
        {ticket.accountId && <Link state={accountState} to={'/accounts/'+encodeURIComponent(ticket.accountId)}>View account</Link>}
      </div>
      <small>Check the account relationship independently of the supplied contact details.</small>
    </section>
    <section className="panel stack tight">
      <h2>Ticket details</h2>
      <Facts rows={[
        ['Reference',ticket.reference],['Ticket ID',ticket.id],['Issue',label(ticket.type)],['Source',label(ticket.source)],
        ['Priority',label(ticket.priority)],['Received',utc(ticket.receivedAt)],['First review due',utc(ticket.firstReviewDueAt)],
        ['Follow up',ticket.nextReviewAt ? utc(ticket.nextReviewAt) : 'None scheduled'],['Last update',utc(ticket.updatedAt)],
      ]}/>
    </section>
    {ticket.related.length>0 && <section className="panel s-related">
      <h2>Linked threads</h2>
      {ticket.related.map(row => <Link key={row.id} to={'/inbox/' + encodeURIComponent(row.id) + '?status=' + status}>
        {row.subject || 'Subject unavailable'}
      </Link>)}
    </section>}
  </aside>;
}

export function Thread({id,status,back}:{id:string;status:QueueStatus;back:string}) {
  const read = useRead<FounderThread>('/inbox/'+id);
  const [saved,confirm] = useState(false);
  const [details,setDetails] = useState<HTMLDivElement|null>(null);
  const [expanded,setExpanded] = useState(false);
  const [chatReady,setChatReady] = useState(false);
  const { session } = useAdmin();
  const ticket = read.data;
  const retryTicket = read.retry;
  useEffect(() => {
    function refreshChangedTicket(event:Event) {
      if (event instanceof CustomEvent && event.detail===id) retryTicket();
    }
    window.addEventListener('ee:ticket-updated',refreshChangedTicket);
    return ()=>window.removeEventListener('ee:ticket-updated',refreshChangedTicket);
  },[id,retryTicket]);
  const unified = session.environment === 'test' && !!ticket?.userId;
  const actionsRef = useRef<HTMLDivElement>(null);
  const focused = useRef<string>(undefined);
  const location = useLocation();
  useEffect(() => {
    if (!ticket || location.hash !== '#ticket-actions' || focused.current === location.key) return;
    focused.current = location.key;
    setExpanded(true);
  }, [ticket, location.hash, location.key]);
  useEffect(() => {
    if (expanded && location.hash === '#ticket-actions') actionsRef.current?.focus();
  }, [expanded, location.key, location.hash]);
  function refresh(updated=false) {
    confirm(updated);
    read.retry();
  }
  return <div className="s-inbox stack">
    <div className="between">
      <Link to={back}>Back to results</Link><Refresh retry={() => void refresh()} at={ticket?.updatedAt}/>
    </div>
    {!ticket ? <Waiting resource={read}/> : <>
      <div className="row">
        <span className={'badge ' + (ticket.priority==='urgent'?'bad':'')}>{label(ticket.priority)}</span>
        <h1>{ticket.subject || 'Ticket'}</h1>
      </div>
      {saved && <div role="status">Update saved.</div>}
      <button className="s-inbox-details-toggle" type="button" aria-expanded={expanded} aria-controls="support-details"
        onClick={()=>setExpanded(open=>!open)}>{expanded?'Hide details':'Details'}</button>
      <div className="s-inbox-workspace">
        <div className="stack s-inbox-conversation">
          {unified ? <PreviewContents id={ticket.id} status={status} details={details} onChatReady={setChatReady}
            fallback={<TicketConversation ticket={ticket} embedded/>} /> : <TicketConversation ticket={ticket}/>}
        </div>
        <div id="support-details" className="stack s-inbox-details" data-expanded={expanded}>
          <Details ticket={ticket} status={status}/>
          {unified&&<CreateSupportTicket anchor={ticket.id} status={status}/>}
          {unified&&ticket.accountId&&<AccountSupportNotes accountId={ticket.accountId} ticketId={ticket.id}/>}
          <div ref={setDetails}/>
          {ticket.userId&&<TicketHistory userId={ticket.userId} id={ticket.id} status={status}/>}
          <section className="panel stack tight" aria-label="Private ticket notes">
            <h2>Private notes</h2>
            {ticket.messages.filter(message=>message.kind==='note').map((note,index)=><article className="s-message note" key={index}>
              <small>{utc(note.at)}</small><p>{note.body ?? 'Note no longer retained.'}</p>
            </article>)}
          </section>
          <div id="ticket-actions" tabIndex={-1} ref={actionsRef} role="region" aria-label="Actions for this ticket">
            <Composer key={ticket.version+':'+chatReady} ticket={ticket} reload={refresh} allowReply={!chatReady}/>
          </div>
        </div>
      </div>
    </>}
  </div>;
}
