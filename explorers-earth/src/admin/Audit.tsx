import { useState } from 'react';
import { uuid } from 'zod/mini';
import { Link, useLocation } from 'react-router-dom';
import type { Page } from '../../../tunes/shared/admin/contracts';
import { Coverage, Header, Pages, Waiting } from './Common';
import { label, useMemory, usePages, useRead, utc } from './ui';

type AuditRow = {
  id: string; at: string; event: string; outcome: string; actor: string; targetId?: string;
  requestId?: string; ticketId?: string; action?: string; environment?: string;
  priorState?: string; nextState?: string; reason: string | null; target: string | null;
};
const decisionNames = new Map([
  ['change_handle', 'Change username'], ['change_type', 'Change account type'],
  ['verify', 'Verify account'], ['revoke_verification', 'Revoke verification'],
]);

const tabs = { all: 'All events', actions: 'Decisions', pending: 'Pending results', access: 'Access history', support: 'Support' };
const fields = { from: 'From (UTC)', to: 'Until (UTC)', target: 'Target', action: 'Action', outcome: 'Outcome', ticket: 'Ticket ID' };
function timestamp(date: string | undefined) {
  return date ? new Date(date + 'Z').toISOString() : undefined;
}

export function Audit() {
  const { search } = useLocation();
  const [problem, setProblem] = useState('');
  const initial = new URLSearchParams(search).get('filter');
  const [filter, select] = useMemory('audit:' + search, initial && Object.prototype.hasOwnProperty.call(tabs, initial) ? initial : 'all');
  const [values, apply] = useMemory<Record<string, string>>('audit:fields', {});
  const pages = usePages('audit:pages', { filter, values });
  const audit = useRead<Page<AuditRow>>('/audit', { filter, cursor: pages.cursor, ...values,
    from: timestamp(values.from), to: timestamp(values.to) });
  const page = audit.data;
  return <div className="stack">
    <Header title="Audit" resource={audit} />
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
        {page.items.map(event => <details key={event.id} style={{overflowWrap:'anywhere'}}><summary>
          <strong>{decisionNames.get(event.action ?? "") ?? label(event.action || event.event)}</strong> · {event.event === "decision_applied" && event.outcome === event.action ? "Applied" : label(event.outcome)} · {utc(event.at)}
        </summary>
        <p>{label(event.actor)} · {label(event.environment)}</p>
        {event.target && <p>Target · {label(event.target)} {event.targetId}</p>}
        {event.reason && <p>Reason · {label(event.reason)}</p>}
        {event.nextState && <p>{label(event.priorState)} → {label(event.nextState)}</p>}
        {event.ticketId && <p><Link to={'/inbox/'+event.ticketId}>View related ticket</Link></p>}
        <small>Reference · {event.requestId || event.id}</small>
        </details>)}
        <Pages pages={pages} next={page.next} />
      </section>}
    </>}
  </div>;
}
