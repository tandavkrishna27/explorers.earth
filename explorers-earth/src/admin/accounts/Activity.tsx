import type { HistoryFilter, HistoryPage } from '../../../../tunes/shared/admin/records';
import { Coverage, Dates, Pages, Select, Waiting } from '../Common';
import { compact, label, useMemory, usePages, useRead, utc } from '../ui';

export function Events({ page, recent, retry }: { page: HistoryPage; recent?: boolean; retry: () => void }) {
  return <div className="stack">
    <Coverage page={page} retry={retry} />
    {page.coverage !== 'unavailable' && <>
      {!recent && <small>{page.coverageStart ? 'Reliable coverage from ' + utc(page.coverageStart) : 'Start of reliable coverage unknown'}</small>}
      {!page.items.length && <p className="muted">No recorded activity in this view.</p>}
      {page.items.slice(0, recent ? 3 : undefined).map(event =>
        <div key={event.source + event.id} className="between rule">
          <div><strong>{label(event.event)}</strong>
            <small>{label(event.actor)} · {utc(event.at)}</small>
            {!recent && <small>Reference · {event.id}{event.reason && ' · ' + label(event.reason)}</small>}
          </div>
          <span className="badge">{label(event.outcome)}</span>
        </div>)}
    </>}
  </div>;
}

export function Activity({ path }: { path: string }) {
  const [filter, set] = useMemory<HistoryFilter>(path + ':history', {});
  const pages = usePages(path + ':pages', filter);
  function change(changes: HistoryFilter) {
    pages.reset();
    set({ ...filter, ...changes });
  }
  const result = useRead<HistoryPage>(path + '/activity', compact({ ...filter, cursor: pages.cursor }), filter.query ? 220 : 0);
  return <section className="panel stack">
    <div className="between"><h2>Activity</h2><button onClick={result.retry}>Refresh history</button></div>
    <input type="search" aria-label="Search activity" placeholder="Search summary or reference" autoComplete="off"
      value={filter.query ?? ''} onChange={e => change({ query: e.target.value })} />
    <div className="filters">
      <Select name="Actor" value={filter.actor} set={actor => change({ actor })}
        choices={{ '': 'All actors', founder: 'Founder', user: 'User', system: 'System' }} />
      <label>Action<input value={filter.event ?? ''} placeholder="Event code" onChange={e => change({ event: e.target.value })} /></label>
      <label>Outcome<input value={filter.outcome ?? ''} placeholder="Any outcome" onChange={e => change({ outcome: e.target.value })} /></label>
      <Dates values={filter} change={change} />
      <Select name="Order" value={filter.order ?? 'newest'} set={order => change({ order: order as HistoryFilter['order'] })}
        choices={{ newest: 'Newest first', oldest: 'Oldest first' }} />
      <button className="quiet" onClick={() => { pages.reset(); set({}); }}>Reset filters</button>
    </div>
    {!result.data ? <Waiting resource={result} /> : <>
      <Events page={result.data} retry={result.retry} />
      <Pages pages={pages} next={result.data.next} />
    </>}
  </section>;
}
