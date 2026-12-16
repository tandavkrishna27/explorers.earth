import { useState } from 'react';
import { Link, NavLink, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { seedCategories, seedPageSize, seedStatuses, type SeedEditionSummary, type SeedPage, type SeedWorkspace, type SeedRow, type SeedRun } from '../../../tunes/shared/admin/seedWorkspace';
import { Avatar, Header, Notice, Select, Waiting } from './Common';
import { categories, label, useMemory, useRead, utc } from './ui';
import { GuestPreview, HistoricalEdition, ReviewHistory, SeedReview } from './SeedReview';
import { seedDraftPath, useSeedWorkspace, type Controls } from './seedWorkspace';
import { canSeed, useAdmin } from './session';

function EditionCounts({ edition, title }: { edition: SeedEditionSummary; title: string }) {
  return <details>
    <summary>{title} · {edition.listCount} lists · {edition.guideCount} guides · {edition.recommendationCount} recommendations</summary>
    <ul>
      {seedCategories.map(category => {
        const count = edition.categories[category];
        return <li key={category}>{categories[category]} · {category === 'guides' ? count?.guides ?? 0 : count?.lists ?? 0}
          {category === 'guides' ? ' guides' : ' lists · ' + (count?.recommendations ?? 0) + ' recommendations'}</li>;
      })}
    </ul>
  </details>;
}

function Queue({ accounts = false, paused }: { accounts?: boolean; paused: boolean }) {
  const [params] = useSearchParams();
  const id = params.get('draftId');
  const [filter, set] = useMemory(accounts ? 'seed:accounts' : 'seed:queue', { query: '', status: '', ownership: '', page: 1 });
  const selected = useRead<SeedRow>(id ? '/seeding/drafts/' + encodeURIComponent(id) : null);
  const result = useRead<SeedPage>(id === null ? '/seeding/query' : null, { ...filter, view: accounts ? 'inventory' : 'queue' }, filter.query ? 220 : 0);
  const back = accounts ? '/seeding/accounts' : '/seeding';
  if (id !== null) {
    if (!id) return <Notice title="Draft unavailable" />;
    const draft = selected.data;
    if (!draft) return <Waiting resource={selected} />;
    if (params.has('revision') && params.get('revision') !== String(draft.revision))
      return <Notice title="This edition has changed.">
        <Link to={seedDraftPath({ id, revision: draft.revision, accounts })}>Open latest draft</Link>
        <Link to={back}>{accounts ? 'Back to seeded accounts' : 'Back to queue'}</Link>
      </Notice>;
    return <SeedReview key={id + draft.status + draft.digest} draft={draft} refresh={selected.retry} accounts={accounts} paused={paused} />;
  }
  const page = result.data;
  const rows = page?.rows ?? [];
  return <>
    {accounts && <div className="between"><h2>Seeded accounts</h2><Link to="/accounts">All accounts</Link></div>}
    <div className="filters panel">
      <label>Search profiles<input type="search" value={filter.query} maxLength={160} placeholder="Name or @username"
        onChange={e => set({ ...filter, page: 1, query: e.target.value })} /></label>
      <Select name="Status" value={filter.status} set={status => set({ ...filter, page: 1, status })}
        choices={{ '': 'All statuses', ...Object.fromEntries(seedStatuses.map(status => [status, label(status)])) }} />
      <Select name="Ownership" value={filter.ownership} set={ownership => set({ ...filter, page: 1, ownership })}
        choices={{ '': 'Any ownership', claimed: 'Claimed', unclaimed: 'Unclaimed', ...(!accounts && { unpublished: 'Never published' }) }} />
    </div>
    {!page ? <Waiting resource={result} /> : <section className="panel stack">
      <h2>{accounts ? `${page.seeded} test publication records` : `${page.total} profiles · ${page.total - page.seeded} never published`}
        {' · '}{page.published} published in test · {page.claimed} claimed</h2>
      {rows.map(d => {
        const origin = { id: d.draftId, revision: d.reviewRevision, accounts };
        const review = seedDraftPath(origin);
        return <section aria-label={d.name} className="stack tight rule" key={d.draftId}>
          <div className="between">
            <Link className="row" to={review}>
              <Avatar name={d.name} /><div><strong>{d.name}</strong><small>{d.username && '@' + d.username + ' · '}{label(d.accountType)}</small></div>
            </Link>
            <div className="row">
              <span className="badge">{label(d.status)}</span>
              <span className="badge">{d.publicationStatus === 'unpublished' ? 'Never published' : label(d.publicationStatus) + ' in test'}</span>
              {d.ownership && d.ownership !== 'unpublished' && <span className="badge">{label(d.ownership)}</span>}
            </div>
          </div>
          <div className="row">
            <span>Review revision {d.reviewRevision}</span>
            {d.publishedRevision != null && <span>{d.published ? 'Published' : 'Withdrawn'} revision {d.publishedRevision}</span>}
            <small>Updated {utc(d.updatedAt)}</small>
          </div>
          {d.reviewEdition && <EditionCounts edition={d.reviewEdition} title={d.reviewRevision === d.publishedRevision ? 'Edition contents' : 'Review edition contents'} />}
          {d.publishedEdition && d.publishedRevision !== d.reviewRevision &&
            <EditionCounts edition={d.publishedEdition} title={d.published ? 'Published edition contents' : 'Withdrawn edition contents'} />}
          <div className="row">
            <Link to={review}>{!d.claimed && d.status === 'submitted' ? 'Review' :
              !d.claimed && !paused && d.status === 'approved' && d.publicationStatus !== 'withdrawn' ? 'Review for publication' : 'Open draft'}</Link>
            {d.guestPath && <Link to={d.guestPath} state={{ seedReview: origin }}>View test publication</Link>}
          </div>
        </section>;
      })}
      {!rows.length && <p className="muted">No matching profiles.</p>}
      {(filter.page > 1 || page.total > seedPageSize) && <nav className="between" aria-label="Profile pages">
        <button disabled={filter.page === 1} onClick={() => set({ ...filter, page: filter.page - 1 })}>Previous page</button>
        <span>Page {filter.page} of {Math.max(1, Math.ceil(page.total / seedPageSize))}</span>
        <button disabled={filter.page * seedPageSize >= page.total} onClick={() => set({ ...filter, page: filter.page + 1 })}>Next page</button>
      </nav>}
    </section>}
  </>;
}

function SuggestedProfiles({ items, update, pending }: Controls & { items: SeedWorkspace['opportunities'] }) {
  const [category, set] = useState('');
  const rows = items.filter(o => !category || o.category === category);
  return <>
    <div className="between"><h2>Suggested profiles</h2>
      <Select name="Category" value={category} set={set} choices={{ '': 'All categories',
        ...Object.fromEntries(items.map(o => [o.category, categories[o.category as keyof typeof categories] ?? label(o.category)])) }} /></div>
    {!rows.length && <Notice title="No matching suggestions" />}
    {rows.map(o => <section key={o.category + ':' + o.subject} className="panel stack tight">
      <div className="between">
        <h3>{o.displayName ?? 'Unnamed subject'}</h3>
        <span className="badge">{o.status === 'account_review' ? 'Review existing accounts' : label(o.status)}</span>
      </div>
      <p>{categories[o.category as keyof typeof categories] ?? label(o.category)} · {o.count} distinct recommending accounts · Threshold {o.threshold}</p>
      {o.status === 'manual_review' && <p>Verify the subject’s identity before preparing a profile.</p>}
      <div>
        <h4>Existing account matches</h4>
        {o.existingMatches.length > 0 && <ul>{o.existingMatches.map(handle =>
          <li key={handle}><a href={'/' + encodeURIComponent(handle)} target="_blank" rel="noreferrer">@{handle}</a></li>)}</ul>}
        {o.privateMatchCount > 0 && <p>{o.privateMatchCount} additional account {o.privateMatchCount === 1 ? 'match' : 'matches'} without a public profile.</p>}
        {o.existingMatches.length === 0 && o.privateMatchCount === 0 && <p>No existing account matches found.</p>}
      </div>
      <details><summary>Public evidence ({o.evidence.length})</summary>
        <ul>{o.evidence.map(entry => {
          const handle = entry.slice(1);
          return <li key={entry}><a href={'/' + encodeURIComponent(handle)} target="_blank" rel="noreferrer">@{handle}</a></li>;
        })}</ul>
      </details>
      <div className="between"><small>Checked {utc(o.updatedAt)}</small>
        <button disabled={pending} onClick={() => update({ dismiss: { category: o.category, subject: o.subject } })}>Dismiss</button></div>
    </section>)}
  </>;
}

const runUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function seedRunPath(clientId: string, runId: string) {
  return runUuid.test(clientId) && runUuid.test(runId)
    ? '/seeding/runs/' + clientId.toLowerCase() + '/' + runId.toLowerCase() : null;
}

function RunCard({ run, path }: { run: SeedRun; path?: string | null }) {
  const receipts = run.savedReceipts ?? [];
  const errors = run.errors ?? [];
  return <div className="stack tight rule">
    <div className="between">
      <div>
        {path ? <Link to={path} aria-label={'Open run ' + run.id + ' for client ' + run.clientId}><strong>{run.id}</strong></Link> : <strong>{run.id}</strong>}
        <small>{run.clientId} · {utc(run.startedAt)}</small>
      </div>
      <div className="row">{run.saved} saved <span className={run.failed ? 'badge bad' : 'badge'}>{run.failed} failed</span></div>
    </div>
    {receipts.length > 0 && <details><summary>Saved revisions</summary>
      <ul>{receipts.map(({ draftId, revision, currentRevision }) => <li key={draftId + ':' + revision}>
        {revision !== currentRevision && <span>Saved revision {revision} was superseded. </span>}
        <Link to={seedDraftPath({ id: draftId, revision: currentRevision, accounts: false })}>
          {revision === currentRevision ? 'Open saved revision ' : 'Open current revision '}{currentRevision}
        </Link>
      </li>)}</ul>
      {run.saved > receipts.length && <p>Showing {receipts.length} of {run.saved} saved revisions.</p>}
    </details>}
    {errors.length > 0 && <details><summary>Failure details</summary>
      {errors.map((error, index) => <p key={index}>{label(error.outcome)}{error.request && ' · ' + error.request}</p>)}
      {run.failed > errors.length && <p>Showing {errors.length} of {run.failed} failure details.</p>}
    </details>}
  </div>;
}

function Runs({ runs, links }: { runs: SeedRun[]; links: boolean }) {
  const [failed, set] = useMemory('seeding-run-failures-only', false);
  const rows = runs.filter(run => !failed || run.failed);
  return <section className="panel stack">
    <div className="between"><h2>Run history</h2><label className="row"><input type="checkbox" checked={failed}
      onChange={e => set(e.target.checked)} />Failures only</label></div>
    {!rows.length && <p>No matching runs.</p>}
    {rows.map(run => <RunCard key={run.clientId + ':' + run.id} run={run}
      path={links ? seedRunPath(run.clientId, run.id) : null} />)}
  </section>;
}

export function SeedRunDetail() {
  const { clientId = '', runId = '' } = useParams();
  const path = seedRunPath(clientId, runId);
  const resource = useRead<SeedRun>(path);
  const run = resource.data;
  const unavailable = <Notice title="Run unavailable" />;
  return <div className="stack">
    <Link to="/seeding/runs">Back to run history</Link>
    {path ? <>
      <Header title="Seeding run" resource={resource} />
      {run ? run.clientId === clientId.toLowerCase() && run.id === runId.toLowerCase()
        ? <section className="panel stack"><RunCard run={run} /></section>
        : unavailable : <Waiting resource={resource} />}
    </> : unavailable}
  </div>;
}

export function Seeding() {
  const { session } = useAdmin();
  const reviewHistory = canSeed(session) && session.capabilities.includes('audit');
  const { resource, pending, update, message } = useSeedWorkspace();
  const data = resource.data;
  return <div className="stack">
    <Header title="Seeding" resource={resource} />
    <div className="between"><p className="muted">Synthetic data only. Nothing goes live.{data?.paused && ' Seeding is paused.'}</p>
      <Link to="/settings/seeding">Seeding settings</Link></div>
    <nav className="tabs" aria-label="Seeding sections">
      <NavLink end to="/seeding">Review queue</NavLink>
      <NavLink to="/seeding/opportunities">Suggested profiles</NavLink>
      <NavLink to="/seeding/runs">Run history</NavLink>
      {reviewHistory && <NavLink to="/seeding/review-history">Edition review history</NavLink>}
      <NavLink to="/seeding/accounts">Seeded accounts</NavLink>
    </nav>
    {message && <p className="callout" role="status">{message}</p>}
    {!data ? <Waiting resource={resource} /> : <Routes>
      <Route index element={<Queue paused={data.paused} />} />
      <Route path="accounts" element={<Queue accounts paused={data.paused} />} />
      <Route path="opportunities" element={<SuggestedProfiles items={data.opportunities} pending={pending} update={update} />} />
      <Route path="runs" element={<Runs runs={data.runs} links={reviewHistory} />} />
      {reviewHistory && <>
        <Route path="review-history" element={<ReviewHistory />} />
        <Route path="review-history/:eventId" element={<HistoricalEdition />} />
      </>}
      <Route path="preview/:username" element={<GuestPreview />} />
      <Route path="*" element={<Notice title="Page unavailable" />} />
    </Routes>}
  </div>;
}
