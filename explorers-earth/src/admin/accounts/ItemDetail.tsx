import { useLocation } from 'react-router-dom';
import type { ContentDetail, ContentPage } from '../../../../tunes/shared/admin/records';
import { Facts, Notice, Waiting } from '../Common';
import { ModerationPanel } from '../ModerationPanel';
import { useAdmin } from '../session';
import { categories, label, useRead, utc } from '../ui';
import { Media } from './Media';
import { PublicPreview } from './PublicPreview';

function Values({ name, value, inspectionId }: { name: string; value: unknown; inspectionId?: string }) {
  if (value === null || value === '') return <span className="muted">Not set</span>;
  if (Array.isArray(value)) return <div className="stack tight">
    {value.length ? value.map((entry, index) => <Values key={index} name={name} value={entry} inspectionId={inspectionId} />) : 'None'}
  </div>;
  if (typeof value === 'object') {
    const row = value as Record<string, unknown>;
    if (inspectionId && name === 'media' && typeof row.id === 'string') return <>
      <small>{label(String(row.slot ?? 'Image'))}</small><Media mediaId={row.id} inspectionId={inspectionId} />
    </>;
    return <details><summary>{typeof row.title === 'string' ? row.title : 'View details'}</summary>
      <SavedValues values={row} inspectionId={inspectionId} /></details>;
  }
  if (inspectionId && typeof value === 'string' && ['media', 'screenshots', 'cover', 'mediaId'].includes(name)) {
    return <Media mediaId={value} inspectionId={inspectionId} />;
  }
  return <span className="prose">{typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value)}</span>;
}

export function SavedValues({ values, inspectionId }: { values: Record<string, unknown>; inspectionId?: string }) {
  return <dl className="saved-values">
    {Object.entries(values).map(([key, value]) => <div key={key}><dt>{label(key)}</dt>
      <dd><Values value={value} name={key} inspectionId={inspectionId} /></dd></div>)}
  </dl>;
}

type ItemProps = { accountId: string; id: string; type: string; inspectionId?: string; refresh: () => void };

export function ItemDetail({ accountId, id, type, inspectionId, refresh }: ItemProps) {
  const { state } = useLocation();
  const { session } = useAdmin();
  // Resolve direct links by exact ID inside the selected account. Never
  // substitute the first search result or redirect a stale saved version.
  const resolve = useRead<ContentPage>(state?.version ? null : '/content/query', { accountId, query: id, type, inspectionId });
  const version = state?.version ?? resolve.data?.items.find(row => row.id === id && row.owner.id === accountId && row.type === type)?.version;
  const request = useRead<ContentDetail>(version ? '/content/detail' : null, { id, type, version, inspectionId });
  if (type !== 'list' && type !== 'guide' && type !== 'recommendation') return <Notice title="Record unavailable" />;
  const row = request.data;
  const exact = row && row.id === id && row.owner.id === accountId && row.type === type ? row : undefined;
  return <div className="stack">
    <ModerationPanel accountId={accountId} type={type} targetId={id} record={exact}
      inspecting={!!inspectionId} refresh={refresh} />
    {!version && !resolve.data ? <Waiting resource={resolve} />
      : version && !row ? <Waiting resource={request} />
      : exact ? <SavedItem row={exact} inspectionId={inspectionId} />
      : !inspectionId && resolve.data?.restrictedCount ? <Notice title="Saved content unavailable">
        <p>{session.capabilities.includes('privateInspection')
          ? 'If this record is private, open an inspection to check it on this account.'
          : 'Private inspection is unavailable in this workspace.'}</p>
      </Notice> : <Notice title="Record unavailable" />}
  </div>;
}

function SavedItem({ row, inspectionId }: { row: ContentDetail; inspectionId?: string }) {
  return <div className="stack">
    <section className="panel stack">
      <div className="eyebrow">{categories[row.category]} · {label(row.type)}</div>
      <h2>{row.title}</h2>
      {row.description && <p className="prose">{row.description}</p>}
      <Facts rows={[['Created', utc(row.createdAt)], ['Updated', utc(row.updatedAt)], ['Publication', label(row.publication)],
        ['Hold', row.held ? 'On hold' : 'No hold'], ['Sample', row.sample ? 'Yes' : 'No'], ['Archived', row.archived ? 'Yes' : 'No']]} />
      {row.parents.length > 0 && <div><h3>Appears in</h3>{row.parents.map(parent => <p key={parent.id}>{parent.title}</p>)}</div>}
      {inspectionId && <SavedValues values={row.details} inspectionId={inspectionId} />}
    </section>
    {inspectionId ? <p className="muted">End inspection before checking the guest view.</p> :
      <PublicPreview target={{ type: row.type, id: row.id, version: row.version }} />}
  </div>;
}
