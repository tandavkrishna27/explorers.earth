import { deletionGraceHours } from "../../../tunes/shared/admin/lifecyclePolicy";
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AccountLink, AccountRecord, UserLink, UserRow } from '../../../tunes/shared/admin/records';
import { Avatar, Coverage, Facts, Modal, Pages, Waiting } from './Common';
import { useAdmin } from './session';
import { label, useLookup, useRead, utc } from './ui';
import { relationship, restrictions } from './accounts/accessReview';

function Login({ user }: { user: UserLink }) {
  return <Link className="record-link" to={'/users/' + encodeURIComponent(user.id)}>
    <Avatar name={user.name} profile={user} />
    <span>{user.name}<small>{user.email} · {user.verified ? 'Verified email' : 'Unverified email'}</small></span>
  </Link>;
}

function matches(user: UserRow, record: AccountRecord) {
  if (user.blocked) return 'Blocked login';
  if (user.id === record.manager?.id) return relationship(record) === 'connected' ? 'Current manager' : 'Ownership needs review';
  if (user.accounts.length) return 'Already linked to ' + user.accounts.map(a => a.name).join(', ');
  if (record.formerManagers.some(person => person.id === user.id)) return 'Previous manager · No current access';
  return 'No current account';
}

type Comparison = { userId: string; linked: AccountLink };
type LoginSearch = { value: string; cursors: string[]; comparison?: Comparison };

function comparable(record: AccountRecord) {
  return record.guestVisible && !restrictions(record).length;
}

function ProfileSummary({ record, title }: { record: AccountRecord; title: string }) {
  return <section className="panel stack tight">
    <span className="eyebrow">{title}</span>
    <div><h3>{record.name}</h3><small>{record.handle ? '@' + record.handle : 'No username'}</small></div>
    <dl className="stack tight">
      <div><dt>Current manager</dt><dd>{record.manager ? record.manager.name || 'Name unavailable' : 'No manager'}</dd></div>
      <div className="between rule"><dt>Lists</dt><dd>{record.counts?.lists ?? 'Unknown'}</dd></div>
      <div className="between"><dt>Guides</dt><dd>{record.counts?.guides ?? 'Unknown'}</dd></div>
      <div className="between"><dt>Recommendations</dt><dd>{record.counts?.recommendations ?? 'Unknown'}</dd></div>
    </dl>
  </section>;
}

function CompareProfiles({ record, comparison, back, close }: {
  record: AccountRecord; comparison: Comparison; back: () => void; close: () => void;
}) {
  // Re-read both sides only on request. Membership or visibility may have
  // changed since the directory lookup. Never use a private inspection here.
  const { linked, userId } = comparison;
  const source = useRead<AccountRecord>('/accounts/' + encodeURIComponent(record.id));
  const target = useRead<AccountRecord>('/accounts/' + encodeURIComponent(linked.id));
  const current = source.data;
  const other = target.data;
  const ready = current && other && current.id === record.id && current.version === record.version &&
    current.name === record.name && current.handle === record.handle && relationship(current) === 'unclaimed' &&
    comparable(current) && other.id === linked.id &&
    other.handle === linked.handle && other.name === linked.name && relationship(other) === 'connected' &&
    other.manager?.id === userId && comparable(other);
  return <Modal className="review-dialog" title="Compare profiles" close={close}>
    {ready ? <>
      <p>This login already manages another profile. Each login can manage only one profile at a time.</p>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
        <ProfileSummary record={current} title="Unclaimed profile" />
        <ProfileSummary record={other} title="Managed profile" />
      </div>
      <p className="muted">Check whether these profiles are duplicates. Both profiles stay unchanged during this review.</p>
    </> : source.error || target.error || (source.updated && target.updated) ? <div className="stack tight" role="status">
      <h3>Comparison unavailable</h3>
      <p>One of the profiles may have changed or become restricted. Refresh the account and search again.</p>
    </div> : <p role="status">Checking both profiles…</p>}
    <div><button onClick={back}>Back to login search</button></div>
  </Modal>;
}

