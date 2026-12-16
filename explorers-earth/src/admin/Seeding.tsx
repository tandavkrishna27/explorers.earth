import { useState } from 'react';
import { Link, NavLink, Route, Routes, useSearchParams } from 'react-router-dom';
import { seedPageSize, seedStatuses, type SeedPage, type SeedWorkspace, type SeedRow, type SeedLocation } from '../../../tunes/shared/admin/seedWorkspace';
import { AdminError, post } from './api';
import { Avatar, Header, Modal, Notice, Select, Waiting } from './Common';
import { label, useMemory, useRead, utc } from './ui';
import { SeedReview, GuestPreview } from './SeedReview';

type Change = Partial<Pick<SeedWorkspace, 'paused' | 'thresholds'>> & {
  link?: SeedLocation & {operatorReviewed:true};
  unlink?: Pick<SeedLocation,"username"|"placeId">;
  revokeClientId?: string;
  dismiss?: { category: string; subject: string };
};

function useWorkspace() {
  const resource = useRead<SeedWorkspace>('/seeding');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  async function update(change: Change) {
    if (pending || !resource.data) return;
    setPending(true);
    setMessage('');
    try {
      await post('/seeding/settings', { version: resource.data.version, ...change });
      setMessage(change.dismiss ? 'Opportunity dismissed.' : 'Settings updated.');
      resource.retry();
    } catch (error) {
      setMessage(error instanceof AdminError && error.status === 403
        ? 'Lock and sign in again to verify your identity.'
        : 'Could not confirm the change. Refresh before retrying.');
    } finally { setPending(false); }
  }
  return { resource, pending, update, message };
}
type Controls = Pick<ReturnType<typeof useWorkspace>, 'pending' | 'update'>;

export function SeedSettings() {
  const { resource, pending, update, message } = useWorkspace();
  return <div className="stack">
    <Header title="Settings" resource={resource} />
    <nav className="tabs" aria-label="Settings sections">
      <NavLink end to="/settings">Access</NavLink><NavLink to="/settings/sessions">Sessions</NavLink>
      <NavLink to="/settings/seeding">Seeding</NavLink>
    </nav>
    {message && <p role="status" className="callout">{message}</p>}
    {resource.data ? <ControlsPanel data={resource.data} pending={pending} update={update} /> : <Waiting resource={resource} />}
  </div>;
}

function ControlsPanel({ data, pending, update }: Controls & { data: SeedWorkspace }) {
  const [client, select] = useState('');
  return <>
    <section className="panel between">
      <div><h2>Test seeding · {data.paused ? 'Paused' : 'Active'}</h2><Link to="/seeding">Open review queue</Link></div>
      <button disabled={pending} onClick={() => update({ paused: !data.paused })}>{data.paused ? 'Resume' : 'Pause'} seeding</button>
    </section>
    <form className="panel stack" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      update({ thresholds: Object.fromEntries(Object.keys(data.thresholds).map(key => [key, Number(fields.get(key))])) });
    }}>
      <h2>Opportunity thresholds</h2>
      <p className="muted">Minimum distinct recommending accounts per subject. Each branch counts separately.</p>
      <div className="filters">
        {Object.entries(data.thresholds).map(([key, count]) => <label key={key}>{label(key)}
          <input name={key} type="number" required min={1} defaultValue={count} /></label>)}
        <button disabled={pending}>Save thresholds</button>
      </div>
    </form>
    <section className="panel stack">
      <h2>Clients</h2>
      {!data.clients.length && <p>No clients configured.</p>}
      {data.clients.map(c => <div className="between rule" key={c.id}>
        <div><strong>{c.id}</strong><small>{c.scopes.join(' · ') || 'No scopes'}</small>
          <small>{c.lastActivity ? 'Last active ' + utc(c.lastActivity) : 'No activity'}</small></div>
        <span className="badge">{c.revoked ? 'Revoked' : c.enabled ? 'Enabled' : 'Paused'}</span>
        {!c.revoked && <button disabled={pending} onClick={() => select(c.id)}>Revoke access</button>}
      </div>)}
    </section>
    <Branches data={data} update={update} pending={pending} />
    {client && <Modal title="Revoke client access?" close={() => select('')}>
      <p>{client} will lose access to seeding.</p>
      <div className="row"><button data-initial-focus onClick={() => select('')}>Cancel</button>
        <button disabled={pending} onClick={() => { update({ revokeClientId: client }); select(''); }}>Confirm revocation</button></div>
    </Modal>}
  </>;
}

