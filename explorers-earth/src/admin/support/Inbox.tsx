import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Mail, MessageSquare } from 'lucide-react';
import type { QueueQuery, QueueStatus, Summary } from '../../../../tunes/shared/admin/inbox';
import { Coverage, Notice, Pages, Refresh, ResultLink, Waiting } from '../Common';
import { label, usePages, useRead, utc } from '../ui';
import { apiRoot } from '../api';
import { supportHints } from '../../lib/supportHints';
import { SessionContext } from '../session';
import { queueStatus, threadPath, useQueue } from './queue';
import { Pending } from '../metrics/parts';
import { age } from '../metrics/format';
import type { ChatMessage, ChatState, FounderChat, FounderChatList } from '../../../../tunes/shared/admin/support';
import { FounderChatControls, FounderChatMessage } from './FounderChatControls';
import { Thread } from './Thread';
import { AccountSupportNotes } from './InboxOperations';
import './support.css';

const tabs = {
  needs_review: 'Needs review', open: 'All open', waiting: 'Follow-ups', appeals: 'Appeals', resolved: 'Resolved',
};
const openChoices = {open:'All open', new:'New', in_review:'In review', waiting:'Waiting'};
const queuePath = (status:QueueStatus) => '/inbox?status=' + status;

function TicketRow({item, asOf, status, memory}: {item:Summary; asOf:string; status:QueueStatus; memory:string}) {
  const due = item.nextReviewAt ?? (item.status === 'new' ? item.firstReviewDueAt : null);
  const overdue = due && Date.parse(asOf) >= Date.parse(due) && item.status !== 'resolved';
  return <ResultLink memory={memory} to={threadPath(item.id,status)}>
    <span className="avatar"><MessageSquare size={19}/></span>
    <div><strong>{item.subject || 'Subject unavailable'}</strong>
      <small>{label(item.source)} · {label(item.type)} · {age(item.receivedAt,asOf)} ago</small>
      {item.threadCount > 1 && <small>{item.threadCount} threads</small>}
    </div>
    <div>{item.name ?? 'Name unavailable'}<small>{item.email ?? 'No email recorded'}</small></div>
    <div>
      <div className="row"><span className={'badge ' + (item.priority === 'urgent' ? 'bad' : '')}>{label(item.priority)}</span>
        <span>{label(item.status)}</span></div>
      {due && <small className={overdue ? 's-overdue' : ''}>{overdue ? 'Overdue' : 'Due'} · {utc(due)}</small>}
    </div>
  </ResultLink>;
}

function Queue({status, accountId, userId}:QueueQuery & {status:QueueStatus}) {
  const scoped = !!(accountId || userId);
  const key = ['inbox',status,accountId,userId].join(':');
  const pages = usePages(key,{status,accountId,userId});
  const read = useQueue(true,{status,cursor:pages.cursor,accountId,userId});
  const {data} = read;
  const view = status === 'new' || status === 'in_review' ? 'open' : status;
  return <div className="stack s-inbox">
    <div className="between">
      {scoped ? <h2>Related messages</h2> : <h1>Inbox</h1>}
      <Refresh retry={read.refresh} at={data?.asOf}/>
    </div>
    {!scoped && <nav className="tabs" aria-label="Inbox views">{Object.entries(tabs).map(([name,title]) =>
      <Link key={name} aria-current={view === name ? 'page' : undefined} to={queuePath(name as QueueStatus)}>
        {title}{name==='needs_review' && data && ' (' + data.needsReviewCount + ')'}
      </Link>)}</nav>}
    <div className="between">
      <small>One row per investigation. Linked requesters keep separate messages and statuses.</small>
      {view === 'open' && <div className="row">{Object.entries(openChoices).map(([value,text]) =>
        <Link key={value} className={status === value ? 'button primary' : 'button'} to={queuePath(value as QueueStatus)}>
          {text}
        </Link>)}</div>}
    </div>
    {!data ? <Pending source="Investigations" resource={read}/> : <>
      <Coverage page={data} retry={read.refresh}/>
      <section data-live-queue="" className="panel results">
        <div className="result-head"><span>Subject & source</span><span>Requester</span><span>Priority & status</span></div>
        {data.items.map(item => <TicketRow key={item.id} item={item} asOf={data.asOf} status={status} memory={key}/>)}
        {!data.items.length && <div className="empty"><Mail size={21}/><p>No matching investigations.</p></div>}
        <Pages pages={pages} next={data.next}/>
      </section>
    </>}
  </div>;
}

function ChatDirectory({state}:{state:ChatState}) {
  const result=useRead<FounderChatList>('/inbox/conversations/list',{state},0,true);
  return <section className="panel stack s-inbox">
    <div className="between"><h1>Support chats</h1><Refresh retry={result.retry}/></div>
    <nav className="tabs" aria-label="Chat status">
      <Link aria-current={state==='open'?'page':undefined} to="/inbox?chats=open">Open chats</Link>
      <Link aria-current={state==='closed'?'page':undefined} to="/inbox?chats=closed">Closed chats</Link>
      <Link to="/inbox">Ticket queue</Link>
    </nav>
    {!result.data?<Waiting resource={result}/>:
      <>
        {!result.data.chats.length&&<p>No {state} chats.</p>}
        <ul className="stack tight">{result.data.chats.map(chat=><li key={chat.id}>
          <Link to={'/inbox?chat='+chat.id+'&chats='+state}>{chat.name||'Requester'} · {utc(chat.activeAt)}</Link>
        </li>)}</ul>
        {result.data.more&&<p>Showing the 25 most recent chats.</p>}
      </>}
  </section>;
}

