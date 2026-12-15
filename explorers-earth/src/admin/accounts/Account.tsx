import { useState } from 'react';
import { ArrowLeft, BadgeCheck } from 'lucide-react';
import { Link, NavLink, useParams } from 'react-router-dom';
import type { AccountRecord, PrivateProfile } from '../../../../tunes/shared/admin/records';
import { AccountControls, ManageLogin } from '../ManageLogin';
import { ProfileActions } from '../ProfileActions';
import { AccountMessages } from '../support/Inbox';
import { useMessageOrigin } from '../support/queue';
import { Avatar, Breadcrumbs, Facts, Notice, Refresh, Waiting } from '../Common';
import { Content } from '../Content';
import { ModerationPanel } from '../ModerationPanel';
import { InspectionBanner } from '../InspectionBanner';
import { useInspection } from '../inspection';
import { categories, label, MemoryContext, useMemory, useRead } from '../ui';
import { Activity, Events } from './Activity';
import { ItemDetail, SavedValues } from './ItemDetail';
import { Links } from './Links';

const tabs = { '': 'Overview', content: 'Content', links: 'Links & QR', account: 'Account', messages: 'Messages', activity: 'Activity' };

function SavedProfile({ inspectionId }: { inspectionId: string }) {
  const result = useRead<PrivateProfile>('/inspections/profile', { inspectionId });
  return <section className="panel stack"><h2>Saved profile · Private inspection</h2>
    {result.data ? <SavedValues values={result.data} inspectionId={inspectionId} /> : <Waiting resource={result} />}</section>;
}

function Overview({ record, retry, inspectionId, refresh }: {
  record: AccountRecord; retry: () => void; inspectionId?: string; refresh: (message: string) => void;
}) {
  return <div className="columns">
    <div className="stack">
      <section className="panel stack">
        <div className="between"><h2>Profile</h2><ProfileActions record={record} inspecting={!!inspectionId} refresh={refresh} /></div><p className="prose">{record.bio || 'No public biography available.'}</p>
        <Facts rows={[['Language', record.locale], ['Verification', record.verified ? 'Verified' : 'Unverified']]} />
        <div className="row">{record.categories.map(c => <span className="badge" key={c.category}>
          {categories[c.category]} · {c.isPublic ? 'Public' : 'Private'}
        </span>)}</div>
      </section>
      <ModerationPanel accountId={record.id} type="profile" targetId={record.id} record={record}
        inspecting={!!inspectionId} refresh={retry} />
      {inspectionId && <SavedProfile inspectionId={inspectionId} />}
      <section className="panel stack"><h2>Recent activity</h2>
        <Events recent page={record.activity} retry={retry} />
        <Link to={'/accounts/' + record.id + '/activity'}>View all activity</Link>
      </section>
    </div>
    <div className="stack">
      <ManageLogin record={record} inspecting={!!inspectionId} />
      <section className="panel stack"><h2>Content</h2>
        <Facts rows={[['Lists', record.counts.lists], ['Guides', record.counts.guides], ['Recommendations', record.counts.recommendations]]} />
        <Link to={'/accounts/' + record.id + '/content'}>Browse content</Link>
      </section>
    </div>
  </div>;
}

function ScopedLibrary({ id, inspectionId }: { id: string; inspectionId: string }) {
  const [memory] = useState(() => new Map<string, unknown>());
  return <MemoryContext.Provider value={memory}>
    <Content accountId={id} inspectionId={inspectionId} />
  </MemoryContext.Provider>;
}

export function Account() {
  const { id = '', '*': relative = '' } = useParams();
  const [tab, kind, itemId] = relative.split('/');
  const path = '/accounts/' + encodeURIComponent(id);
  const result = useRead<AccountRecord>(path);
  const record = result.data;
  const [changeMessage, announce] = useState('');
  function refresh(message: string) {
    announce(message);
    result.retry();
  }
  const inspectable = !tab || tab === 'content' || tab === 'account';
  const inspection = useInspection(id, !!record && inspectable);
  const inspectionId = inspection.scope?.id;
  const [origin] = useMemory('origin:' + (itemId ? path + '/' + relative : path), '');
  const message = useMessageOrigin(id);
  const parent = message?.path || origin || (itemId ? path + '/content' : '/accounts');
  const back = message ? 'Back to message' : origin.startsWith('/content?reviews=') ? 'Back to reviews'
    : itemId ? 'Back to content' : 'Back to results';

  return <div className="stack">
    <div className="between">
      {record ? <Breadcrumbs name={record.name} origin={origin} path={path} /> : <span>Users &amp; accounts</span>}
      <Refresh at={result.updated} retry={result.retry} />
    </div>
    <div className="record-back"><Link className="row" to={parent}><ArrowLeft size={16} />{back}</Link></div>
    {changeMessage && <div className="between panel"><p role="status">{changeMessage}</p>
      <button className="quiet" onClick={() => announce('')}>Dismiss</button></div>}
    {!record ? <Waiting resource={result} /> : <>
      <div className="between">
        <div className="row record-title">
          <Avatar name={record.name} profile={record} />
          <div><div className="eyebrow">{record.type ?? 'Type not set'}</div>
            <h1 className="row">{record.name}{record.verified && <BadgeCheck size={22} aria-label="Verified" />}</h1>
            <p>{record.handle && '@' + record.handle + ' · '}{label(record.status)}</p></div>
          <span className={'badge ' + (record.guestVisible ? 'good' : '')}>{record.guestVisible ? 'Public' : 'Restricted'}</span>
        </div>
        {inspectable && <InspectionBanner accountId={id} inspection={inspection} />}
      </div>
      <nav className="tabs" aria-label="Account sections">
        {Object.entries(tabs).map(([key, text]) => <NavLink key={key} state={message?.state} end={!key} to={key ? path + '/' + key : path}>{text}</NavLink>)}
      </nav>
      <div key={inspectionId ?? 'guest'}>
        {!tab ? <Overview record={record} retry={result.retry} inspectionId={inspectionId} refresh={refresh} />
          : tab === 'content' ? itemId ? <ItemDetail accountId={id} type={kind} id={itemId} inspectionId={inspectionId} refresh={result.retry} />
            : inspectionId ? <ScopedLibrary id={id} inspectionId={inspectionId} /> : <Content accountId={id} />
          : tab === 'links' ? <Links record={record} />
          : tab === 'account' ? <div className="columns"><AccountControls record={record} /><ManageLogin record={record} inspecting={!!inspectionId} /></div>
          : tab === 'messages' ? <AccountMessages accountId={id} />
          : tab === 'activity' ? <Activity path={path} /> : <Notice title="Section unavailable" />}
      </div>
    </>}
  </div>;
}
