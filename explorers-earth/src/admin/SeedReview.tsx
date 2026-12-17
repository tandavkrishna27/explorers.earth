import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import type { SeedHistoricalEdition, SeedReviewHistory, SeedRow } from '../../../tunes/shared/admin/seedWorkspace';
import { AdminError, post } from './api';
import { Avatar, Modal, Notice, ResultLink, Waiting } from './Common';
import { label, useRead, utc } from './ui';
import { seedDraftPath, type DraftDestination } from './seedWorkspace';
import { useAdmin } from './session';

type Edition = Pick<SeedRow, 'profile' | 'content' | 'source'>;

function Snapshot({ edition, username }: { edition: Edition; username?: string }) {
  const { profile, content } = edition;
  return <section className="panel stack">
    <div className="row"><Avatar name={profile.name} />
      <div><h2>{profile.name}</h2><p>{username && '@' + username + ' · '}{label(profile.accountType)}</p></div>
    </div>
    {profile.bio && <p>{profile.bio}</p>}
    <div className="stack tight">
      <h3>Profile sources</h3>
      {edition.source && <span>{edition.source}</span>}
      {profile.sources.map((source, i) => <div key={i}>
        <small>{label(source.field)}</small><span>{source.url}</span>
      </div>)}
    </div>
    <div>
      <h3>{content.lists.length} lists · {content.guides.length} guides</h3>
      {[...content.lists, ...content.guides].map(entry => <details className="rule" key={entry.key}>
        <summary>{entry.title} · {'items' in entry ? label(entry.category) + ' · ' + entry.items.length + ' items'
          : entry.sections.length + ' sections'}</summary>
        {entry.description && <p>{entry.description}</p>}
        {'items' in entry ? entry.items.map(item => <div className="rule" key={item.key}>
          <strong>{item.entity.kind === 'manual' ? item.entity.details.title : item.entity.externalId}</strong>{item.rating && ' · ' + item.rating.value + '/10'}
          <p>{item.note}</p><small>{item.evidence.attribution} · {item.evidence.url}</small>
        </div>) : <>
          <small>{entry.evidence.attribution} · {entry.evidence.url}</small>
          {entry.sections.map(section => <div key={section.key} className="rule">
            <strong>{section.title}</strong><p>{section.description}</p>
            {section.items.map(item => <p key={item.key}>{item.timeLabel} {item.kind === 'note' ? item.text
              : item.kind === 'place' ? item.place.name : item.listKey + ' / ' + item.itemKey}</p>)}
          </div>)}
        </>}
      </details>)}
    </div>
  </section>;
}

// Include additions, removals and ordered array positions, even for nested provider fields.
function fields(value: unknown, path = '', result = new Map<string, string>()) {
  if (value && typeof value === 'object' && Object.keys(value).length) {
    for (const [key, child] of Object.entries(value)) fields(child, path ? path + '.' + key : key, result);
  } else if (value !== undefined) result.set(path, JSON.stringify(value));
  return result;
}

function Changes({ draft }: { draft: SeedRow }) {
  const before = fields(draft.previous);
  const after = fields({ profile: draft.profile, content: draft.content, ...(draft.source ? { source: draft.source } : {}) });
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(k => before.get(k) !== after.get(k));
  return <details className="panel">
    <summary>Edition changes ({changed.length})</summary>
    {!draft.previous && <p className="muted">First edition</p>}
    {changed.map(key => <div key={key} className="rule stack tight">
      <strong>{key}</strong>
      {before.has(key) && <del>{before.get(key)}</del>}
      {after.has(key) && <ins>{after.get(key)}</ins>}
    </div>)}
  </details>;
}

const historyPath = '/seeding/review-history';

export function ReviewHistory() {
  const resource = useRead<SeedReviewHistory>(historyPath);
  if (!resource.data) return <Waiting resource={resource} />;
  const { items, more } = resource.data;
  return <section className="panel stack">
    <h2>Edition review history</h2>
    {!items.length && <p>No founder edition reviews yet.</p>}
    {items.map(event => <div className="between rule" key={event.id}>
      <Link to={historyPath + '/' + event.id}>{event.name} · Revision {event.revision}</Link>
      <span>{label(event.event)} · {utc(event.at)}</span>
    </div>)}
    {more && <p>Showing the 50 most recent edition reviews.</p>}
  </section>;
}

export function HistoricalEdition() {
  const { eventId = '' } = useParams();
  const valid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(eventId);
  const resource = useRead<SeedHistoricalEdition>(valid ? historyPath + '/' + eventId : null);
  return <>
    <Link to={historyPath}>Back to edition review history</Link>
    {!valid ? <Notice title="Record unavailable" /> : !resource.data ? <Waiting resource={resource} /> : <>
      <p>{label(resource.data.event.event)} · Revision {resource.data.event.revision} · {utc(resource.data.event.at)}</p>
      <Snapshot edition={resource.data.edition} username={resource.data.edition.profile.username} />
    </>}
  </>;
}

export function GuestPreview() {
  const { username = '' } = useParams();
  const origin = (useLocation().state as { seedReview?: DraftDestination } | null)?.seedReview;
  const resource = useRead<{edition: Edition | null; claimed?: boolean}>('/seeding/preview/' + encodeURIComponent(username));
  if (!resource.data) return <Waiting resource={resource} />;
  const { edition, claimed } = resource.data;
  return <>
    <Link to={origin ? seedDraftPath(origin) : '/seeding/accounts'}>{origin ? 'Back to draft' : 'Back to seeded accounts'}</Link>
    {edition ? <><div className="badge">{claimed ? "Claimed" : "Unclaimed"} · Test preview</div>
      <a href={'/' + encodeURIComponent(username)} target="_blank" rel="noreferrer">Open visitor view</a>
      <Snapshot edition={edition} username={username} /></> : <Notice title="Preview unavailable" />}
  </>;
}

