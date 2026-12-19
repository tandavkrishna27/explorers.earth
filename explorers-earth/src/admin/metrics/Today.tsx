import { BookOpen, Eye, Globe2, QrCode, UsersRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AnalyticsReport, OperationsReport, TodayReport } from '../../../../tunes/shared/admin/metrics';
import { Refresh } from '../Common';
import { useAdmin } from '../session';
import { threadPath, useTodayInbox } from '../support/queue';
import { label, utc } from '../ui';
import { age, rangeText } from './format';
import { More, Pending, Stat } from './parts';
import { useReport } from './useReport';
import { OperationsSummary } from './Operations';

function Pulse({ data }: { data: AnalyticsReport }) {
  const { current: c, previous: p, period } = data;
  return <>
    <div className="between">
      <div><h2>Product pulse</h2><small>{rangeText(period.start, period.end)} · Change from the previous 7 days</small></div>
      <More to="/analytics">View analytics</More>
    </div>
    <div className="m-stats">
      <Stat name="New accounts" value={c.accounts} previous={p.accounts} icon={<UsersRound size={17}/>} to="/analytics/growth"/>
      <Stat name="Public profiles" value={c.publicProfiles} note="Now" icon={<Globe2 size={17}/>} to="/analytics/content"/>
      <Stat name="Public lists" value={c.lists} note={'Now · Plus ' + c.guides + ' Guides'} icon={<BookOpen size={17}/>} to="/analytics/content#lists"/>
      <Stat name="Views" value={c.views} previous={p.views} icon={<Eye size={17}/>} to="/analytics/traffic"/>
      <Stat name="QR views" value={c.qr} previous={p.qr} icon={<QrCode size={17}/>} to="/analytics/maps?layer=qr"/>
    </div>
    <small>Updated {utc(data.asOf)} · Partial coverage. QR views count tagged visits.</small>
  </>;
}

function Attention({ data }: { data: TodayReport }) {
  const { session } = useAdmin();
  const records = session.capabilities.includes('records');
  const audit = session.capabilities.includes('audit');
  const descriptions = {
    conflict: 'Disconnected or conflicting access', operation: 'Lifecycle exception',
    hold: 'Restriction due for review', pending: 'Pending verification',
  };
  return <div className="stack" data-live-queue="">
    <section className="panel stack">
      <div><h2>Needs attention</h2><small>Counts can overlap. Review the source before taking action.</small></div>
      <div className="m-stats">
        <Stat name="Access issues" value={data.conflicts} note="Disconnected or conflicting manager access"/>
        <Stat name="Due restrictions" value={data.dueHolds} note="Active holds past their review time"
          to={records ? '/content?reviews=due' : undefined}/>
        <Stat name="Lifecycle exceptions" value={data.exceptions} to="/operations#lifecycle"/>
        <Stat name="Pending decisions" value={data.pendingActions} to={audit ? "/audit?filter=pending" : undefined}/>
      </div>
    </section>
    <section className="panel stack">
      <div className="between"><h2>Issues to review</h2><small>Up to 10 · Due first, then oldest</small></div>
      {!data.issues.length && <p className="muted">No open issues from connected sources.</p>}
      <div>{data.issues.map((issue, i) =>
        <div key={[issue.kind,issue.account,issue.at,i].join('-')} className="m-line between">
          <div>
            <strong>{descriptions[issue.kind]}</strong>
            <small>{issue.kind === 'conflict' ? 'Account updated ' : 'Recorded '}{utc(issue.at)} · {age(issue.at,data.asOf)} ago
              {issue.due && (issue.kind === 'hold' ? ' · Due ' : ' · Eligible ') + utc(issue.due)}</small>
          </div>
          {issue.kind === 'pending' ? audit && <More to="/audit?filter=pending">Check pending results</More>
            : issue.kind === 'operation' ? <More to="/operations#lifecycle">Check status</More>
            : records && issue.account && <More to={'/accounts/' + encodeURIComponent(issue.account)}>Review account</More>}
        </div>)}</div>
    </section>
    <section className="panel stack">
      <div className="between"><h2>Recent decisions</h2>{audit && <Link to="/audit?filter=actions">View audit</Link>}</div>
      {!data.decisions.length && <p className="muted">No completed decisions recorded.</p>}
      {data.decisions.map((item,i) => <div className="m-line between" key={item.at+i}>
        <div><strong>{label(item.action)}</strong><small>Founder · {label(item.target)} · {utc(item.at)}</small></div>
        <span className="badge">{label(item.outcome)}</span>
      </div>)}
    </section>
  </div>;
}

export function TodayPage() {
  const support = useTodayInbox();
  const { session } = useAdmin();
  const analytics = session.capabilities.includes('analytics');
  const operations = session.capabilities.includes('operations');
  const showQueue = analytics && operations;
  const queue = useReport<TodayReport>(showQueue ? '/today' : null, undefined, showQueue);
  const ops = useReport<OperationsReport>(operations ? '/operations' : null, undefined, operations);
  const pulse = useReport<AnalyticsReport>(analytics ? '/analytics' : null);
  return <div className="metrics stack">
    <div className="between"><h1>Today</h1><Refresh at={queue.data?.asOf ?? support?.data?.asOf ?? pulse.data?.asOf ?? ops.data?.asOf}
      retry={() => { queue.refresh(); support?.refresh(); ops.refresh(); pulse.refresh(); }}/></div>
    <section className="stack tight">{!analytics ? <small>Product pulse unavailable. Analytics is disabled in this workspace.</small> :
      pulse.data ? <Pulse data={pulse.data}/> : <Pending source="Product pulse" resource={pulse}/>}</section>
    {!operations ? <small>Operations unavailable. Health reporting is disabled in this workspace.</small> :
      ops.data ? <OperationsSummary data={ops.data}/> : <Pending source="Operations" resource={ops}/>}
    {!support ? <small>Support queue unavailable. Intake is disabled in this workspace.</small> :
      !support.data ? <Pending source="Inbox" resource={support}/> :
      <section className="panel stack tight" data-live-queue="">
        <div className="between"><h2>Investigations needing review · {support.data.needsReviewCount}</h2>
          <More to="/inbox?status=needs_review">Open Inbox</More></div>
        <small>Urgent first, then overdue and oldest. Linked threads count once. Updated {utc(support.data.asOf)}</small>
        {support.data.items.slice(0,10).map(row => <div className="m-line between" key={row.id}>
          <div><strong>{row.subject || 'Subject unavailable'}</strong>
            <small>{label(row.priority)} · {label(row.type)} · {row.threadCount === 1 ? '1 thread' : row.threadCount + ' threads'}
              {' · Due ' + utc(row.nextReviewAt ?? row.firstReviewDueAt)}</small>
          </div>
          <More to={threadPath(row.id,'needs_review')}>Review ticket</More>
        </div>)}
      </section>}
    {!showQueue ? <small>Work queue unavailable. Analytics and Operations are both required.</small> :
      queue.data ? <Attention data={queue.data}/> : <Pending source="Work queue" resource={queue}/>}
  </div>;
}
