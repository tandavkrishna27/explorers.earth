import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { History, List, LockKeyhole, MessageSquare, NotebookPen, PanelRightClose, SlidersHorizontal, UserRound } from 'lucide-react';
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
  const [noteOpen,setNoteOpen] = useState(false);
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
  const showEditor = messaging&&(mode!=='note'||allowReply||noteOpen);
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
          <button type="button" aria-pressed={mode==='note'&&(allowReply||noteOpen)} onClick={() => {setNoteOpen(mode!=='note'||!noteOpen);switchMode('note');fail('');}}>
            <LockKeyhole size={14} aria-hidden/>Private note
          </button>
          {allowReply && !isGuest && !closed && <button type="button" aria-pressed={mode==='reply'}
            onClick={() => {switchMode('reply'); fail('');}}>Reply</button>}
        </div>
        {showEditor && <>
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

function TicketHistory({userId,id,status,onSelect}:{userId:string;id:string;status:QueueStatus;onSelect:(id:string)=>void}) {
  const [open,setOpen]=useState(false);
  const [filter,setFilter]=useState<'all'|'open'|'resolved'>('all');
  const pages=usePages('support-history:'+userId,filter);
  const read=useQueue(open,{userId,status:filter,cursor:pages.cursor});
  return <details id="support-history" className="panel stack tight" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Browse ticket history</summary>
    {open&&<>
      <Select name="Ticket history filter" choices={{all:'All tickets',open:'Open tickets',resolved:'Resolved tickets'}}
        value={filter} set={value=>setFilter(value as typeof filter)}/>
      {!read.data?<Pending source="Ticket history" resource={read}/>:<>
        <Coverage page={read.data} retry={read.refresh}/>
        <nav className="stack tight" aria-label="Ticket history">
          {read.data.items.map(row=><Link key={row.id} aria-current={row.id===id?'page':undefined}
            to={threadPath(row.id,status)+'#ticket-actions'} onClick={event=>{
              if(event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
              event.preventDefault();
              onSelect(row.id);
            }}>{row.subject} · {label(row.status)}</Link>)}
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
    <details id="support-requester" className="panel stack tight">
      <summary>Requester</summary>
      <strong>{ticket.name || 'No name recorded'}</strong>
      <p>{ticket.email || 'No email recorded'}</p>
      <div className="row">
        {ticket.userId && <Link state={state} to={'/users/'+encodeURIComponent(ticket.userId)}>View user</Link>}
        {ticket.accountId && <Link state={accountState} to={'/accounts/'+encodeURIComponent(ticket.accountId)}>View account</Link>}
      </div>
      <small>Check the account relationship independently of the supplied contact details.</small>
    </details>
    <details className="panel stack tight">
      <summary>Ticket details</summary>
      <Facts rows={[
        ['Reference',ticket.reference],['Ticket ID',ticket.id],['Issue',label(ticket.type)],['Source',label(ticket.source)],
        ['Priority',label(ticket.priority)],['Received',utc(ticket.receivedAt)],['First review due',utc(ticket.firstReviewDueAt)],
        ['Follow up',ticket.nextReviewAt ? utc(ticket.nextReviewAt) : 'None scheduled'],['Last update',utc(ticket.updatedAt)],
      ]}/>
    </details>
    {ticket.related.length>0 && <details className="panel s-related">
      <summary>Linked threads</summary>
      {ticket.related.map(row => <Link key={row.id} to={'/inbox/' + encodeURIComponent(row.id) + '?status=' + status}>
        {row.subject || 'Subject unavailable'}
      </Link>)}
    </details>}
  </aside>;
}

export function Thread({id,status,back}:{id:string;status:QueueStatus;back:string}) {
  const anchor = useRead<FounderThread>('/inbox/'+id,undefined,0,false,true);
  const [selected,select] = useState(id);
  const other = useRead<FounderThread>(selected===id?null:'/inbox/'+selected,undefined,0,false,true);
  const [saved,confirm] = useState(false);
  const [details,setDetails] = useState<HTMLDivElement|null>(null);
  const [ticketList,setTicketList] = useState<HTMLDivElement|null>(null);
  const [expanded,setExpanded] = useState(()=>!window.matchMedia?.('(max-width: 850px)')?.matches);
  const [chatReady,setChatReady] = useState(false);
  const [replyTo,setReplyTo] = useState<string>();
  const {session} = useAdmin();
  const root = anchor.data;
  const selectedRead = selected===id?anchor:other;
  const ticket = selected===id?root:root?.userId&&other.data?.userId===root.userId?other.data:undefined;
  const actionsRef = useRef<HTMLDivElement>(null);
  const detailsScrollRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusSelection = useRef(false);
  const location = useLocation();
  const retryAnchor=anchor.retry;
  const retryOther=other.retry;

  useEffect(() => {
    function refreshChangedTicket(event:Event) {
      if (!(event instanceof CustomEvent)) return;
      if (event.detail===id) retryAnchor();
      if (event.detail===selected&&selected!==id) retryOther();
    }
    window.addEventListener('ee:ticket-updated',refreshChangedTicket);
    return ()=>window.removeEventListener('ee:ticket-updated',refreshChangedTicket);
  },[id,selected,retryAnchor,retryOther]);
  useEffect(()=>{
    if (location.hash==='#ticket-actions') {
      setExpanded(true);
      focusSelection.current=true;
    }
  },[location.key,location.hash]);
  useEffect(()=>{
    if (!ticket||!expanded||!focusSelection.current) return;
    focusSelection.current=false;
    if (detailsScrollRef.current) detailsScrollRef.current.scrollTop=0;
    actionsRef.current?.focus({preventScroll:true});
  },[ticket,expanded]);
  useEffect(()=>{
    const query=window.matchMedia?.('(max-width: 850px)');
    if (!query) return;
    const sync=()=>setExpanded(!query.matches);
    query.addEventListener('change',sync);
    return ()=>query.removeEventListener('change',sync);
  },[]);
  function selectTicket(ticketId:string) {
    confirm(false);
    select(ticketId);
    setExpanded(true);
    focusSelection.current=true;
    if (ticketId===selected&&expanded) {
      focusSelection.current=false;
      if (detailsScrollRef.current) detailsScrollRef.current.scrollTop=0;
      actionsRef.current?.focus({preventScroll:true});
    }
  }
  function closeDetails() {
    setExpanded(false);
    toggleRef.current?.focus({preventScroll:true});
  }
  function refresh(updated=false) {
    confirm(updated);
    selectedRead.retry();
  }
  function openDetail(section:string) {
    setExpanded(true);
    requestAnimationFrame(()=>{
      const target=document.getElementById(section);
      if (!target) return;
      if (target instanceof HTMLDetailsElement) target.open=true;
      const scroll=detailsScrollRef.current;
      if (scroll?.contains(target)) {
        scroll.scrollTop+=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
      }
      const focus=target instanceof HTMLDetailsElement?target.querySelector('summary'):target;
      focus?.focus({preventScroll:true});
    });
  }
  const shortcuts=[
    {name:'Tickets',id:'support-tickets',Icon:List},
    {name:'Ticket actions',id:'ticket-actions',Icon:SlidersHorizontal},
    {name:'Requester',id:'support-requester',Icon:UserRound},
    {name:'Private notes',id:'support-notes',Icon:NotebookPen},
    ...(root?.userId?[{name:'Ticket history',id:'support-history',Icon:History}]:[]),
  ];
  const unified=session.environment==='test'&&!!root?.userId;
  return <div className="s-inbox s-inbox-desk">
    <div className="between s-desk-toolbar">
      <Link to={back}>Back to results</Link>
      <div className="row">
        {saved&&<span role="status">Ticket updated.</span>}
        <Refresh retry={()=>void refresh()} at={ticket?.updatedAt}/>
        {root&&<button ref={toggleRef} className="s-inbox-details-toggle" type="button" aria-expanded={expanded}
          aria-controls="support-details" onClick={()=>expanded?closeDetails():setExpanded(true)}>
          {expanded?'Hide details':'Details'}
        </button>}
      </div>
    </div>
    {!root?<Waiting resource={anchor}/>:<div className="s-inbox-workspace s-inbox-with-rail" data-expanded={expanded}>
      <div className="s-inbox-conversation">
        {unified?<PreviewContents id={id} selectedId={selected} status={status} ticketList={ticketList} details={details}
          onSelect={selectTicket} onChatReady={setChatReady} replyTo={replyTo} setReplyTo={setReplyTo} fallback={<TicketConversation ticket={root} embedded/>}/>:
          <div className="s-chat-scroll" data-chat-scroll tabIndex={0}><TicketConversation ticket={root}/></div>}
      </div>
      <aside id="support-details" aria-label="Conversation details" className="s-inbox-details" hidden={!expanded}
        onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented)closeDetails();}}>
        <header id="support-tickets" tabIndex={-1} className="s-details-header stack tight">
          <div className="between"><h2>Tickets</h2>
            {unified&&<CreateSupportTicket anchor={id} onCreated={selectTicket}/>}
            <button type="button" className="s-details-close" onClick={closeDetails}>Close details</button>
          </div>
          <div ref={setTicketList}/>
        </header>
        <div ref={detailsScrollRef} className="s-details-scroll stack tight">
          {!ticket?other.data?<Notice title="Open this ticket separately">
            <Link to={threadPath(selected,status)}>Open ticket</Link>
          </Notice>:<Waiting resource={selectedRead}/>:<>
            <section id="ticket-actions" className="stack" tabIndex={-1} ref={actionsRef}
              aria-label="Actions for this ticket" role="region">
              <header className="panel stack tight s-selected-ticket">
                <span className="muted">Selected ticket</span>
                <h1>{ticket.subject||'Ticket'}</h1>
                <div className="between"><span className="badge">{label(ticket.status)}</span>
                  {chatReady&&ticket.status!=='resolved'&&<button type="button" onClick={()=>setReplyTo(ticket.id)}>Reply on this ticket</button>}
                </div>
              </header>
              <Composer key={ticket.id+':'+ticket.version+':'+chatReady} ticket={ticket} reload={refresh} allowReply={!chatReady}/>
            </section>
            <Details ticket={ticket} status={status}/>
            {unified&&ticket.accountId&&<AccountSupportNotes key={ticket.id} accountId={ticket.accountId} ticketId={ticket.id}/>}
            <details id="support-notes" className="panel stack tight" aria-label="Private ticket notes">
              <summary>Private ticket notes</summary>
              {ticket.messages.filter(message=>message.kind==='note').map((note,index)=><article className="s-message note" key={index}>
                <small>{utc(note.at)}</small><p>{note.body??'Note no longer retained.'}</p>
              </article>)}
            </details>
          </>}
          <div ref={setDetails}/>
          {root.userId&&<TicketHistory userId={root.userId} id={selected} status={status} onSelect={selectTicket}/>}
        </div>
      </aside>
      <nav className="s-details-rail" aria-label="Details shortcuts">
        {expanded&&<button type="button" title="Collapse details" aria-label="Collapse details" onClick={closeDetails}>
          <PanelRightClose size={18} aria-hidden/>
        </button>}
        {shortcuts.map(({name,id,Icon})=><button key={id} type="button" title={name} aria-label={name}
          aria-controls={id} onClick={()=>openDetail(id)}><Icon size={18} aria-hidden/></button>)}
      </nav>
    </div>}
  </div>;
}
