import { canSeed, useAdmin } from '../session';
import { Search } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import type { AccountRow, LookupInput, UserRow } from '../../../../tunes/shared/admin/records';
import { Avatar, Coverage, Dates, Header, Pages, ResultLink, Select, Waiting } from '../Common';
import { compact, useLookup, useMemory, usePages, utc } from '../ui';

const managerStates = { connected: 'Connected', disconnected: 'Disconnected', unclaimed: 'Unclaimed', unknown: 'Unknown', conflict: 'Conflict' };
const match: Record<string, string> = {
  prior_handle: 'Previous username', former_manager: 'Former manager', manager: 'Linked manager',
  current_manager: 'Current manager', previous_login: 'Previous login', pending: 'Verified pending link',
};

function AccountResult({ row }: { row: AccountRow }) {
  return <ResultLink memory="accounts" to={'/accounts/' + row.id}>
    <Avatar name={row.name} profile={row} />
    <div><strong>{row.name}</strong><small>{row.handle ? '@' + row.handle : 'No username'} · {row.type ?? 'Type not set'}</small>
      {match[row.matchedBy] && <small>{match[row.matchedBy]}</small>}</div>
    <div>{row.manager?.name ?? managerStates[row.managerState] ?? 'Unknown'}<small>{row.manager?.email}</small></div>
    <div><span className={row.guestVisible ? 'badge good' : 'badge'}>{row.guestVisible ? 'Public' : 'Restricted'}</span>
      <small>{utc(row.updatedAt)}</small></div>
  </ResultLink>;
}

function UserResult({ row }: { row: UserRow }) {
  return <ResultLink memory="users" to={'/users/' + row.id}>
    <Avatar name={row.name} profile={row} />
    <div><strong>{row.name}</strong><small>{row.email}</small>{match[row.matchedBy] && <small>{match[row.matchedBy]}</small>}</div>
    <div>{row.accounts.map(a => a.handle ? a.name + ' @' + a.handle : a.name).join(', ') || 'No current account'}
      <small>{row.providers.join(', ') || 'Provider unknown'} · {row.verified ? 'Verified' : 'Unverified'}</small></div>
    <div><span className={row.blocked ? 'badge bad' : 'badge good'}>{row.blocked ? 'Blocked' : 'Active'}</span>
      <small>Joined {utc(row.createdAt)}</small></div>
  </ResultLink>;
}

function initialFilters(search: string): LookupInput {
  const params = new URLSearchParams(search);
  const filters: LookupInput = { query: '' };
  if (params.get('managerState') === 'conflict') filters.managerState = 'conflict';
  for (const key of ['from', 'to'] as const) {
    const value = params.get(key);
    if (value && /^\d{4}-\d\d-\d\d$/.test(value)) filters[key] = value;
  }
  return filters;
}

export function Directory() {
  const { pathname, search } = useLocation();
  const { session } = useAdmin();
  const users = pathname === '/users';
  const [filter, setFilter] = useMemory<LookupInput>('directory:' + search, initialFilters(search));
  const { query, from, to, linked, blocked, type, managerState, onboarding, status, held } = filter;
  const dates = compact({ from, to });
  const accountFilters = compact({ type, managerState, onboarding, status, held });
  const userFilters = compact({ linked, blocked });
  const applied = { ...dates, ...(users ? userFilters : accountFilters) };
  const pages = usePages('directory:' + pathname + search, { query, ...applied });
  function change(next: Partial<LookupInput>) {
    pages.reset();
    setFilter({ ...filter, ...next });
  }
  // The API computes both tab counts independently. Keep both sets of filters
  // on the request and paginate only the visible results.
  const result = useLookup({ query: query.trim(), ...dates, ...accountFilters, ...userFilters,
    ...(users ? { userCursor: pages.cursor } : { accountCursor: pages.cursor }) });
  const data = result.data;
  const page = users ? data?.users : data?.accounts;
  const count = (kind: 'accounts' | 'users') => data?.[kind].coverage === 'complete' ? ' · ' + data[kind].total : '';
  const toggle = (key: 'held' | 'linked' | 'blocked') => (value: string) => change({ [key]: value ? value === 'true' : undefined });
  return <div className="stack">
    <Header title="Users & accounts" resource={result} />
    <nav className="tabs" aria-label="Directories">
      <NavLink to={'/accounts' + search}>Accounts{count('accounts')}</NavLink>
      <NavLink to={'/users' + search}>Users{count('users')}</NavLink>
      {canSeed(session) && <NavLink to="/seeding/accounts">Seeded accounts</NavLink>}
    </nav>
    <section className="panel stack">
      <div className="search-field"><Search size={18} />
        <input type="search" aria-label="Search name, username, email or link" placeholder="Name, @username, email or link"
          value={query} autoComplete="off" onChange={e => change({ query: e.target.value })} /></div>
      <details className="filter-box" open={!!search || undefined}>
        <summary>Filters{Object.keys(applied).length > 0 && ' · Active'}</summary>
        <div className="filters">
        {users ? <>
          <Select name="Login" value={blocked} set={toggle('blocked')} choices={{ '': 'Any status', false: 'Active', true: 'Blocked' }} />
          <Select name="Account" value={linked} set={toggle('linked')} choices={{ '': 'Any link', true: 'Linked', false: 'No account' }} />
        </> : <>
          <Select name="Account type" value={type} set={v => change({ type: v as LookupInput['type'] })}
            choices={{ '': 'All types', Personal: 'Personal', Creator: 'Creator', Business: 'Business' }} />
          <Select name="Manager" value={managerState} set={v => change({ managerState: v as LookupInput['managerState'] })}
            choices={{ '': 'Any manager', ...managerStates }} />
          <Select name="Onboarding" value={onboarding} set={v => change({ onboarding: v as LookupInput['onboarding'] })}
            choices={{ '': 'Any stage', complete: 'Complete', incomplete: 'Incomplete' }} />
          <Select name="Lifecycle" value={status} set={v => change({ status: v })}
            choices={{ '': 'All states', active: 'Active', suspended: 'Suspended', pending_deletion: 'Deletion scheduled', deleted: 'Deleted' }} />
          <Select name="Holds" value={held} set={toggle('held')} choices={{ '': 'Any', true: 'On hold', false: 'No holds' }} />
        </>}
        <Dates values={filter} change={change} />
        <button className="quiet" onClick={() => {
          pages.reset();
          setFilter({ query: '', ...(users ? accountFilters : userFilters) });
        }}>Reset filters</button>
        </div>
      </details>
    </section>
    {!data || !page ? <Waiting resource={result} /> : <>
      <Coverage page={page} retry={result.retry} />
      {page.coverage !== 'unavailable' && <section className="panel results">
        <div className="result-head"><span>{users ? 'User' : 'Account'}</span><span>{users ? 'Managed account' : 'Manager'}</span>
          <span>{users ? 'Login · Joined' : 'Visibility · Updated'}</span></div>
        {!page.items.length ? page.coverage === 'complete' && <p className="empty">No matching {users ? 'users' : 'accounts'}.</p>
          : users ? data.users.items.map(row => <UserResult key={row.id} row={row} />)
            : data.accounts.items.map(row => <AccountResult key={row.id} row={row} />)}
        <Pages pages={pages} next={page.next} />
      </section>}
    </>}
  </div>;
}
