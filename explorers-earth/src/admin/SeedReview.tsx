import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { SeedRow } from '../../../tunes/shared/admin/seedWorkspace';
import { AdminError, post } from './api';
import { Avatar, Modal, Notice, Waiting } from './Common';
import { label, useRead } from './ui';

type Edition = Pick<SeedRow, 'profile' | 'content' | 'source'>;

function Snapshot({ edition, username }: { edition: Edition; username: string }) {
  const { profile, content } = edition;
  return <section className="panel stack">
    <div className="row"><Avatar name={profile.name} />
      <div><h2>{profile.name}</h2><p>@{username} · {label(profile.accountType)}</p></div>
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

export function GuestPreview() {
  const { username = '' } = useParams();
  const resource = useRead<{edition: Edition | null; claimed?: boolean}>('/seeding/preview/' + encodeURIComponent(username));
  if (!resource.data) return <Waiting resource={resource} />;
  const { edition, claimed } = resource.data;
  return edition ? <><div className="badge">{claimed ? "Claimed" : "Unclaimed"} · Test preview</div>
    <a href={'/' + encodeURIComponent(username)} target="_blank" rel="noreferrer">Open visitor view</a>
    <Snapshot edition={edition} username={username} /></> : <Notice title="Preview unavailable" />;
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
    <p>@{draft.username} · Revision {draft.revision} · Test only</p>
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

export function SeedReview({ draft, refresh }: { draft: SeedRow; refresh: () => void }) {
  const [action, choose] = useState<Action>();
  const available: Action[] = draft.claimed ? [] : draft.status === 'submitted' ? ['approve', 'request_changes']
    : draft.status === 'approved' ? ['publish'] : [];
  if (draft.published && !draft.claimed) available.push('withdraw');
  return <>
    <div className="between"><Link to="/seeding">Back to queue</Link>
      <span className="badge">{label(draft.status)} · Revision {draft.revision}</span></div>
    <div className="columns">
      <Snapshot edition={draft} username={draft.username} />
      <section className="panel stack">
        <h2>Founder review</h2>
        {draft.claimed ? <p>Claimed. Seeding changes are frozen.</p> : <>
          <p>Check identity and sources before approval. Approval and test publication are separate decisions.</p>
          <div className="row">{available.map((key, i) => <button key={key} className={i ? '' : 'primary'}
            onClick={() => choose(key)}>{actions[key][0]}</button>)}</div>
        </>}
        {draft.published && <Link to={'/seeding/preview/' + encodeURIComponent(draft.username)}>View test publication</Link>}
      </section>
    </div>
    <Changes draft={draft} />
    {action && <Confirmation draft={draft} action={action} close={() => choose(undefined)} refresh={refresh} />}
  </>;
}
