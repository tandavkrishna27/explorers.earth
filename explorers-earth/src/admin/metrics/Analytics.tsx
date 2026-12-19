import { lazy, Suspense, useContext } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { accountTypes, layers, type AnalyticsReport, type GeoReport, type GrowthSeriesReport,
  type Ranked, type ReportFilter, type TrafficReport } from '../../../../tunes/shared/admin/metrics';
import { Refresh, Select } from '../Common';
import { DailyGrowth } from './DailyGrowth';
import { GrowthActivationCard } from './GrowthActivation';
import { SessionContext, useAdmin } from '../session';
import { useTodayInbox } from '../support/queue';
import { label, utc } from '../ui';
import { amount, cohortLink, rangeText, share } from './format';
import { More, Pending, Stat } from './parts';
import { useReport } from './useReport';
import { CustomDates, rangeNames, reportDates, updateReportParams } from './reportDates';
import { readTrafficFilter, TrafficDetails, TrafficFilters } from './TrafficDetails';
import { TrafficTrend } from './TrafficTrend';

const Geography = lazy(() => import('./Geography'));
const sections = ['overview','growth','activation','content','traffic','discovery','qr','maps','seeding','inbox'] as const;
const sectionNames: Partial<Record<typeof sections[number], string>> = {
  activation:'Activation & Retention', qr:'QR', seeding:'Seeding & Claims',
};
const layerNames = {views:'Views', qr:'QR views', profiles:'Public profiles', places:'Public places'};

function SourceTable({ rows }: {rows:Ranked[]}) {
  if (!rows.length) return <p className="muted">No source groups available.</p>;
  return <div>{rows.map(row => <div className="m-line between" key={row.name}>
    <span>{label(row.name)}</span><b>{amount(row.count)}</b>
  </div>)}</div>;
}

function Growth({data,full}:{data:AnalyticsReport;full:boolean}) {
  const {current:c,previous:p,period} = data;
  return <>
    <section className="panel stack">
      <div className="between"><h2>Growth</h2>{!full && <More to={'/analytics/growth' + dateQuery(data.filter)}>Ownership cohorts</More>}</div>
      <div className="m-stats">
        <Stat name="New users" value={c.users} previous={p.users} to={cohortLink('/users',period)}/>
        <Stat name="New accounts" value={c.accounts} previous={p.accounts} to={cohortLink('/accounts',period)}/>
        <Stat name="First owned" value={c.firstOwned} previous={p.firstOwned}/>
        <Stat name="Onboarded now" value={share(c.complete,c.firstOwned)} note={amount(c.complete) + ' of ' + amount(c.firstOwned)}/>
      </div>
      <small>Distinct login users and accounts created in range. Onboarding covers nondeleted accounts first owned in range.
        A handover keeps the original creation date.</small>
    </section>
    {full && <>
      <section className="panel stack">
        <h2>Account origins</h2>
        <div className="m-stats">
          <Stat name="Organic" value={c.organicCreated} previous={p.organicCreated} note="Initial signup binding"/>
          <Stat name="Founder seeded" value={c.seededCreated} previous={p.seededCreated} note="Draft creation receipt"/>
          <Stat name="Other or unknown" value={c.unknownOrigin} previous={p.unknownOrigin} note="No proven origin"/>
        </div>
        <h3>Onboarding by first ownership</h3>
        <div className="m-stats">
          <Stat name="At signup" value={share(c.organicComplete,c.organicOwned)} note={amount(c.organicComplete) + ' of ' + amount(c.organicOwned)}/>
          <Stat name="After handover" value={share(c.handoverComplete,c.handovers)} note={amount(c.handoverComplete) + ' of ' + amount(c.handovers)}/>
          <Stat name="Incomplete" value={c.firstOwned - c.complete}/>
        </div>
        <p className="muted">Historical ownership evidence is partial. Dispute and grant rates are unavailable.</p>
      </section>
    </>}
  </>;
}

