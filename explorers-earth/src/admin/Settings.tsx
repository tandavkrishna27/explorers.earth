import { useState } from 'react';
import { Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { post } from './api';
import { Facts, Header, Modal, Waiting } from './Common';
import type { SeedPauseReason, SeedWorkspace } from '../../../tunes/shared/admin/seedWorkspace';
import { useSeedWorkspace, type Controls } from './seedWorkspace';
import { canSeed, useAdmin } from './session';
import { label, useRead, utc } from './ui';

export type AccessDetails = {
  email: string; approvedAt: string; lastSignInAt: string;
  sessions: { id: string; current: boolean; device: string; browser: string; startedAt: string; lastActivityAt: string; expiresAt: string }[];
  history: { event: string; at: string; outcome: string }[];
};

export function Settings() {
  const { session, lock } = useAdmin();
  const { pathname } = useLocation();
  const seedingEnabled = canSeed(session);
  const seeding = seedingEnabled && pathname === '/settings/seeding';
  const integrations = pathname === '/settings/integrations';
  const access = useRead<AccessDetails>(seeding || integrations ? null : '/access');
  const [targets, setTargets] = useState<AccessDetails['sessions']>([]);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);
  const data = access.data;
  const others = data?.sessions.filter(s => !s.current) ?? [];
  const close = () => { if (!pending) setTargets([]); };

  async function revoke() {
    if (pending) return;
    setPending(true);
    setFailure(false);
    try {
      for (const device of targets) await post('/sessions/revoke', { sessionId: device.id });
    } catch { setFailure(true); }
    finally {
      setTargets([]);
      setPending(false);
      access.retry();
    }
  }

  if (seeding) return <SeedSettings />;
  if (integrations) return <SettingsIntegrations seedingEnabled={seedingEnabled} />;
  return <div className="stack">
    <Header title="Settings" resource={access} />
    <SettingsTabs seedingEnabled={seedingEnabled} />
    {failure && <div role="alert" className="callout">Could not confirm every sign-out. Review the active sessions before retrying.</div>}
    {!data ? <Waiting resource={access} /> : pathname.endsWith('/sessions') ? <>
      <div className="between"><h2>Active admin sessions</h2>
        {others.length > 0 && <button onClick={() => setTargets(others)}>End all other sessions</button>}
      </div>
      {[...data.sessions].sort((a,b) => Number(b.current) - Number(a.current)).map(device =>
        <section key={device.id} className="panel stack">
          <div className="between">
            <h3 className="row">{/phone|mobile/i.test(device.device) ? <Smartphone /> : <Laptop />}
              {device.browser} · {device.device}{device.current && <span className="badge good">This session</span>}</h3>
            {device.current ? <button onClick={lock}>Sign out of Super Admin</button> :
              <button onClick={() => setTargets([device])}>End session</button>}
          </div>
          <Facts rows={[['Started', utc(device.startedAt)], ['Last activity', utc(device.lastActivityAt)], ['Expires', utc(device.expiresAt)]]} />
        </section>)}
    </> : <>
      <section className="panel stack">
        <div className="between"><h2 className="row"><ShieldCheck size={21} /> Approved Google account</h2><span className="badge good">Active</span></div>
        <strong>{data.email}</strong>
        <p className="muted">Only this Google account can open Super Admin. Creator accounts and support tickets cannot grant access.</p>
        <Facts rows={[['Role', 'Founder'], ['Environment', label(session.environment)], ['Approved', utc(data.approvedAt)], ['Last sign-in', utc(data.lastSignInAt)]]} />
        <details><summary>Replacing the approved address</summary>
          <p>Ask the deployment operator to disable access, verify ownership independently, and approve the new Google account. All previous sessions must end first.</p>
        </details>
      </section>
      <section className="panel stack"><h2>Access history</h2>
        {!data.history.length && <p className="muted">No access events available.</p>}
        {data.history.map((event, index) => <div className="between rule" key={index}>
          <strong>{label(event.event)}</strong><span>{label(event.outcome)}</span><small>{utc(event.at)}</small>
        </div>)}
      </section>
    </>}
    {targets.length > 0 && <Modal title="End admin access?" close={close}>
      <p>{label(session.environment)} · {targets.map(t => t.browser + ' on ' + t.device).join(', ')}</p>
      <p className="muted">These devices will need to sign in again. Ordinary Explorers tabs stay signed in.</p>
      <div className="row"><button disabled={pending} onClick={close}>Cancel</button>
        <button className="primary" disabled={pending} onClick={revoke}>{pending ? 'Ending…' : 'Confirm'}</button>
      </div>
    </Modal>}
  </div>;
}

