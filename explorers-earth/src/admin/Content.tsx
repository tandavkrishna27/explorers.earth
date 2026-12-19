import { Search } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { ContentResults, contentSort, defaultDirection } from './ContentResults';
import { HeldContentHint, HoldReviews, ReviewTabs } from './HoldReviews';
import type { ContentFilter, ContentPage, ContentRow } from '../../../tunes/shared/admin/records';
import { Avatar, Coverage, Dates, Header, Pages, ResultLink, Select, Waiting } from './Common';
import { useAdmin } from './session';
import { categories, compact, itemPath, label, useMemory, usePages, useRead, utc } from './ui';

const types = { '': 'All content', list: 'Lists', guide: 'Guides', recommendation: 'Recommendations' };

function seededFilters(search: string) {
  const params = new URLSearchParams(search);
  const filter: ContentFilter = {};
  const type = params.get('type');
  const category = params.get('category');
  if (type && Object.keys(types).includes(type)) filter.type = type as ContentFilter['type'];
  if (category && Object.keys(categories).includes(category)) filter.category = category as ContentFilter['category'];
  for (const key of ['guestVisible', 'held'] as const) {
    if (params.has(key)) filter[key] = params.get(key) === 'true';
  }
  return filter;
}

function ContentResult({ row, memory, scopedVersion }: { row: ContentRow; memory: string; scopedVersion: boolean }) {
  return <ResultLink memory={memory} to={itemPath(row)} version={row.version} scopedVersion={scopedVersion}>
    <Avatar name={row.owner.name} profile={row.owner} />
    <div><strong>{row.title}</strong><small>{row.owner.name} · {categories[row.category]}</small></div>
    <div>{label(row.type)} · {row.size ?? 'Unknown'}
      <small>{[label(row.publication), row.archived && 'Archived', row.sample && 'Sample', row.held && 'On hold'].filter(Boolean).join(' · ')}</small>
    </div>
    <div><span className={row.guestVisible ? 'badge good' : 'badge'}>{row.guestVisible ? 'Public' : 'Restricted'}</span><small>{utc(row.updatedAt)}</small></div>
  </ResultLink>;
}

type LibraryProps = { accountId?: string; inspectionId?: string };

export function Content(props: LibraryProps) {
  const { search } = useLocation();
  const status = new URLSearchParams(search).get('reviews');
  if (!props.accountId && (status === 'due' || status === 'active')) return <HoldReviews status={status} />;
  return <Library {...props} />;
}

function Library({ accountId, inspectionId }: LibraryProps) {
  const { search } = useLocation();
  const { session } = useAdmin();
  const key = 'library:' + (accountId ?? search);
  const [filter, set] = useMemory<ContentFilter>(key, seededFilters(search));
  const pages = usePages(key + ':pages', filter);
  function change(next: ContentFilter) {
    pages.reset();
    set({ ...filter, ...next });
  }
  const { query, type, category, guestVisible, publication, held } = filter;
  const sort = filter.sort ?? 'updated';
  const direction = filter.direction ?? defaultDirection(sort);
  const [filtersOpen, setFiltersOpen] = useMemory(key + ':filters-open', !!search);
  function sortBy(next: keyof typeof contentSort) {
    change({ sort: next, direction: next === sort ? (direction === 'asc' ? 'desc' : 'asc') : defaultDirection(next) });
  }
  const result = useRead<ContentPage>('/content/query', compact({
    ...filter, query: query?.trim(), accountId: accountId ?? filter.accountId, inspectionId, cursor: pages.cursor,
  }), query ? 220 : 0);
  const data = result.data;

  return <div className="stack">
    {accountId ? <div className="between"><h2>Saved content</h2><button onClick={result.retry}>Refresh content</button></div>
      : <><Header title="Content" resource={result} /><ReviewTabs /></>}
    <div className="tabs">{Object.entries(types).map(([id, text]) => <button key={id}
      aria-current={id === (type ?? '') ? 'page' : undefined} onClick={() => change({ type: id as ContentFilter['type'] })}>{text}</button>)}</div>
    <section className="panel stack">
      <div className="search-field"><Search size={18} />
        <input type="search" value={query ?? ''} autoComplete="off" aria-label="Search content" placeholder="Title, link, @username or ID"
          onChange={e => change({ query: e.target.value })} /></div>
      <details className="filter-box" open={filtersOpen} onToggle={event => setFiltersOpen(event.currentTarget.open)}>
        <summary>Filters{Object.values(compact({ ...filter, query: '', type: '' })).length > 0 && ' · Active'}</summary>
        <div className="filters">
        {!accountId && <label>Owner<input placeholder="Account ID" value={filter.accountId ?? ''} autoComplete="off"
          onChange={e => change({ accountId: e.target.value })} /></label>}
        <Select name="Category" choices={{ '': 'All categories', ...categories }} value={category}
          set={v => change({ category: v as ContentFilter['category'] })} />
        <Select name="Visibility" value={guestVisible} set={v => change({ guestVisible: v ? v === 'true' : undefined })}
          choices={{ '': 'Any visibility', true: 'Public', false: 'Restricted' }} />
        <Select name="Publication" value={publication} set={v => change({ publication: v as ContentFilter['publication'] })}
          choices={{ '': 'Any status', draft: 'Draft', published: 'Published' }} />
        <Select name="Holds" value={held} set={v => change({ held: v ? v === 'true' : undefined })}
          choices={{ '': 'Any', true: 'On hold', false: 'No holds' }} />
        <Dates values={filter} change={change} />
        <Select name="Sort by" value={sort} set={v => {
          const next = v as keyof typeof contentSort;
          change({ sort: next, direction: defaultDirection(next) });
        }} choices={contentSort} />
        <Select name="Sort direction" value={direction} set={v => change({ direction: v as ContentFilter['direction'] })}
          choices={{ asc: 'Ascending', desc: 'Descending' }} />
        <button className="quiet" onClick={() => { pages.reset(); set({}); }}>Reset filters</button>
        </div>
      </details>
    </section>
    {!data ? <Waiting resource={result} /> : <>
      <Coverage page={data} retry={result.retry} />
      {data.coverage !== 'unavailable' && <>
        {held && !inspectionId && <HeldContentHint accountId={accountId ?? filter.accountId} type={type} />}
        <div className="between">
          <strong>{data.coverage === 'complete' ? data.total + (data.total === 1 ? ' result' : ' results') : 'Available results'}</strong>
          {!inspectionId && <small>
            {data.restrictedCount === null ? 'Public content only' : data.restrictedCount + ' restricted across this account'}
            {data.restrictedCount !== 0 && (session.capabilities.includes('privateInspection')
              ? ' · Inspect on the account to view private content' : ' · Private inspection is unavailable')}
          </small>}
        </div>
        {accountId && <section className="panel results">
          <div className="result-head"><span>Title · Owner</span><span>Type · Size</span><span>Visibility · Updated</span></div>
          {data.items.map(row => <ContentResult key={row.type + row.id} row={row} memory={key} scopedVersion={!!inspectionId} />)}
          {!data.items.length && data.coverage === 'complete' && <p className="empty">No matching content available.</p>}
          <Pages pages={pages} next={data.next} />
        </section>}
      </>}
    </>}
    {!accountId && data?.coverage !== 'unavailable' && <section className="panel results">
      <ContentResults rows={data?.items ?? []} memory={key} sort={sort} direction={direction} sortBy={sortBy} />
      {!data?.items.length && data?.coverage === 'complete' && <p className="empty">No matching content available.</p>}
      {data && <Pages pages={pages} next={data.next} />}
    </section>}
  </div>;
}
