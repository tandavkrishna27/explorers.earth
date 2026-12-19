import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { uuid } from 'zod/mini';
import { Link, useLocation } from 'react-router-dom';
import type { ContentPage } from '../../../tunes/shared/admin/records';
import type { Page } from '../../../tunes/shared/admin/contracts';
import { Coverage, Header, Pages, Waiting } from './Common';
import { itemPath, label, MemoryContext, useMemory, usePages, useRead, utc } from './ui';
import { canSeed, useAdmin } from './session';
import { auditHref } from './auditTarget';

export type AuditRow = {
  // Older audit rows do not retain the owner required for exact item routes.
  accountId?: string | null;
  id: string; at: string; event: string; outcome: string; actor: string; targetId?: string | null;
  requestId?: string; ticketId?: string | null; action?: string; environment?: string;
  priorState?: string; nextState?: string; reason: string | null; target: string | null;
};
const decisionNames = new Map([
  ['change_handle', 'Change username'], ['change_type', 'Change account type'],
  ['verify', 'Verify account'], ['revoke_verification', 'Revoke verification'],
  ['content_edit', 'Edit content'], ['content_archive', 'Archive content'], ['content_undo', 'Undo content change'],
  ['content_create', 'Create private draft'], ['content_populate', 'Add draft content'], ['content_unpublish', 'Unpublish content'], ['content_publish', 'Publish content'],
]);

const tabs = { all: 'All events', actions: 'Decisions', pending: 'Pending results', access: 'Access history', support: 'Support' };
const fields = { from: 'From (UTC)', to: 'Until (UTC)', target: 'Target', action: 'Action', outcome: 'Outcome', ticket: 'Ticket ID' };
function timestamp(date: string | undefined) {
  return date ? new Date(date + 'Z').toISOString() : undefined;
}

function AuditLinks({ event }: { event: AuditRow }) {
  const { session } = useAdmin();
  // Older item events retain only the item ID. Resolve a public owner on
  // demand to avoid a content query per audit row or implicit inspection.
  const [requested, request] = useState(false);
  const recommendationAction = event.target === 'recommendation' &&
    ['content_edit','content_undo'].includes(event.action ?? '');
  const contentAction = session.capabilities.includes('contentUndo') &&
    ['content_create','content_populate','content_edit','content_archive','content_undo','content_unpublish','content_publish'].includes(event.action ?? '') &&
    (recommendationAction || ['list','guide'].includes(event.target ?? '')) && uuid().safeParse(event.id).success;
  const located = useRead<{ accountId: string; id: string; type: 'list' | 'guide' | 'recommendation' }>(
    contentAction && requested ? '/content/history/locate' : null,
    recommendationAction ? { eventId: event.id, type: 'recommendation' } : { eventId: event.id });
  const destination = located.data;
  const contentHref = destination && destination.id === event.targetId && destination.type === event.target &&
    uuid().safeParse(destination.accountId).success
    ? itemPath({id:destination.id, type:destination.type, owner:{id:destination.accountId}}) : undefined;
  const searchable = !contentAction && session.capabilities.includes('audit') && session.capabilities.includes('records')
    && event.accountId == null && ['list','guide','recommendation'].includes(event.target ?? '')
    && uuid().safeParse(event.targetId).success;
  const result = useRead<ContentPage>(searchable && requested ? '/content/query' : null,
    { itemId: event.targetId, type: event.target });
  const match = result.data?.items.find(item => item.id === event.targetId && item.type === event.target);
  const href = auditHref(match ? { ...event, accountId: match.owner.id } : event, session.capabilities);
  const ticket = event.ticketId && event.target && event.target !== 'ticket'
    ? auditHref({ ...event, target: 'ticket', targetId: null }, session.capabilities) : null;
  const unavailable = ['seed_edition', 'seed_run', 'run'].includes(event.target ?? '')
    ? 'This destination is not available yet.'
    : 'The exact record or the required access is unavailable.';
  return <>
    {contentAction ? contentHref ? <p><Link to={contentHref}>Open content actions</Link></p>
      : !requested ? <button onClick={() => request(true)}>Find content actions</button>
      : located.data ? <p>{unavailable}</p> : <Waiting resource={located} />
      : href ? <p><Link to={href}>{href.startsWith('/inbox/') ? 'View related ticket'
      : href === '/settings' ? 'View settings' : 'View ' + event.target}</Link></p>
      : searchable && !requested ? <button onClick={() => request(true)}>Find public {event.target}</button>
      : searchable && !result.data ? <Waiting resource={result} />
      : (event.target || event.ticketId) && <p>{unavailable}</p>}
    {ticket && <p><Link to={ticket}>View related ticket</Link></p>}
  </>;
}