function SettingsTabs({ seedingEnabled }: { seedingEnabled: boolean }) {
  return <nav className="tabs" aria-label="Settings sections">
    <NavLink end to="/settings">Access</NavLink>
    <NavLink to="/settings/sessions">Sessions</NavLink>
    <NavLink to="/settings/integrations">Integrations</NavLink>
    {seedingEnabled && <NavLink to="/settings/seeding">Seeding</NavLink>}
  </nav>;
}

function SettingsIntegrations({ seedingEnabled }: { seedingEnabled: boolean }) {
  return <div className="stack">
    <h1>Settings</h1>
    <SettingsTabs seedingEnabled={seedingEnabled} />
    <section className="panel stack">
      <div className="between">
        <h2>Seeding MCP</h2>
        <span className="badge">{seedingEnabled ? 'Synthetic test only' : 'Unavailable'}</span>
      </div>
      <p className="muted">{seedingEnabled
        ? 'This workspace supports synthetic seeding rehearsals. External connections are unavailable.'
        : 'External seeding connections are unavailable for this workspace.'}</p>
    </section>
  </div>;
}

function SeedSettings() {
  const { resource, pending, update, message } = useSeedWorkspace();
  return <div className="stack">
    <Header title="Settings" resource={resource} />
    <SettingsTabs seedingEnabled />
    {message && <p role="status" className="callout">{message}</p>}
    {resource.data ? <ControlsPanel data={resource.data} pending={pending} update={update} /> : <Waiting resource={resource} />}
  </div>;
}

const pauseReasons: Record<SeedPauseReason, string> = {
  operator_requested: 'Routine change',
  maintenance: 'Maintenance',
  investigation: 'Investigating a seeding issue',
};

function ControlsPanel({ data, pending, update }: Controls & { data: SeedWorkspace }) {
  const [client, select] = useState('');
  const [pauseReason, setPauseReason] = useState<SeedPauseReason>('operator_requested');
  return <>
    <section className="panel stack">
      <div className="between">
        <h2>Test seeding · {data.paused ? 'Paused' : 'Active'}</h2>
        <button aria-describedby="seed-pause-effects" disabled={pending} onClick={() => update({ paused: !data.paused, pauseReason })}>
          {data.paused ? 'Resume' : 'Pause'} seeding
        </button>
      </div>
      <label>Reason for changing seeding
        <select value={pauseReason} onChange={event => setPauseReason(event.target.value as SeedPauseReason)}>
          {Object.entries(pauseReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {data.lastPauseChange && <p className="muted">
        {data.lastPauseChange.paused ? 'Paused' : 'Resumed'} by {data.lastPauseChange.actor} · {utc(data.lastPauseChange.at)} · {pauseReasons[data.lastPauseChange.reason]}
      </p>}
      <p className="muted" id="seed-pause-effects">
        Pausing seeding blocks agent calls, approvals, and publishing. You can still review drafts,
        request changes, and withdraw published editions. Published test pages stay available until withdrawn.
        External agent schedules keep running and must be paused in the agent client.
      </p>
      <Link to="/seeding">Open review queue</Link>
    </section>
    <form className="panel stack" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      update({ thresholds: Object.fromEntries(Object.keys(data.thresholds).map(key => [key, Number(fields.get(key))])) });
    }}>
      <h2>Suggested profile thresholds</h2>
      <p className="muted" id="seed-threshold-rules">
        Thresholds count eligible public accounts once per Instagram identity, Google Place ID, canonical app, or catalog product.
        Recommendations from seeded accounts are excluded. Each business branch counts separately.
      </p>
      <div className="filters">
        {Object.entries(data.thresholds).map(([key, count]) => <label key={key}>{label(key)}
          <input name={key} type="number" required min={1} max={10000} defaultValue={count} aria-describedby="seed-threshold-rules" /></label>)}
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
