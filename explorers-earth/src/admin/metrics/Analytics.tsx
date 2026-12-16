import { lazy, Suspense, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { accountTypes, categories, layers, ranges, sources, type AnalyticsReport, type GeoReport,
  type Ranked, type ReportFilter, type TrafficDay } from '../../../../tunes/shared/admin/metrics';
import { Refresh, Select } from '../Common';
import { DailyGrowth } from './DailyGrowth';
import { useAdmin } from '../session';
import { useTodayInbox } from '../support/queue';
import { label, utc } from '../ui';
import { amount, cohortLink, rangeText, share } from './format';
import { More, Pending, Stat } from './parts';
import { useReport } from './useReport';

const Geography = lazy(() => import('./Geography'));
const sections = ['overview','growth','content','traffic','maps','inbox'] as const;
const rangeNames = { '7': 'Last 7 complete days', today: 'Today so far', '30': 'Last 30 complete days',
  '90': 'Last 90 complete days', custom: 'Custom dates' };
const layerNames = {views:'Views', qr:'QR views', profiles:'Public profiles', places:'Public places'};
const categoryNames = Object.fromEntries(categories.map(item => [item,label(item)]));

function dayAgo(n: number) { return new Date(Date.now() - n*86_400_000).toISOString().slice(0,10); }

function CustomDates({ params, apply }: {params: URLSearchParams; apply: (input: Record<string,string>) => void}) {
  const [from, setFrom] = useState(params.get('from') || dayAgo(7));
  const [through, setThrough] = useState(params.get('through') || dayAgo(1));
  const length = (Date.parse(through)-Date.parse(from))/86_400_000 + 1;
  const valid = length >= 1 && length <= 90 && through <= dayAgo(1);
  return <form className="row m-filters" onSubmit={event => { event.preventDefault(); if (valid) apply({from,through}); }}>
    <label>From (UTC)<input required type="date" value={from} max={through} onChange={e => setFrom(e.target.value)}/></label>
    <label>Through (UTC)<input required type="date" value={through} min={from} max={dayAgo(1)} onChange={e => setThrough(e.target.value)}/></label>
    <button disabled={!valid} className="primary">Apply dates</button>
    <small>{valid ? length + ' complete days' : 'Choose 1–90 complete UTC days.'}</small>
  </form>;
}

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
        <p className="muted">Historical ownership evidence is partial. Claims, disputes and grant rates are unavailable.</p>
      </section>
      <section className="panel stack tight">
        <h2>Seven-day activation</h2>
        <p>{amount(c.mature)} starters observed for seven days · {amount(c.firstOwned-c.mature)} younger starters</p>
        <p className="muted">Rate unavailable. The milestone feed does not yet cover every setup, original save and first guest publication in order.</p>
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

const measures = {views:'Views',qr:'QR views',clicks:'Clicks',interactions:'Interactions'};
function TrafficTrend({ rows }: { rows:TrafficDay[] }) {
  const [measure,set] = useState<keyof typeof measures>('views');
  const [selected,select] = useState('');
  const max = Math.max(...rows.map(row => row[measure]),1);
  const chosen = rows.find(row => row.day === selected) ?? rows[rows.length-1];
  if (!chosen) return <p className="muted">Daily series unavailable.</p>;
  return <div className="stack tight">
    <div className="between">
      <div><h3>{measures[measure]} by UTC day</h3>
        <span aria-live="polite">{chosen.day} · <b>{amount(chosen[measure])}</b></span>
      </div>
      <Select name="Chart metric" choices={measures} value={measure} set={value => set(value as keyof typeof measures)}/>
    </div>
    <div className="m-chart" aria-label="Daily activity">
      {rows.map(row => <button key={row.day} aria-label={row.day + ' · ' + amount(row[measure]) + ' ' + measures[measure]}
        aria-pressed={chosen === row} onClick={() => select(row.day)} onFocus={() => select(row.day)} onPointerEnter={() => select(row.day)}>
        <span style={{height: (100 * row[measure]/max)+'%'}}/>
        <small>{row.day.slice(5)}</small>
      </button>)}
    </div>
    <details><summary>Daily counts</summary>
      <div className="m-table"><table><thead><tr><th>Day</th><th>Views</th><th>QR views</th><th>Clicks</th><th>Interactions</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.day}><th scope="row">{row.day}</th>
          <td>{amount(row.views)}</td><td>{amount(row.qr)}</td><td>{amount(row.clicks)}</td><td>{amount(row.interactions)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </div>;
}

function Traffic({data,full}:{data:AnalyticsReport;full:boolean}) {
  const {current:c,previous:p,filter} = data;
  const target = (section:string, qr=false) => '/analytics/' + section + query({...filter,
    ...(qr ? {source:undefined, layer:'qr'} : {})});
  return <section className="panel stack">
    <div className="between"><h2>Visitor activity</h2><More to={target(full?'maps':'traffic')}>{full ? 'Map views' : 'Traffic details'}</More></div>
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
    {full && <>
      <div><h3>Sources · All views in category</h3>
        <small>Campaign source first, then referring domain, then direct. Unrecognized tags and domains are grouped.
          Groups below five combine into Other, with additional suppression when needed.</small>
        <SourceTable rows={c.sources}/>
      </div>
      <div><h3>Most viewed now-public records</h3><small>Up to ten per group by attributed views in range. Minimum five views.</small></div>
      <div className="m-columns">
        <div><h3>Creators</h3>{c.creators.length ? <SourceTable rows={c.creators}/> : <small>No eligible creators.</small>}</div>
        <div><h3>Lists & Guides</h3>
          {c.listsRanked.map((row,i) => <div key={i} className="m-line between">
            <span>{row.name}<small>@{row.creator}</small></span><b>{amount(row.count)}</b>
          </div>)}
          {!c.listsRanked.length && <small>No eligible lists or Guides.</small>}
        </div>
      </div>
    </>}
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

function query(filter:ReportFilter) {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(filter)) if (value) params.set(key,value);
  return params.size ? '?' + params.toString() : '';
}
function dateQuery({range,from,through}:ReportFilter) { return query({range,from,through}); }

export function AnalyticsPage() {
  const {pathname} = useLocation();
  const [params, setParams] = useSearchParams();
  const tab = sections.find(item => pathname === '/analytics/' + item) ?? 'overview';
  const map = tab === 'maps';
  const layer = layers.find(value => value === params.get('layer')) ?? 'views';
  const inventory = map && (layer === 'places' || layer === 'profiles');
  const traffic = tab === 'traffic' || map && !inventory;
  const range = ranges.find(value => value === params.get('range')) ?? '7';
  const category = categories.find(value => value === params.get('category'));
  const source = sources.find(value => value === params.get('source'));
  const accountType = accountTypes.find(value => value === params.get('accountType'));
  const filter:ReportFilter = inventory ? {layer, ...(layer === 'profiles' ? {accountType} : {})} : {
    range, ...(range === 'custom' ? {from:params.get('from') ?? dayAgo(7),through:params.get('through') ?? dayAgo(1)} : {}),
    ...(traffic ? {category,source:map && layer === 'qr' ? undefined : source} : {}), ...(map ? {layer} : {}),
  };
  function apply(values:Record<string,string>) {
    const next = new URLSearchParams(params);
    for (const [key,value] of Object.entries(values)) {
      if (value) next.set(key,value); else next.delete(key);
    }
    if (values.layer === 'qr') next.delete('source');
    if (values.range && values.range !== 'custom') { next.delete('from'); next.delete('through'); }
    setParams(next);
  }
  const analytics = useReport<AnalyticsReport>(map ? null : '/analytics',filter);
  const geography = useReport<GeoReport>(map ? '/analytics/geo' : null,filter);
  const report = map ? geography : analytics;
  const data = report.data;
  const rows = geography.data?.sources ?? analytics.data?.current.sources ?? [];
  const choices = Object.fromEntries(rows.filter(item => sources.some(name => item.name===name)).map(row => [row.name,label(row.name)]));
  if (source && !choices[source]) choices[source] = label(source);
  return <div className="metrics stack">
    <div className="between"><h1>Analytics</h1><Refresh retry={report.refresh} at={data?.asOf}/></div>
    <nav className="tabs" aria-label="Analytics sections">{sections.map(item =>
      <Link key={item} aria-current={tab === item ? 'page' : undefined}
        to={(item === 'overview' ? '/analytics' : '/analytics/' + item) + (params.size ? '?' + params : '')}>
        {label(item)}
      </Link>)}</nav>
    <div className="stack tight">
      <div className="row m-filters">
        {map && <Select name="Layer" value={layer} choices={layerNames} set={layer => apply({layer})}/>}
        {!inventory && <Select name={tab === 'content' ? 'Snapshot history' : 'Date range'} value={range} choices={rangeNames}
          set={range => apply({range})}/>}
        {traffic && <Select name="Category" value={category} choices={{'':'All categories',...categoryNames}} set={category => apply({category})}/>}
        {traffic && !(map && layer === 'qr') && <Select name="Source" value={source}
          choices={{'':'All sources',...choices}} set={source => apply({source})}/>}
        {map && layer === 'profiles' && <Select name="Account type" value={accountType}
          choices={{'':'All types',...Object.fromEntries(accountTypes.map(type => [type,type]))}} set={accountType => apply({accountType})}/>}
      </div>
      {!inventory && range === 'custom' && <CustomDates key={params.toString()} params={params} apply={apply}/>}
      {data?.period && <small>{rangeText(data.period.start,data.period.end)}
        {!map && tab !== 'content' && ' · Compared with ' + rangeText(data.period.priorStart,data.period.priorEnd)}</small>}
      {inventory && <small>Current guest-visible inventory · Date filters do not apply.</small>}
    </div>
    {!data && <Pending source={map ? 'Map data' : 'Analytics'} resource={report}/>}
    {analytics.data && <>
      {(tab === 'overview' || tab === 'growth') && <Growth data={analytics.data} full={tab==='growth'}/>}
      {(tab === 'overview' || tab === 'traffic') && <Traffic data={analytics.data} full={tab==='traffic'}/>}
      {(tab === 'overview' || tab === 'content') && <Content data={analytics.data} full={tab==='content'}/>}
      {tab === 'inbox' && <InboxMetrics data={analytics.data}/>}
    </>}
    {tab === 'growth' && <DailyGrowth filter={filter}/>}
    {geography.data && <Suspense fallback={<p role="status">Loading geography…</p>}>
      <Geography key={params.toString()} report={geography.data}/>
    </Suspense>}
    {data && <small>Definition v{data.version} · Partial coverage. Traffic expires after 366 days. Late arrivals and deletions can change historical counts.
      {data.retention !== 'within' && ' This interval extends outside traffic retention.'}</small>}
  </div>;
}
