import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AccountRecord, UserLink, UserRow } from '../../../tunes/shared/admin/records';
import { Avatar, Coverage, Facts, Modal, Pages, Waiting } from './Common';
import { useAdmin } from './session';
import { label, useLookup, utc } from './ui';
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

function FindLogin({ record }: { record: AccountRecord }) {
  const [value, setValue] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const query = value.trim();
  const ready = query.length >= 3;
  const result = useLookup(ready ? { query, userCursor: cursors[cursors.length - 1] } : null);
  const page = result.data?.users;
  return <section className="stack tight rule">
    <label>Find an existing login
      <input type="search" autoComplete="off" value={value} maxLength={256}
        placeholder="Name, exact email or user ID" onChange={e => { setValue(e.target.value); setCursors([]); }} />
    </label>
    {ready ? page ? <>
      <Coverage page={page} retry={result.retry} />
      {page.coverage !== 'unavailable' && <>
        {!page.items.length && <p className="muted">No matching login.</p>}
        {page.items.map(user => <div className="stack tight rule" key={user.id}>
          <Login user={user} />
          <p>{matches(user, record)}</p>
          <small>{user.providers.map(label).join(', ') || 'Provider unknown'} · Identity approval unavailable</small>
        </div>)}
        <Pages pages={{ page: cursors.length + 1, change: next => setCursors(next ? [...cursors, next] : cursors.slice(0, -1)) }} next={page.next} />
      </>}
    </> : <Waiting resource={result} /> : <small>Enter at least 3 characters. A verified email alone cannot establish ownership.</small>}
  </section>;
}

function Restrictions({ blocks }: { blocks: string[] }) {
  return blocks.length ? <div className="row">{blocks.map(text => <span className="badge warn" key={text}>{text}</span>)}</div> :
    <p className="muted">No lifecycle restrictions or holds reported.</p>;
}

export function AccountControls({ record }: { record: AccountRecord }) {
  return <section className="panel stack">
    <div className="between"><h2>Account controls</h2><span className="badge">Read only</span></div>
    <Restrictions blocks={restrictions(record)} />
    <Facts rows={[['Type', record.type ?? 'Type not set'], ['Onboarding', label(record.onboarding)], ['Lifecycle', label(record.status)],
      ['Hold', record.held ? 'On hold' : 'No hold'], ['Created', utc(record.createdAt)], ['Updated', utc(record.updatedAt)], ['Account ID', record.id]]} />
  </section>;
}

function AccessReview({ record, close }: { record: AccountRecord; close: () => void }) {
  const { session } = useAdmin();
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
    {record.status !== 'deleted' && <FindLogin record={record} />}
  </Modal>;
}

export function ManageLogin({ record }: { record: AccountRecord }) {
  const [open, show] = useState(false);
  const relation = relationship(record);
  return <section className="panel stack">
    <div className="between"><h2>Manager</h2>
      {relation === 'review' ? <span className="badge warn">Needs review</span> : <span className="badge">{label(relation)}</span>}
    </div>
    {record.manager ? <Login user={record.manager} /> :
      <p className="muted">{relation === 'unclaimed' ? 'No login has claimed this profile.' : 'No active manager confirmed.'}</p>}
    <div><button onClick={() => show(true)}><KeyRound size={16} />Manage login</button></div>
    {open && <AccessReview record={record} close={() => show(false)} />}
  </section>;
}
