import { useContext } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Mail, MessageSquare } from 'lucide-react';
import type { QueueQuery, QueueStatus, Summary } from '../../../../tunes/shared/admin/inbox';
import { Coverage, Notice, Pages, Refresh, ResultLink } from '../Common';
import { label, usePages, utc } from '../ui';
import { SessionContext } from '../session';
import { threadPath, useQueue } from './queue';
import { Pending } from '../metrics/parts';
import { age } from '../metrics/format';
import { Thread } from './Thread';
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

function useSupport() {
  return useContext(SessionContext)?.session.capabilities.includes('support') ?? false;
}
const disabled = <Notice title="Inbox unavailable">Support is disabled in this workspace.</Notice>;
export function AccountMessages({accountId}:{accountId:string}) {
  return useSupport() ? <Queue accountId={accountId} status="all"/> : disabled;
}
export function UserMessages({userId}:{userId:string}) {
  return useSupport() ? <Queue userId={userId} status="all"/> : disabled;
}

export function Inbox() {
  const {pathname,search} = useLocation();
  const enabled = useSupport();
  const requested = new URLSearchParams(search).get('status');
  const status = [...Object.keys(tabs),'new','in_review','all'].find(key => key === requested) as QueueStatus | undefined;
  const active = status ?? 'needs_review';
  const id = /^\/inbox\/([a-f0-9-]{36})\/?$/i.exec(pathname)?.[1];
  if (!enabled) return disabled;
  if (id) return <Thread key={id} id={id} status={active} back={queuePath(active)}/>;
  if (pathname !== '/inbox' && pathname !== '/inbox/') return <Notice title="Ticket unavailable"><Link to="/inbox">Back to Inbox</Link></Notice>;
  return <Queue status={active}/>;
}