function Branches({ data, update, pending }: Controls & {data:SeedWorkspace}) {
  const [target, set] = useState<{username:string;placeId:string}>();
  return <section className="panel stack">
    <h2>Business locations</h2>
    <p>Link a catalog place to its operator. This keeps recommendations and counts separate for each branch.</p>
    {data.locations?.map(b => <div key={b.placeId} className="between rule">
      <div><strong>{b.label} · @{b.username}{b.primary ? ' · Primary' : ''}</strong>
        <small>{b.address} · {b.placeId}</small></div>
      <button disabled={pending} onClick={() => set({username:b.username,placeId:b.placeId})}>Unlink</button>
    </div>)}
    <details><summary>Link a business location</summary>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const text = (name:string) => String(fields.get(name)).trim();
      update({link:{username:text('username').replace(/^@/, ''),placeId:text('placeId'),label:text('label'),
        address:text('address'),mapsUrl:text('mapsUrl'),primary:fields.has('primary'),operatorReviewed:true}});
    }}>
      <div className="filters">
        <label>Business username<input required name="username" /></label>
        <label>Google Place ID<input required name="placeId" /></label>
        <label>Branch name<input required name="label" /></label>
        <label>Address<input required name="address" /></label>
        <label>Google Maps URL<input required type="url" name="mapsUrl" /></label>
      </div>
      <label className="row"><input type="checkbox" name="primary" />Primary location</label>
      <label className="row"><input type="checkbox" required />I verified that this business operates this location.</label>
      <button disabled={pending}>Link location</button>
    </form></details>
    {target && <Modal title="Unlink location?" close={() => set(undefined)}>
      <p>Remove {target.placeId} from @{target.username}?</p>
      <button data-initial-focus onClick={() => set(undefined)}>Cancel</button>
      <button disabled={pending} onClick={() => {update({unlink:target});set(undefined);}}>Confirm unlink</button>
    </Modal>}
  </section>;
}