function FindLogin({ record, inspecting, search, update }: {
  record: AccountRecord; inspecting: boolean; search: LoginSearch; update: (value: LoginSearch) => void;
}) {
  const { value, cursors } = search;
  const unclaimed = relationship(record) === 'unclaimed' && comparable(record);
  const query = value.trim();
  const ready = query.length >= 3;
  const result = useLookup(ready ? { query, userCursor: cursors[cursors.length - 1] } : null);
  const page = result.data?.users;
  return <section className="stack tight rule">
    <label>Find an existing login
      <input type="search" autoComplete="off" value={value} maxLength={256}
        placeholder="Name, exact email or user ID" onChange={e => update({ value: e.target.value, cursors: [] })} />
    </label>
    {ready ? page ? <>
      <Coverage page={page} retry={result.retry} />
      {page.coverage !== 'unavailable' && <>
        {!page.items.length && <p className="muted">No matching login.</p>}
        {page.items.map(user => <div className="stack tight rule" key={user.id}>
          <Login user={user} />
          <p>{matches(user, record)}</p>
          <small>{user.providers.map(label).join(', ') || 'Provider unknown'} · Identity approval unavailable</small>
          {unclaimed && user.blocked === false && user.accounts.length === 1 && user.accounts[0].id && user.accounts[0].id !== record.id &&
            (inspecting ? <small>End inspection to compare profiles.</small> :
              <div><button onClick={() => update({ ...search, comparison: { userId: user.id, linked: user.accounts[0] } })}>
                Compare profiles
              </button></div>)}
        </div>)}
        <Pages pages={{ page: cursors.length + 1,
          change: next => update({ value, cursors: next ? [...cursors, next] : cursors.slice(0, -1) }) }} next={page.next} />
      </>}
    </> : <Waiting resource={result} /> : <small>Enter at least 3 characters. A verified email alone cannot establish ownership.</small>}
  </section>;
}

function Restrictions({ blocks }: { blocks: string[] }) {
  return blocks.length ? <div className="row">{blocks.map(text => <span className="badge warn" key={text}>{text}</span>)}</div> :
    <p className="muted">No lifecycle restrictions or holds reported.</p>;
}

function AccountImpact({ record }: { record: AccountRecord }) {
  const [action, choose] = useState('suspend');
  const { session } = useAdmin();
  if (session.environment !== 'test' || !session.capabilities.includes('decisions') || record.status === 'deleted') return null;
  const relation = relationship(record);
  const { lists, guides, recommendations } = record.counts;
  return <details className="rule">
    <summary>Preview account changes</summary>
    <div className="stack">
      <p className="muted">Planning only. No change will be applied to {record.name}.</p>
      <label>Proposed change
        <select value={action} onChange={event => choose(event.target.value)}>
          <option value="suspend">Suspend for review</option>
          <option value="deactivate">Deactivate indefinitely</option>
          <option value="restore">Reinstate or reactivate</option>
          <option value="delete">Schedule account deletion</option>
          <option value="cancel">Cancel founder deletion</option>
        </select>
      </label>
      <div aria-live="polite" className="stack tight">
        {relation === 'review' || relation === 'disconnected' ? <p className="callout">Resolve ownership before scheduling deletion.</p> : null}
        {action === 'suspend' && <p>Hide the profile and stop management until reinstated. The review date does not restore access automatically.</p>}
        {action === 'deactivate' && <p>Hide the profile and stop management indefinitely. There is no deletion timer.</p>}
        {action === 'restore' && <p>Reinstatement lifts a suspension. Reactivation ends deactivation. Each leaves other restrictions, privacy choices and security blocks in place.</p>}
        {action === 'delete' && <>
          {!record.managerEvidence?.deactivated && <p className="callout">Deactivate this account first.</p>}
          <p>After fresh founder sign-in and exact confirmation, the account stays hidden for at least {deletionGraceHours} hours (30 days). Cleanup can only start after a final eligibility check.</p>
          <p>Content to review · {lists} lists · {guides} guides · {recommendations} recommendations</p>
        </>}
        {action === 'cancel' && <p>Cancel a founder request before cleanup takes ownership of the deletion. The account remains deactivated until explicitly reactivated. Owner requests use separate recovery.</p>}
        <small>The login stays separate. Other accounts and their content are outside this change.</small>
      </div>
    </div>
  </details>;
}