function Content({data,full}:{data:AnalyticsReport;full:boolean}) {
  const c = data.current;
  const complete = data.snapshots.filter(row => row.coverage === 'complete');
  return <section className="panel stack" id="lists">
    <div className="between"><div><h2>Public inventory</h2><small>Current guest visibility · {utc(data.asOf)}</small></div>
      <More to={full ? '/content?guestVisible=true' : '/analytics/content'}>{full ? 'Browse content' : 'Content breakdown'}</More></div>
    <div className="m-stats">
      <Stat name="Public profiles" value={c.publicProfiles} note="Guest-visible now, including empty profiles"/>
      <Stat name="Lists" value={c.lists} to="/content?guestVisible=true&type=list"/>
      <Stat name="Guides" value={c.guides} to="/content?guestVisible=true&type=guide"/>
      <Stat name="Recommendations" value={c.recommendations} to="/content?guestVisible=true&type=recommendation"/>
    </div>
    <small>Each recommendation counts once across visible parents. Samples, archived items and Guide stops are excluded.</small>
    {full && <>
      <div className="m-columns">
        <div>
          <h3>Profiles by management</h3>
          <SourceTable rows={[{ name: 'Connected',count:c.owned },{ name:'Unclaimed',count:c.unclaimed },
            { name:'Other eligible',count:c.publicProfiles-c.owned-c.unclaimed }]}/>
        </div>
        <div>
          <h3>People</h3>
          <SourceTable rows={[{name:'Distinct subjects',count:c.people},{name:'Endorsements',count:c.endorsements},{name:'Authors',count:c.authors}]}/>
        </div>
      </div>
      <h3>Content by category</h3>
      {c.categories.length === 0 ? <p className="muted">No eligible content.</p> :
        <div className="m-table"><table>
          <thead><tr><th>Category</th><th>Lists or Guides</th><th>Recommendations</th></tr></thead>
          <tbody>{c.categories.map(row => <tr key={row.category}>
            <th scope="row"><Link to={'/content?guestVisible=true&category=' + row.category}>{label(row.category)}</Link></th>
            <td>{amount(row.collections)}</td><td>{row.category === 'guides' ? '—' : amount(row.recommendations)}</td>
          </tr>)}</tbody>
        </table></div>}
      <details><summary>Profile snapshots · {complete.length} complete days in range</summary>
        {!data.snapshots.length && <p className="muted">No captures available. Current visibility cannot reconstruct earlier days.</p>}
        {data.snapshots.map(row => <div className="m-line between" key={row.day}>
          <span>{row.day} · {label(row.coverage)}</span><b>{amount(row.value)}</b><small>Captured {utc(row.capturedAt)}</small>
        </div>)}
      </details>
    </>}
  </section>;
}

function Traffic({data}:{data:AnalyticsReport}) {
  const {current:c,previous:p,filter} = data;
  const target = (section:string, qr=false) => '/analytics/' + section + query({...filter,
    ...(qr ? {source:undefined, layer:'qr'} : {})});
  return <section className="panel stack">
    <div className="between"><h2>Visitor activity</h2><More to={target('traffic')}>Traffic details</More></div>
    <div className="m-stats">
      <Stat name="Views" value={c.views} previous={p.views}/>
      <Stat name="QR views" value={filter.source ? null : c.qr} previous={filter.source ? undefined : p.qr}
        note={filter.source ? 'Open QR map to clear source' : c.views ? share(c.qr,c.views) + ' of ' + amount(c.views) + ' views' : 'No comparable views'}
        to={target('maps',true)}/>
      <Stat name="Clicks" value={c.clicks} previous={p.clicks}/>
      <Stat name="Interactions" value={c.interactions} previous={p.interactions}/>
    </div>
    <small>Accepted events by occurrence time, counted once per account and client key. Guide opens count as interactions.
      QR views carry both QR tags and may repeat. Physical scans and unique people are unknown.</small>
    {c.views === null ? <p className="muted">No reportable population for these filters.</p> : <TrafficTrend rows={c.daily}/>}
  </section>;
}

function InboxMetrics({data}:{data:AnalyticsReport}) {
  const read = useTodayInbox();
  const { session } = useAdmin();
  return <section className="panel stack">
    <h2>Inbox</h2>
    {!read ? <p>Ticket metrics are unavailable. This environment has no connected support queue.</p> :
      !read.data ? <Pending resource={read} source="Inbox"/> : <>
        <Stat name="Investigations needing review" value={read.data.needsReviewCount} to="/inbox?status=needs_review" note={utc(read.data.asOf)}/>
        <p className="muted">Linked threads count once. Historical support metrics are unavailable.</p>
      </>}
    <h3>Access & moderation</h3>
    <div className="m-stats">
      <Stat name="Google verifications" value={data.signIns} note="Successful in range" to="/audit?filter=access"/>
      <Stat name="Private records read" value={data.inspections} note="Profile and item access in range" to="/audit"/>
      <Stat name="Valid admin sessions" value={data.sessions} note="Now" to="/settings/sessions"/>
      <Stat name="Active restrictions" value={data.activeHolds} note="All unreleased visibility holds"
        to={session.capabilities.includes('records') ? '/content?reviews=active' : undefined}/>
      <Stat name="Verified accounts" value={data.verified} note="Now"/>
    </div>
  </section>;
}

function Discovery() {
  return <section className="panel stack" aria-labelledby="discovery-heading">
    <h2 id="discovery-heading">Discovery</h2>
    <p>Searches, zero-result rate and search result clicks are unavailable. The retained event stream does not record search activity.</p>
  </section>;
}

function query(filter:ReportFilter) {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(filter)) if (value) params.set(key,value);
  return params.size ? '?' + params.toString() : '';
}
function dateQuery({range,from,through}:ReportFilter) { return query({range,from,through}); }

