import { Link, useLocation } from 'react-router-dom';
import type { Page } from '../../../tunes/shared/admin/contracts';
import { Coverage, Header, Pages, Waiting } from './Common';
import { label, useMemory, usePages, useRead, utc } from './ui';

type AuditRow = {
  id: string; at: string; event: string; outcome: string; actor: string; targetId?: string;
  requestId?: string; ticketId?: string; action?: string; environment?: string;
  priorState?: string; nextState?: string; reason: string | null; target: string | null;
};
const tabs = { all: 'All events', actions: 'Decisions', pending: 'Pending results', access: 'Access history', support: 'Support' };
const fields = { from: 'From (UTC)', to: 'Until (UTC)', target: 'Target', action: 'Action', outcome: 'Outcome', ticket: 'Ticket ID' };
function timestamp(date: string | undefined) {
  return date ? new Date(date + 'Z').toISOString() : undefined;
}

export function Audit() {
  const { search } = useLocation();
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
      <form className="stack" key={JSON.stringify(values)} onSubmit={e => {
        e.preventDefault();
        const active: Record<string,string> = {};
        new FormData(e.currentTarget).forEach((v,k) => {if (String(v).trim()) active[k] = String(v).trim();});
        pages.reset(); apply(active);
      }}>
        <div className="row">{Object.entries(fields).map(([key, title]) => <label key={key} style={{display:'grid',gap:4,minWidth:0,maxWidth:'100%'}}>
          {title}<input autoComplete="off" type={['from','to'].includes(key) ? 'datetime-local' : 'text'} name={key}
            maxLength={160} defaultValue={values[key] ?? ''} style={{minWidth:0,maxWidth:'100%'}} />
        </label>)}</div>
        <div className="row">
          <button type="submit" className="primary">Apply filters</button>
          <button type="reset" onClick={()=>{pages.reset(); apply({});}}>Clear</button>
        </div>
      </form>
    </details>
    {!page ? <Waiting resource={audit} /> : <>
      <Coverage page={page} retry={audit.retry} />
      {page.coverage !== 'unavailable' && <section className="panel stack">
        {!page.items.length && <p>{filter==='pending' ? 'No decisions are awaiting a result.' : 'No matching events.'}</p>}
        {page.items.map(event => <details key={event.id} style={{overflowWrap:'anywhere'}}><summary>
          <strong>{label(event.action || event.event)}</strong> · {label(event.outcome)} · {utc(event.at)}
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