const actions = {
  approve: ['Approve', 'Confirm approval'],
  request_changes: ['Request changes', 'Send request'],
  publish: ['Publish in test', 'Confirm publication'],
  withdraw: ['Withdraw from test', 'Confirm withdrawal'],
};
type Action = keyof typeof actions;

function Confirmation({ draft, action, close, refresh }: {
  draft: SeedRow; action: Action; close: () => void; refresh: () => void;
}) {
  const [confirmation, type] = useState('');
  const [verified, verify] = useState(false);
  const [reason, explain] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [requestKey] = useState(() => crypto.randomUUID());
  const ready = !pending && !failure && confirmation === draft.username &&
    (action !== 'approve' || verified) && (action !== 'request_changes' || reason.trim().length > 0);
  async function submit() {
    if (!ready) return;
    setPending(true);
    const { draftId, revision, digest } = draft;
    try {
      await post('/seeding/review', { draftId, revision, digest, requestKey, confirmation, action,
        ...(action === 'approve' ? { rightsConfirmed: verified } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}) });
      refresh();
    } catch (error) {
      setFailure(error instanceof AdminError && error.status === 409 ? 'The preview has changed. Refresh before continuing.'
        : error instanceof AdminError && error.status === 403 ? 'Lock and sign in again to verify your identity.'
        : 'Could not confirm this decision. Refresh and check the status before retrying.');
    } finally { setPending(false); }
  }
  return <Modal title={actions[action][0]} close={() => { if (!pending) close(); }}>
    <p>@{draft.username} · Revision {action === 'withdraw' ? draft.publishedRevision ?? draft.revision : draft.revision} · Test only</p>
    {action === 'approve' && <label className="row">
      <input type="checkbox" checked={verified} onChange={e => verify(e.target.checked)} />
      I checked identity, public sources, attribution, endorsements, ratings, privacy and media rights.
    </label>}
    {action === 'request_changes' && <label>Requested changes
      <textarea value={reason} onChange={e => explain(e.target.value)} maxLength={500} /></label>}
    <label>Type {draft.username} to confirm
      <input aria-label="Confirmation" autoComplete="off" value={confirmation} onChange={e => type(e.target.value)} /></label>
    {failure && <p role="alert" className="callout">{failure}</p>}
    <div className="row"><button disabled={pending} onClick={close}>Cancel</button>
      {failure ? <button onClick={refresh}>Reload preview</button>
        : <button className="primary" disabled={!ready} onClick={submit}>{pending ? 'Saving…' : actions[action][1]}</button>}</div>
  </Modal>;
}

export function SeedReview({ draft, refresh, accounts, paused }: {
  draft: SeedRow; refresh: () => void; accounts: boolean; paused: boolean;
}) {
  const [action, choose] = useState<Action>();
  const { session } = useAdmin();
  const available: Action[] = [];
  if (!draft.claimed) {
    if (draft.status === 'submitted') {
      if (!paused) available.push('approve');
    }
    if (draft.status === 'submitted' || draft.status === 'approved') available.push('request_changes');
    if (!paused && draft.status === 'approved') available.push('publish');
    if (draft.published) available.push('withdraw');
  }
  const origin = { id: draft.draftId, revision: draft.revision, accounts };
  return <>
    <section className="panel stack tight" style={{ position: 'sticky', top: 'var(--bar)', zIndex: 2 }}>
      <div className="between">
        <Link to={accounts ? '/seeding/accounts' : '/seeding'}>{accounts ? 'Back to seeded accounts' : 'Back to queue'}</Link>
        <span className="badge">{label(draft.status)} · Review revision {draft.revision}</span>
        {draft.publishedRevision != null &&
          <span className="badge">{draft.published ? 'Published' : 'Withdrawn'} revision {draft.publishedRevision}</span>}
      </div>
      {draft.claimed ? <p>Claimed. Seeding changes are frozen.</p> :
        paused ? <p>Seeding is paused. Approval and publication are unavailable.</p> :
        draft.publicationStatus === 'withdrawn' ? <p>This test publication was withdrawn. Publishing again requires an approved revision.</p> : null}
      <div className="row">{available.map((key, i) => <button key={key} className={i ? '' : 'primary'}
        onClick={() => choose(key)}>{actions[key][0]}</button>)}
        {draft.guestPath && <Link to={draft.guestPath} state={{ seedReview: origin }}>View test publication</Link>}
        {draft.accountId && session.capabilities.includes('records') &&
          <ResultLink to={'/accounts/' + draft.accountId} memory={'seed:review:' + draft.draftId} className="quiet">
            Manage account
          </ResultLink>}
      </div>
    </section>
    <div className="columns">
      <Snapshot edition={draft} username={draft.username} />
      <section className="panel stack tight">
        <h2>Founder review</h2>
        <p>Check identity and sources before approval. Approval and test publication are separate decisions.</p>
        <small>Updated {utc(draft.updatedAt)}</small>
        {draft.runId && <p>Review edition source run {draft.runId}</p>}
        {draft.firstPublishedAt && <p>First published {utc(draft.firstPublishedAt)}</p>}
        {draft.lastPublishedAt && draft.lastPublishedAt !== draft.firstPublishedAt &&
          <p>Last published {utc(draft.lastPublishedAt)}</p>}
        {draft.withdrawnAt && <p>Withdrawn {utc(draft.withdrawnAt)}</p>}
      </section>
    </div>
    <Changes draft={draft} />
    {action && available.includes(action) && <Confirmation draft={draft} action={action} close={() => choose(undefined)} refresh={refresh} />}
  </>;
}
