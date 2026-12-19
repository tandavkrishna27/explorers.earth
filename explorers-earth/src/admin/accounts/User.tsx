import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, NavLink, useParams } from 'react-router-dom';
import type { AccountLink, AccountRow, HistoryPage, UserRecord } from '../../../../tunes/shared/admin/records';
import { UserMessages } from '../support/Inbox';
import { useMessageOrigin } from '../support/queue';
import { Avatar, Breadcrumbs, Facts, Refresh, Waiting } from '../Common';
import { label, useLookup, useMemory, useRead, utc } from '../ui';
import { Activity, Events } from './Activity';

type StatusRow = Pick<AccountRow, 'id' | 'status'>;

function AccountLinks({ accounts, rows }: { accounts: AccountLink[]; rows?: StatusRow[] }) {
  return accounts.length ? accounts.map(a => {
    const status = rows?.find(row => row.id === a.id)?.status;
    return <Link className="record-link" key={a.id} to={'/accounts/' + a.id + '/account'}>
      <Avatar name={a.name} profile={a} /><span>{a.name}
        <small>{a.handle ? '@' + a.handle : 'No username'} · {a.type ?? 'Type not set'}</small>
        <small>Account ID · {a.id}</small>
        <small>{rows ? status ? label(status) : 'Status unavailable' : 'Checking status…'}</small>
      </span>
    </Link>;
  }) : <p className="muted">No linked account</p>;
}

function Memberships({ user }: { user: UserRecord }) {
  const count = user.accounts.length;
  const [page, setPage] = useState<{ cursor?: string; matches: StatusRow[] }>({ matches: [] });
  const lookup = useLookup(count || user.formerAccounts.length ? { query: user.id, accountCursor: page.cursor } : null);
  const current = lookup.data?.accounts;
  const rows = current || lookup.error || page.cursor ? [...(current?.items ?? []), ...page.matches] : undefined;
  const linked = new Set([...user.accounts, ...user.formerAccounts].map(a => a.id));
  const statuses = new Map<string, StatusRow>();
  for (const {id, status} of rows ?? []) {
    if (linked.has(id) && !statuses.has(id)) statuses.set(id, { id, status });
  }
  const missing = statuses.size < linked.size;
  const next = current?.next;
  return <div className="stack">
    <section className="panel stack"><h2>Managed accounts ({count})</h2>
      {count > 1 && <p className="callout">Ownership needs review · Multiple memberships</p>}
      <AccountLinks accounts={user.accounts} rows={rows} />
    </section>
    {!!user.formerAccounts.length && <section className="panel stack"><h2>Previous links · No access</h2>
      <AccountLinks accounts={user.formerAccounts} rows={rows} /></section>}
    {missing && next && next !== page.cursor &&
      <button onClick={() => setPage({ cursor: next, matches: Array.from(statuses.values()) })}>Load more account statuses</button>}
    {!!lookup.error && <button onClick={lookup.retry}>Retry account statuses</button>}
  </div>;
}

function AccessDetails({ user, path }: { user: UserRecord; path: string }) {
  const history = useRead<HistoryPage>(path + '/activity', { event: 'sign_in' });
  const [feedback, setFeedback] = useState('');
  async function copyId() {
    try {
      await navigator.clipboard.writeText(user.id);
      setFeedback('User ID copied');
    } catch { setFeedback('Clipboard unavailable. Select the user ID to copy it.'); }
  }
  return <section className="panel stack"><h2>Access &amp; Security</h2>
    <Facts rows={[['Providers', user.providers.join(', ') || 'Unknown'], ['Email', user.verified ? 'Verified' : 'Unverified'],
      ['Active sessions', user.activeSessions], ['Joined', utc(user.createdAt)], ['Last activity', utc(user.lastActivity)], ['User ID', user.id]]} />
    <small>Only the active session count is available. Individual session details are restricted.</small>
    <div className="row"><button onClick={copyId}>Copy user ID</button>
      <Link to={path + '/messages'}>Review support tickets</Link></div>
    {feedback && <small role="status">{feedback}</small>}
    <h3>Sign-in history</h3>
    {history.data ? <Events page={history.data} recent retry={history.retry} /> : <Waiting resource={history} />}
  </section>;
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
          <AccessDetails user={user} path={path} />
          <section className="panel stack"><h2>Recent activity</h2><Events page={user.activity} recent retry={result.retry} /></section>
        </div>
        <Memberships key={user.id} user={user} />
      </div>}
    </>}
  </div>;
}
