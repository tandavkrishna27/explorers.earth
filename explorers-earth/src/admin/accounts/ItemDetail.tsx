import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { ContentDetail, ContentPage } from '../../../../tunes/shared/admin/records';
import { Coverage, Facts, Notice, Pages, ResultLink, Waiting } from '../Common';
import { ContentActions, isPublicGameRecommendation } from '../ContentActions';
import { ModerationPanel } from '../ModerationPanel';
import { useAdmin } from '../session';
import { categories, itemPath, label, useMemory, usePages, useRead, utc } from '../ui';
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

export function ItemDetail(props: ItemProps) {
  const location = useLocation();
  const key = JSON.stringify([location.key, props.accountId, props.id, props.type, props.inspectionId]);
  return <ItemDetailView key={key} {...props} />;
}

function ItemDetailView({ accountId, id, type, inspectionId, refresh }: ItemProps) {
  const [updatedVersion, setUpdatedVersion] = useState<string>();
  const { pathname, search, state } = useLocation();
  const [scopedVersion] = useMemory<string | undefined>('category-revision:' + pathname + search, undefined);
  const savedVersion = updatedVersion ?? (inspectionId ? scopedVersion : undefined) ?? state?.version;
  const { session } = useAdmin();
  const validType = type === 'list' || type === 'guide' || type === 'recommendation';
  const resolve = useRead<ContentPage>(!validType || savedVersion ? null : '/content/query', { accountId, itemId: id, type, inspectionId });
  const version = savedVersion ?? resolve.data?.items.find(row => row.id === id && row.owner.id === accountId && row.type === type)?.version;
  const request = useRead<ContentDetail>(validType && version ? '/content/detail' : null, { accountId, id, type, version, inspectionId });
  if (!validType) return <Notice title="Record unavailable" />;
  const row = request.data;
  const exact = row && row.id === id && row.owner.id === accountId && row.type === type && row.version === version ? row : undefined;
  // An applied receipt can temporarily make exact detail unavailable while it reloads.
  // Only an already mounted recommendation action can set updatedVersion on this route.
  const reloadingGame = type === 'recommendation' && updatedVersion !== undefined && !row && !request.error;
  const gameHistory = session.environment === 'test' && (isPublicGameRecommendation(exact) || reloadingGame);
  return <div className="stack">
    {!version && !resolve.data ? <Waiting resource={resolve} />
      : version && !row ? <Waiting resource={request} />
      : exact ? <SavedItem row={exact} inspectionId={inspectionId} />
      : !version && !inspectionId && resolve.data?.restrictedCount ? <Notice title="Saved content unavailable">
        <p>{session.capabilities.includes('privateInspection')
          ? 'If this record is private, open an inspection to check it on this account.'
          : 'Private inspection is unavailable in this workspace.'}</p>
      </Notice> : <Notice title="Record unavailable" />}
    <ModerationPanel accountId={accountId} type={type} targetId={id} record={exact}
      inspecting={!!inspectionId} refresh={refresh} />
    {!inspectionId && (type === 'list' || type === 'guide' || gameHistory) && session.capabilities.includes('contentUndo') &&
      <ContentActions accountId={accountId} id={id} type={type} version={version} record={exact}
        showVersion={current => { setUpdatedVersion(current); request.retry(); }} />}
  </div>;
}

function ListRecommendations({ row, inspectionId }: { row: ContentDetail; inspectionId?: string }) {
  const { search } = useLocation();
  const category = new URLSearchParams(search).get('category');
  const categorySearch = category && Object.prototype.hasOwnProperty.call(categories, category) ? '?category=' + category : '';
  const key = 'item:' + itemPath(row);
  const filter = { accountId: row.owner.id, parentId: row.id, type: 'recommendation', inspectionId };
  const pages = usePages(key, filter);
  const result = useRead<ContentPage>('/content/query', { ...filter, cursor: pages.cursor });
  const data = result.data;
  const children = data?.items.filter(child => child.type === 'recommendation' && child.owner.id === row.owner.id) ?? [];
  return <div className="stack tight">
    <h3>Recommendations</h3>
    {!data ? <Waiting resource={result} /> : <>
      <Coverage page={data} retry={result.retry} />
      {data.coverage !== 'unavailable' && <>
        {children.length ? <ul>{children.map(child => <li key={child.id}>
          <ResultLink className="record-link" memory={key}
            to={itemPath(child) + categorySearch} version={child.version} scopedVersion={!!inspectionId}>
            {child.title}
          </ResultLink>
        </li>)}</ul> : <p>No recommendations available.</p>}
        <Pages pages={pages} next={data.next} />
      </>}
    </>}
  </div>;
}

function SavedItem({ row, inspectionId }: { row: ContentDetail; inspectionId?: string }) {
  return <div className="stack">
    <section className="panel stack">
      <div className="eyebrow">{categories[row.category]} · {label(row.type)}</div>
      <h2>{row.title}</h2>
      {row.description && <p className="prose">{row.description}</p>}
      {row.parents.length > 0 && <div><h3>Appears in</h3>{row.parents.map(parent => <p key={parent.id}>{parent.title}</p>)}</div>}
      {row.type === 'list' && <ListRecommendations row={row} inspectionId={inspectionId} />}
      {inspectionId && <SavedValues values={row.details} inspectionId={inspectionId} />}
      <Facts rows={[['Created', utc(row.createdAt)], ['Updated', utc(row.updatedAt)], ['Publication', label(row.publication)],
        ['Guest visibility', row.guestVisible ? 'Public' : 'Restricted'], ['Hold', row.held ? 'On hold' : 'No hold'],
        ['Sample', row.sample ? 'Yes' : 'No'], ['Archived', row.archived ? 'Yes' : 'No']]} />
    </section>
    {inspectionId ? <p className="muted">End inspection before checking the guest view.</p> :
      <PublicPreview target={{ type: row.type, id: row.id, version: row.version }} />}
  </div>;
}