export function AccountControls({ record }: { record: AccountRecord }) {
  return <section className="panel stack">
    <div className="between"><h2>Account controls</h2><span className="badge">Read only</span></div>
    <Restrictions blocks={restrictions(record)} />
    <Facts rows={[['Type', record.type ?? 'Type not set'], ['Onboarding', label(record.onboarding)], ['Lifecycle', label(record.status)],
      ['Hold', record.held ? 'On hold' : 'No hold'], ['Created', utc(record.createdAt)], ['Updated', utc(record.updatedAt)], ['Account ID', record.id]]} />
    <AccountImpact key={record.id} record={record} />
  </section>;
}

function AccessReview({ record, inspecting, close }: { record: AccountRecord; inspecting: boolean; close: () => void }) {
  const { session } = useAdmin();
  const [search, update] = useState<LoginSearch>({ value: '', cursors: [] });
  if (search.comparison && !inspecting) return <CompareProfiles record={record} comparison={search.comparison}
    back={() => update({ value: search.value, cursors: search.cursors })} close={close} />;
  const evidence = record.managerEvidence;
  const relation = relationship(record);
  const previous = record.formerManagers;
  const blocks = restrictions(record);
  const path = '/accounts/' + encodeURIComponent(record.id);
  const options = relation === 'connected' ? ['Replace login', 'Disconnect login']
    : relation === 'disconnected' && previous.length ? ['Reconnect login', 'Replace login']
    : relation === 'unclaimed' && record.guestVisible ? ['Connect login'] : [];
  const restricted = blocks.length > 0;
  return <Modal className="review-dialog" title="Manage login" close={close}>
    <div className="stack tight">
      <div className="between">
        <h3 tabIndex={-1} data-initial-focus>{record.name}</h3>
        <span className="badge">Read only</span>
      </div>
      {relation === 'review' && <div className="callout stack tight">
        <strong>Ownership needs review</strong>
        <p>The membership and original sign-in records do not confirm a single manager. Ask support to review the relationship.</p>
        {session.capabilities.includes('support') && <Link to={path + '/messages'}>Review support messages</Link>}
      </div>}
      {record.manager && <>
        <p className="eyebrow">{relation === 'connected' ? 'Current manager' : 'Recorded membership · Access unconfirmed'}</p>
        <Login user={record.manager} />
        <Facts rows={[['Sign-in provider', evidence?.provider.map(label).join(', ') || 'Unknown'],
          ['Initial sign-in', label(evidence?.binding)]]} />
      </>}
      {relation === 'unclaimed' && <p>{record.guestVisible ? 'Unclaimed · No active manager.' : 'Unpublished · Review and publish this profile before connecting a login.'}</p>}
      {relation === 'disconnected' && <p>Disconnected · No active manager. A reservation has not been confirmed.</p>}
      {!!previous.length && <div className="stack tight rule">
        <h3>Previous managers · No current access</h3>
        {previous.map(user => <div key={user.id}>
          <Login user={user} /><small>Access ended · {utc(evidence?.formerEndedAt[user.id])}</small>
        </div>)}
      </div>}
    </div>
    {restricted && <div className="stack tight rule">
      <Restrictions blocks={blocks} />
      <Link className="row" to={path + '/account'} onClick={close}>Account controls</Link>
    </div>}
    {!!options.length && record.status !== 'deleted' && <section className="stack tight rule">
      <h3>Unavailable actions</h3>
      <div className="row">{options.map(option => <span className="badge" key={option}>{option}</span>)}</div>
      <small>{restricted ? 'Review the account restrictions first. ' : ''}Login changes are disabled. New access requires approval from Identity.</small>
    </section>}
    {record.status !== 'deleted' && <FindLogin record={record} inspecting={inspecting} search={search} update={update} />}
  </Modal>;
}

export function ManageLogin({ record, inspecting }: { record: AccountRecord; inspecting: boolean }) {
  const [open, show] = useState(false);
  const relation = relationship(record);
  return <section className="panel stack">
    <div className="between"><h2>Manager</h2>
      {relation === 'review' ? <span className="badge warn">Needs review</span> : <span className="badge">{label(relation)}</span>}
    </div>
    {record.manager ? <Login user={record.manager} /> :
      <p className="muted">{relation === 'unclaimed' ? 'No login has claimed this profile.' : 'No active manager confirmed.'}</p>}
    <div><button onClick={() => show(true)}><KeyRound size={16} />Manage login</button></div>
    {open && <AccessReview record={record} inspecting={inspecting} close={() => show(false)} />}
  </section>;
}
