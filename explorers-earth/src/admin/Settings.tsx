import { useState } from 'react';
import { Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { post } from './api';
import { Facts, Header, Modal, Waiting } from './Common';
import { SeedSettings } from './Seeding';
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
  const seeding = canSeed(session) && pathname === '/settings/seeding';
  const access = useRead<AccessDetails>(seeding ? null : '/access');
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
  return <div className="stack">
    <Header title="Settings" resource={access} />
    <nav className="tabs" aria-label="Settings sections">
      <NavLink end to="/settings">Access</NavLink><NavLink to="/settings/sessions">Sessions</NavLink>
      {canSeed(session) && <NavLink to="/settings/seeding">Seeding</NavLink>}
    </nav>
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
