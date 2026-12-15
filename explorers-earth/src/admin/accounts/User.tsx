import { ArrowLeft } from 'lucide-react';
import { Link, NavLink, useParams } from 'react-router-dom';
import type { AccountLink, UserRecord } from '../../../../tunes/shared/admin/records';
import { UserMessages } from '../support/Inbox';
import { useMessageOrigin } from '../support/queue';
import { Avatar, Breadcrumbs, Facts, Refresh, Waiting } from '../Common';
import { useMemory, useRead, utc } from '../ui';
import { Activity, Events } from './Activity';

function AccountLinks({ accounts }: { accounts: AccountLink[] }) {
  return accounts.length ? accounts.map(a => <Link className="record-link" key={a.id} to={'/accounts/' + a.id}>
    <Avatar name={a.name} profile={a} /><span>{a.name}<small>{a.handle && '@' + a.handle} · {a.type ?? 'Type not set'}</small></span>
  </Link>) : <p className="muted">No linked account</p>;
}

export function User() {
  const { id, '*': tab } = useParams();
  const path = '/users/' + encodeURIComponent(id ?? '');
  const result = useRead<UserRecord>(path);
  const [origin] = useMemory('origin:' + path, '/users');
  const message = useMessageOrigin();
  const user = result.data;
  return <div className="stack">
    <div className="between">{user ? <Breadcrumbs name={user.name} path={path} user origin={origin} /> : <span>Users &amp; accounts</span>}
      <Refresh retry={result.retry} at={result.updated} /></div>
    <div className="record-back"><Link className="row" to={message?.path ?? origin}><ArrowLeft size={16} />
      {message ? 'Back to message' : 'Back to results'}</Link></div>
    {!user ? <Waiting resource={result} /> : <>
      <div className="row record-title">
        <Avatar name={user.name} profile={user} />
        <div><div className="eyebrow">User</div><h1>{user.name}</h1><p>{user.email}</p></div>
        <span className={user.blocked ? 'badge bad' : 'badge good'}>{user.blocked ? 'Blocked' : 'Active'}</span>
      </div>
      <nav className="tabs" aria-label="User sections">
        <NavLink end state={message?.state} to={path}>Overview</NavLink>
        <NavLink state={message?.state} to={path + '/messages'}>Messages</NavLink>
        <NavLink state={message?.state} to={path + '/activity'}>Activity</NavLink>
      </nav>
      {tab === 'messages' ? <UserMessages userId={user.id} /> : tab === 'activity' ? <Activity path={path} /> : <div className="columns">
        <div className="stack">
          <section className="panel stack"><h2>Sign-in details</h2>
            <Facts rows={[['Providers', user.providers.join(', ') || 'Unknown'], ['Email', user.verified ? 'Verified' : 'Unverified'],
              ['Active sessions', user.activeSessions], ['Joined', utc(user.createdAt)], ['Last activity', utc(user.lastActivity)], ['User ID', user.id]]} />
          </section>
          <section className="panel stack"><h2>Recent activity</h2><Events page={user.activity} recent retry={result.retry} /></section>
        </div>
        <div className="stack">
          <section className="panel stack"><h2>Managed accounts</h2><AccountLinks accounts={user.accounts} />
            {user.accounts.length === 1 && <Link to={'/accounts/' + user.accounts[0].id + '/content'}>View content</Link>}
          </section>
          {!!user.formerAccounts.length && <section className="panel stack"><h2>Previous links · No access</h2>
            <AccountLinks accounts={user.formerAccounts} /></section>}
        </div>
      </div>}
    </>}
  </div>;
}