export function AnalyticsPage() {
  const {pathname,search} = useLocation();
  const auth = useContext(SessionContext);
  const [params, setParams] = useSearchParams();
  const tab = sections.find(item => pathname === '/analytics/' + item) ?? 'overview';
  const map = tab === 'maps';
  const layer = layers.find(value => value === params.get('layer')) ?? 'views';
  const inventory = map && (layer === 'places' || layer === 'profiles');
  const traffic = tab === 'traffic' || tab === 'qr' || map && !inventory;
  const series = tab === 'activation' || tab === 'seeding';
  const discovery = tab === 'discovery';
  const dates = tab === 'activation' && !params.has('range') ? {range:'30' as const} : reportDates(params);
  const today = dates.range === 'today';
  const accountType = accountTypes.find(value => value === params.get('accountType'));
  const inventoryFilter:ReportFilter = layer === 'profiles' ? {layer,accountType} : {layer};
  const trafficFilter = readTrafficFilter(params,map ? layer === 'qr' ? 'geo_qr' : 'geo_views' : tab === 'qr' ? 'qr' : 'traffic');
  const apply = (values:Record<string,string>) => setParams(updateReportParams(params,values));
  const analytics = useReport<AnalyticsReport>(map || traffic || series || discovery ? null : '/analytics',dates);
  const geography = useReport<GeoReport>(inventory ? '/analytics/geo' : null,inventoryFilter);
  const activity = useReport<TrafficReport>(traffic ? '/analytics/traffic' : null,trafficFilter);
  const retained = useReport<GrowthSeriesReport>((series || tab === 'growth') && !today ? '/analytics/growth-series' : null, dates);
  const report = series ? retained : traffic ? activity : inventory ? geography : analytics;
  const data = report.data;
  const summary = analytics.data ?? geography.data;
  return <div className="metrics stack">
    <div className="between"><h1>Analytics</h1>{!discovery && !(series && today) && <Refresh retry={report.refresh} at={data?.asOf}/>}</div>
    <nav className="tabs" aria-label="Analytics sections">{sections.map(item =>
      <Link key={item} aria-current={tab === item ? 'page' : undefined}
        to={(item === 'overview' ? '/analytics' : '/analytics/' + item) + search}>
        {sectionNames[item] ?? label(item)}
      </Link>)}</nav>
    <div className="stack tight">
      <div className="row m-filters">
        {map && <Select name="Layer" value={layer} choices={layerNames} set={layer => apply({layer})}/>}
        {!inventory && !traffic && !discovery && <Select name={tab === 'content' ? 'Snapshot history' : 'Date range'} value={dates.range}
          choices={rangeNames} set={range => apply({range})}/>}
        {inventory && layer === 'profiles' && <Select name="Account type" value={accountType}
          choices={{'':'All types',...Object.fromEntries(accountTypes.map(type => [type,type]))}} set={accountType => apply({accountType})}/>}
      </div>
      {traffic && <TrafficFilters params={params} filter={trafficFilter} apply={apply}/>}
      {!inventory && !traffic && !discovery && dates.range === 'custom' && <CustomDates key={search} params={params} apply={apply}/>}
      {analytics.data?.period && <small>{rangeText(analytics.data.period.start,analytics.data.period.end)}
        {tab !== 'content' && ' · Compared with ' + rangeText(analytics.data.period.priorStart,analytics.data.period.priorEnd)}</small>}
      {inventory && <small>Current guest-visible inventory · Date filters do not apply.</small>}
    </div>
    {!data && !discovery && !series && <Pending source={map ? 'Map data' : 'Analytics'} resource={report}/>}
    {discovery && <Discovery/>}
    {tab === 'activation' && <>
      {retained.failed ? <Pending source="Activation" resource={retained}/> :
        <GrowthActivationCard data={retained.data?.activation} today={today}
          loading={!today && !retained.data} showFunnel/>}
      <section className="panel stack">
        <h2>Creator retention</h2>
        <p>Day 1, 7 and 30 retention and active creator counts are unavailable. First milestones describe activation. Retention requires a covered record of subsequent creator activity.</p>
      </section>
    </>}
    {tab === 'seeding' && <DailyGrowth today={today} resource={retained} seeding/>}
    {analytics.data && <>
      {(tab === 'overview' || tab === 'growth') && <Growth data={analytics.data} full={tab==='growth'}/>}
      {tab === 'overview' && <Traffic data={analytics.data}/>}
      {(tab === 'overview' || tab === 'content') && <Content data={analytics.data} full={tab==='content'}/>}
      {tab === 'inbox' && <InboxMetrics data={analytics.data}/>}
    </>}
    {tab === 'growth' && <DailyGrowth today={today} resource={retained}/>}
    {geography.data && <Suspense fallback={<p role="status">Loading geography…</p>}>
      <Geography key={search} report={geography.data}/>
    </Suspense>}
    {activity.data && <TrafficDetails key={search} report={activity.data} origin={pathname+search}
      allowAccountLinks={auth?.session.capabilities.includes('records')}/>}
    {summary && <small>Definition v{summary.version} · Partial coverage. Traffic expires after 366 days. Late arrivals and deletions can change historical counts.
      {summary.retention !== 'within' && ' This interval extends outside traffic retention.'}</small>}
  </div>;
}