export function Audit() {
  const { session } = useAdmin();
  const { key, search } = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const memory = useContext(MemoryContext);
  const returnKey = 'audit:return:' + key;
  const [problem, setProblem] = useState('');
  const initial = new URLSearchParams(search).get('filter');
  const [filter, select] = useMemory('audit:' + search, initial && Object.prototype.hasOwnProperty.call(tabs, initial) ? initial : 'all');
  const [values, apply] = useMemory<Record<string, string>>('audit:fields', {});
  const pages = usePages('audit:pages', { filter, values });
  const audit = useRead<Page<AuditRow>>('/audit', { filter, cursor: pages.cursor, ...values,
    from: timestamp(values.from), to: timestamp(values.to) });
  const page = audit.data;
  useLayoutEffect(() => {
    const saved = memory?.get(returnKey) as { top: number; expanded: string[] } | undefined;
    if (!page || !saved || !root.current) return;
    for (const detail of root.current.querySelectorAll('details')) {
      detail.open = saved.expanded.includes(detail.dataset.event ?? 'filters');
    }
    document.documentElement.scrollTop = saved.top;
    memory?.delete(returnKey);
  }, [page, memory, returnKey]);

  return <div ref={root} className="stack" onClickCapture={e => {
    if (!(e.target instanceof Element) || !e.target.closest('a') || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    memory?.set(returnKey, { top: document.documentElement.scrollTop,
      expanded: Array.from(e.currentTarget.querySelectorAll('details[open]'), el => el.getAttribute('data-event') ?? 'filters') });
  }}>
    <Header title="Audit" resource={audit} />
    {canSeed(session) && session.capabilities.includes('audit') &&
      <div><Link to="/seeding/review-history">View Seeding review history</Link></div>}
    <div className="tabs">{Object.entries(tabs)
      .map(([key, title]) => <button key={key} aria-current={key === filter ? 'page' : undefined}
        onClick={() => { pages.reset(); select(key); }}>{title}</button>)}</div>
    <details className="panel">
      <summary>Filter events {Object.keys(values).length ? '(' + Object.keys(values).length + ')' : ''}</summary>
      <form className="stack" onChange={() => setProblem('')} key={JSON.stringify(values)} onSubmit={e => {
        e.preventDefault();
        const active: Record<string,string> = {};
        new FormData(e.currentTarget).forEach((v,k) => {if (String(v).trim()) active[k] = String(v).trim();});
        const validTime = (value: string) => /^\d{4}-/.test(value) && Number.isFinite(Date.parse(value + 'Z'));
        if ([active.from, active.to].some(value => value && !validTime(value))) {
          setProblem('Enter a valid UTC date and time with a four-digit year.');
          return;
        }
        if (active.from && active.to && Date.parse(active.from+'Z') >= Date.parse(active.to+'Z')) {
          setProblem('The end time must be later than the start time.');
          return;
        }
        if (active.ticket && !uuid().safeParse(active.ticket).success) {
          setProblem('Enter the full ticket ID, including the hyphens, or clear the Ticket ID field.');
          return;
        }
        setProblem('');
        pages.reset(); apply(active);
      }}>
        <div className="row">{Object.entries(fields).map(([key, title]) => <label key={key} style={{display:'grid',gap:4,minWidth:0,maxWidth:'100%'}}>
          {title}<input autoComplete="off" type={['from','to'].includes(key) ? 'datetime-local' : 'text'} name={key}
            maxLength={160} defaultValue={values[key] ?? ''} style={{minWidth:0,maxWidth:'100%'}} />
        </label>)}</div>
        {problem && <p role="alert">{problem} Filters haven’t been applied.</p>}
        <div className="row">
          <button type="submit" className="primary">Apply filters</button>
          <button type="reset" onClick={()=>{setProblem(''); pages.reset(); apply({});}}>Clear</button>
        </div>
      </form>
    </details>
    {!page ? <Waiting resource={audit} /> : <>
      <Coverage page={page} retry={audit.retry} />
      {page.coverage !== 'unavailable' && <section className="panel stack">
        {!page.items.length && <p>{filter==='pending' ? 'No decisions are awaiting a result.' : 'No matching events.'}</p>}
        {page.items.map(event => <details data-event={event.id} key={event.id} style={{overflowWrap:'anywhere'}}><summary>
          <strong>{decisionNames.get(event.action ?? "") ?? label(event.action || event.event)}</strong> · {event.event === "decision_applied" && event.outcome === event.action ? "Applied" : label(event.outcome)} · {utc(event.at)}
        </summary>
        <p>{label(event.actor)} · {label(event.environment)}</p>
        {event.target && <p>Target · {label(event.target)} {event.targetId}</p>}
        {event.reason && <p>Reason · {label(event.reason)}</p>}
        {event.nextState && <p>{label(event.priorState)} → {label(event.nextState)}</p>}
        <AuditLinks event={event} />
        <small>Reference · {event.requestId || event.id}</small>
        </details>)}
        <Pages pages={pages} next={page.next} />
      </section>}
    </>}
  </div>;
}