function StandaloneChat({id,state}:{id:string;state:ChatState}) {
  const path='/inbox/conversations/'+id;
  const session=useContext(SessionContext)?.session;
  const watch=useMemo(()=>{
    if(session?.environment!=='test'||!document.querySelector('meta[name="ee-support-realtime"][content="founder"]'))return true;
    return supportHints(apiRoot+'/support-realtime',{
      scope:id,sessionId:session.sessionId,generation:session.generation,csrf:session.csrf,
    });
  },[id,session]);
  const result=useRead<FounderChat>(path,undefined,0,watch,true);
  const [edit,setEdit]=useState<ChatMessage>();
  const chat=result.data;
  const [details,setDetails]=useState<HTMLDivElement|null>(null);
  const [headerActions,setHeaderActions]=useState<HTMLDivElement|null>(null);
  const [expanded,setExpanded]=useState(()=>!window.matchMedia?.('(max-width: 850px)')?.matches);
  const toggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const query=window.matchMedia?.('(max-width: 850px)');
    if (!query) return;
    const sync=()=>setExpanded(!query.matches);
    query.addEventListener('change',sync);
    return ()=>query.removeEventListener('change',sync);
  },[]);
  function closeDetails() {
    setExpanded(false);
    toggle.current?.focus({preventScroll:true});
  }
  const back='/inbox?chats='+state;
  if(chat?.anchor)return <Thread key={chat.anchor} id={chat.anchor} status="all" back={back}/>;
  return <section className="s-inbox s-inbox-desk">
    <div className="between s-desk-toolbar"><Link to={back}>Back to chats</Link>
      <div className="row">
        {chat&&<button ref={toggle} className="s-inbox-details-toggle" type="button" aria-expanded={expanded}
          aria-controls="support-details" onClick={()=>expanded?closeDetails():setExpanded(true)}>
          {expanded?'Hide details':'Details'}
        </button>}
      </div>
    </div>
    {!chat?<Waiting resource={result}/>:<div className="s-inbox-workspace" data-expanded={expanded}>
      <section className="s-conversation-preview" aria-label="Requester conversation">
        <header className="between s-chat-header"><h1>Support chat</h1>
          <div className="row s-chat-header-actions"><Refresh retry={result.retry}/>
            <div className="row s-chat-lifecycle" ref={setHeaderActions}/>
          </div>
        </header>
        <div className="s-chat-scroll stack" data-chat-scroll tabIndex={0} aria-label="Conversation history">
          {chat.more&&<small>Showing the latest 25 general messages.</small>}
          {chat.messages.filter(message=>message.kind!=='note').map(message=><FounderChatMessage key={message.id} message={message}
            correct={message.kind==='reply'?()=>setEdit(message):undefined}/>)}
        </div>
        <FounderChatControls path={path} chat={chat} clearTarget={()=>undefined}
          edit={edit&&chat.messages.find(message=>message.id===edit.id)} setEdit={setEdit} refresh={result.retry} privateNoteTarget={details} headerActions={headerActions}/>
      </section>
      <aside id="support-details" aria-label="Conversation details" className="s-inbox-details" hidden={!expanded}
        onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented)closeDetails();}}>
        <header className="between s-details-header"><h2>Details</h2>
          <button type="button" className="s-details-close" onClick={closeDetails}>Close details</button>
        </header>
        <div className="s-details-scroll stack tight">
          <div ref={setDetails}/>
          {chat.messages.some(message=>message.kind==='note')&&<details className="panel stack tight" aria-label="Other private notes">
            <summary>Conversation notes</summary>
            {chat.messages.filter(message=>message.kind==='note').map(note=><FounderChatMessage key={note.id} message={note}/>)}
          </details>}
        </div>
      </aside>
    </div>}
  </section>;
}

function useSupport() {
  return useContext(SessionContext)?.session.capabilities.includes('support') ?? false;
}
const disabled = <Notice title="Inbox unavailable">Support is disabled in this workspace.</Notice>;
export function AccountMessages({accountId}:{accountId:string}) {
  const test=useContext(SessionContext)?.session.environment==='test';
  return useSupport() ? <div className="stack s-inbox"><Queue accountId={accountId} status="all"/>
    {test&&<AccountSupportNotes key={accountId} accountId={accountId}/>}</div> : disabled;
}
export function UserMessages({userId}:{userId:string}) {
  return useSupport() ? <Queue userId={userId} status="all"/> : disabled;
}

export function Inbox() {
  const {pathname,search} = useLocation();
  const enabled = useSupport();
  const query=new URLSearchParams(search);
  const requested=query.get('status');
  const isTest=useContext(SessionContext)?.session.environment==='test';
  const view=query.get('chats');
  const chat=query.get('chat');
  const active = queueStatus(requested) ?? 'needs_review';
  const id = /^\/inbox\/([a-f0-9-]{36})\/?$/i.exec(pathname)?.[1];
  if (!enabled) return disabled;
  if (id) return <Thread key={id} id={id} status={active} back={queuePath(active)}/>;
  if (pathname !== '/inbox' && pathname !== '/inbox/') return <Notice title="Ticket unavailable"><Link to="/inbox">Back to Inbox</Link></Notice>;
  if(isTest&&chat&&/^[a-f0-9-]{36}$/i.test(chat))return <StandaloneChat key={chat} id={chat} state={view==='closed'?'closed':'open'}/>;
  if(isTest&&(view==='open'||view==='closed'))return <ChatDirectory state={view}/>;
  return <>
    {isTest&&<nav className="tabs" aria-label="Support work"><Link to="/inbox?chats=open">Support chats</Link></nav>}
    <Queue status={active}/>
  </>;
}