function Queue({ accounts = false }: { accounts?: boolean }) {
  const [params] = useSearchParams();
  const id = params.get('draftId');
  const [filter, set] = useMemory(accounts ? 'seed:accounts' : 'seed:queue', { query: '', status: '', ownership: '', page: 1 });
  const selected = useRead<SeedRow>(id ? '/seeding/drafts/' + encodeURIComponent(id) : null);
  const result = useRead<SeedPage>(id === null ? '/seeding/query' : null, filter, filter.query ? 220 : 0);
  if (id !== null) {
    if (!id) return <Notice title="Draft unavailable" />;
    const draft = selected.data;
    if (!draft) return <Waiting resource={selected} />;
    if (params.has('revision') && params.get('revision') !== String(draft.revision))
      return <Notice title="This edition has changed. Open the latest draft from the review queue." />;
    return <SeedReview key={id + draft.status + draft.digest} draft={draft} refresh={selected.retry} />;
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
        choices={{ '': 'Any owner', claimed: 'Claimed', unclaimed: 'Unclaimed' }} />
    </div>
    {!page ? <Waiting resource={result} /> : <section className="panel stack">
      <h2>{page.total} profiles · {page.published} published in test · {page.claimed} claimed</h2>
      {rows.map(d => <div className="between rule" key={d.draftId}>
        <Link className="row" to={'/seeding?draftId=' + encodeURIComponent(d.draftId)}>
          <Avatar name={d.name} /><div><strong>{d.name}</strong><small>@{d.username} · {label(d.accountType)}</small></div>
        </Link>
        <div><span className="badge">{label(d.status)}</span> {d.claimed && 'Claimed'}
          <small>Revision {d.revision} · {utc(d.updatedAt)}</small></div>
      </div>)}
      {!rows.length && <p className="muted">No matching profiles.</p>}
      {(filter.page > 1 || page.total > seedPageSize) && <nav className="between" aria-label="Profile pages">
        <button disabled={filter.page === 1} onClick={() => set({ ...filter, page: filter.page - 1 })}>Previous page</button>
        <span>Page {filter.page} of {Math.max(1, Math.ceil(page.total / seedPageSize))}</span>
        <button disabled={filter.page * seedPageSize >= page.total} onClick={() => set({ ...filter, page: filter.page + 1 })}>Next page</button>
      </nav>}
    </section>}
  </>;
}

function Opportunities({ items, update, pending }: Controls & { items: SeedWorkspace['opportunities'] }) {
  const [category, set] = useState('');
  const rows = items.filter(o => !category || o.category === category);
  return <>
    <div className="between"><h2>Opportunities</h2>
      <Select name="Category" value={category} set={set} choices={{ '': 'All categories',
        ...Object.fromEntries(items.map(o => [o.category, label(o.category)])) }} /></div>
    {!rows.length && <Notice title="No opportunities" />}
    {rows.map(o => <section key={o.category + ':' + o.subject} className="panel stack tight">
      <div className="between"><h3>{o.subject}</h3><span className="badge">{label(o.status)}</span></div>
      <p>{label(o.category)} · {o.count} distinct recommending accounts</p>
      <details><summary>Public evidence ({o.evidence.length})</summary>
        {o.evidence.map((entry, i) => <p key={i}>{entry}</p>)}</details>
      <div className="between"><small>Checked {utc(o.updatedAt)}</small>
        <button disabled={pending} onClick={() => update({ dismiss: { category: o.category, subject: o.subject } })}>Dismiss</button></div>
    </section>)}
  </>;
}

function Runs({ runs }: { runs: SeedWorkspace['runs'] }) {
  const [failed, set] = useState(false);
  const rows = runs.filter(run => !failed || run.failed);
  return <section className="panel stack">
    <div className="between"><h2>Run history</h2><label className="row"><input type="checkbox" checked={failed}
      onChange={e => set(e.target.checked)} />Failures only</label></div>
    {!rows.length && <p>No matching runs.</p>}
    {rows.map(run => <div key={run.clientId + run.id} className="between rule">
      <div><strong>{run.id}</strong><small>{run.clientId} · {utc(run.startedAt)}</small></div>
      <div className="row">{run.saved} saved <span className={run.failed ? 'badge bad' : 'badge'}>{run.failed} failed</span></div>
      {!!run.errors?.length && <details><summary>Failure details</summary>
        {run.errors.map(e => <p key={e.request}>{label(e.outcome)} · {e.request}</p>)}</details>}
    </div>)}
  </section>;
}

export function Seeding() {
  const { resource, pending, update, message } = useWorkspace();
  const data = resource.data;
  return <div className="stack">
    <Header title="Seeding" resource={resource} />
    <div className="between"><p className="muted">Synthetic data only. Nothing goes live.{data?.paused && ' Seeding is paused.'}</p>
      <Link to="/settings/seeding">Seeding settings</Link></div>
    <nav className="tabs" aria-label="Seeding sections">
      <NavLink end to="/seeding">Review queue</NavLink>
      <NavLink to="/seeding/opportunities">Opportunities</NavLink>
      <NavLink to="/seeding/runs">Run history</NavLink>
      <NavLink to="/seeding/accounts">Seeded accounts</NavLink>
    </nav>
    {message && <p className="callout" role="status">{message}</p>}
    {!data ? <Waiting resource={resource} /> : <Routes>
      <Route index element={<Queue />} />
      <Route path="accounts" element={<Queue accounts />} />
      <Route path="opportunities" element={<Opportunities items={data.opportunities} pending={pending} update={update} />} />
      <Route path="runs" element={<Runs runs={data.runs} />} />
      <Route path="preview/:username" element={<GuestPreview />} />
      <Route path="*" element={<Notice title="Page unavailable" />} />
    </Routes>}
  </div>;
}
