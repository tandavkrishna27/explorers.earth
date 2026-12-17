import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { categories, sources, trafficModes, trafficTargets, type GeoReport, type TrafficCounts,
  type TrafficFilter, type TrafficReport } from '../../../../tunes/shared/admin/metrics';
import { Refresh, Select } from '../Common';
import { label } from '../ui';
import { useReport } from './useReport';
import { amount, rangeText, qrViewShare } from './format';
import { More, Pending, Stat } from './parts';
import { CustomDates, rangeNames, reportDates, updateReportParams } from './reportDates';
import { TrafficTrend } from './TrafficTrend';

const Geography = lazy(() => import('./Geography'));
const targets = {
  profile:'Profiles', list:'Lists', guide:'Guides', recommendation:'Recommendations',
  category:'Category traffic without item attribution', other:'Other targets',
};
const titles = {views:'Views', qr:'QR views', clicks:'Clicks', interactions:'Interactions'} as const;
const bases = {anonymous:'Anonymous basis', consented:'Consented basis', unknown:'Unknown basis'};
const unavailable = {
  limited:'This range exceeds the reporting limit. Choose a shorter UTC interval.',
  no_coverage:'No retained event records establish coverage for this period.',
  outside:'The selected period is outside traffic retention.',
};

export function readTrafficFilter(params: URLSearchParams, mode:TrafficFilter['mode']): TrafficFilter {
  return {
    ...reportDates(params), mode,
    target: trafficTargets.find(value => value === params.get('target')),
    category: categories.find(value => value === params.get('category')),
    source: mode === 'qr' || mode === 'geo_qr' ? undefined : sources.find(value => value === params.get('source')),
  };
}

export function trafficSearch(filter:TrafficFilter, extras:Record<string,string> = {}) {
  const params = new URLSearchParams(extras);
  const { mode, ...filters } = filter;
  for (const [key,value] of Object.entries(filters)) if (value) params.set(key,value);
  return '?' + params;
}

function choices(values: readonly string[]) {
  return Object.fromEntries(values.map(key => [key,label(key)]));
}

export function TrafficFilters({params,filter,apply,dates=true}: {
  params:URLSearchParams; filter:TrafficFilter; apply:(values:Record<string,string>)=>void; dates?:boolean;
}) {
  return <>
    <div className="row m-filters">
      {dates && <Select name="Date range" value={filter.range} choices={rangeNames} set={range => apply({range})}/>}
      <Select name="Target" value={filter.target} choices={{'':'All targets',...targets}} set={target => apply({target})}/>
      <Select name="Category" value={filter.category} choices={{'':'All categories',...choices(categories)}} set={category => apply({category})}/>
      {filter.mode !== 'qr' && filter.mode !== 'geo_qr' && <Select name="Source" value={filter.source}
        choices={{'':'All sources',...choices(sources)}} set={source => apply({source})}/>}
    </div>
    {dates && filter.range === 'custom' && <CustomDates key={[params.get('from'),params.get('through')].join('/')} params={params} apply={apply}/>}
  </>;
}

function csvCell(value:string | number | null | undefined) {
  if (value == null) return '';
  const content = String(value);
  const safe = typeof value === 'string' && /^[\s]*[=+@-]/.test(content) ? "'" + content : content;
  return '"' + safe.split('"').join('""') + '"';
}

export function trafficCsv(report:TrafficReport) {
  const { account, period, filter, daily = [], groups = [], accounts = [] } = report;
  if (report.status !== 'available' || daily.length > 90 || groups.length > 300 || accounts.length > 10) return null;
  const prefix = [filter.mode,account,period.start,period.end,filter.target,filter.category,filter.source,report.asOf,report.retention];
  const lines = [
    ['report','account_id','start_utc','end_utc_exclusive','target_filter','category_filter','source_filter','as_of_utc','retention',
      'dimension','value','views','qr_views','clicks','interactions','known_country','comparable_views'],
    [...prefix,'totals','',report.views,report.qr,report.clicks,report.interactions,report.known,report.comparable],
    ...daily.map(day => [...prefix,'day',day.day,day.views,day.qr,day.clicks,day.interactions]),
    ...groups.map(group => [...prefix,group.dimension,group.name,group.count]),
    ...accounts.map(row => [...prefix,'account',row.handle,row.count]),
  ];
  const columns = lines[0].length;
  return lines.map(row => Array.from({length:columns}, (_,index) => csvCell(row[index])).join(',')).join('\r\n') + '\r\n';
}

function Download({report}: {report:TrafficReport}) {
  const [failed,setFailed] = useState(false);
  function download() {
    try {
      const csv = trafficCsv(report);
      if (csv === null) { setFailed(true); return; }
      const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      try {
        link.href = url;
        link.download = report.filter.mode + '-' + report.period.start.slice(0,10) + '.csv';
        document.body.append(link);
        link.click();
        setFailed(false);
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url),1000);
      }
    } catch { setFailed(true); }
  }
  return <div>
    <button type="button" onClick={download}>Download CSV</button>
    {failed && <p role="status">The CSV could not be downloaded.</p>}
  </div>;
}

function trafficGeo(report:TrafficReport): GeoReport {
  const {mode, ...filter} = report.filter;
  return {
    asOf:report.asOf, version:report.version, coverage:report.coverage, period:report.period, retention:report.retention,
    filter:{...filter,layer:mode === 'geo_qr' ? 'qr' : 'views'}, total:report.views ?? null, known:report.known ?? null,
    comparable:report.comparable ?? undefined,
    rows:(report.groups ?? []).filter(row => row.dimension === 'country'), protectedTraffic:true,
  };
}

export function TrafficDetails({report,origin,allowAccountLinks=false}: {
  report:TrafficReport; origin?:string; allowAccountLinks?:boolean;
}) {
  const {account,filter} = report;
  const qr = filter.mode === 'qr' || filter.mode === 'geo_qr';
  const map = filter.mode === 'geo_views' || filter.mode === 'geo_qr';
  const mapLink = account
    ? '/accounts/' + encodeURIComponent(account) + '/analytics' + trafficSearch(filter,{mode:qr?'geo_qr':'geo_views', ...(origin ? {returnTo:origin} : {})})
    : '/analytics/maps' + trafficSearch(filter,{layer:qr?'qr':'views'});
  const groups = report.groups ?? [];
  const metrics: (keyof TrafficCounts)[] = qr ? ['qr'] : ['views','qr','clicks','interactions'];
  if (report.status !== 'available') return <p role="status">{unavailable[report.status]}</p>;
  return <>
    <div className="between">
      <p>{rangeText(report.period.start,report.period.end)}{filter.range === 'today' && ' · Today is incomplete'}
        {report.retention === 'partial' && ' · Part of this interval is outside retention'}</p>
      <Download report={report}/>
    </div>
    {map ? <Suspense fallback={<p role="status">Loading geography…</p>}>
      <Geography report={trafficGeo(report)}/>
    </Suspense> : <section className="panel stack">
      <div className="between"><h2>{qr ? 'QR-tagged traffic' : 'Visitor activity'}</h2><More to={mapLink}>{qr ? 'Map QR views' : 'Map views'}</More></div>
      <div className="m-stats">
        {metrics.map(key => <Stat key={key} name={titles[key]} value={report[key] ?? 'Withheld'}/>)}
        {qr && <Stat name="QR share of views" {...qrViewShare(report.qr,report.comparable)}/>}
      </div>
      <small>{qr ? 'Accepted views bearing both QR tags. Repeated views count again. Physical scans and unique visitors are unavailable.'
        : 'Accepted view, click and interaction events. A stored collection target attributes a list or guide. Events without an item reference remain at category level.'}</small>
      <TrafficTrend rows={report.daily ?? []} onlyQr={qr}/>
      {(['target','source','basis'] as const).filter(dimension => dimension !== 'source' || !qr).map(dimension => {
        const rows = groups.filter(row => row.dimension === dimension);
        return <div key={dimension}>
          <h3>{dimension === 'basis' ? 'Views by collection basis' : 'Views by ' + dimension}</h3>
          {rows.length ? rows.map(row => <div className="m-line between" key={row.name}>
            <span>{({target:targets,basis:bases,source:{}}[dimension] as Record<string,string>)[row.name] ?? label(row.name)}</span><b>{amount(row.count)}</b>
          </div>) : <small>No reportable groups.</small>}
        </div>;
      })}
      {allowAccountLinks && !!report.accounts?.length && <div>
        <h3>{qr ? 'Public accounts by QR views' : 'Most viewed public accounts'}</h3>
        {report.accounts.map(row => <div className="m-line between" key={row.id}>
          <Link to={'/accounts/' + encodeURIComponent(row.id) + '/analytics' + trafficSearch(filter,
            {mode:filter.mode,...(origin ? {returnTo:origin} : {})})}>@{row.handle}</Link><b>{amount(row.count)}</b>
        </div>)}
      </div>}
    </section>}
    <small>Coverage is partial. Small groups can be withheld. Accepted events can arrive late or be deleted. Visitor registration, identity, city and device breakdowns are unavailable.</small>
  </>;
}

export function AccountAnalytics({accountId,guestVisible}: {accountId:string; guestVisible:boolean}) {
  const [params,setParams] = useSearchParams();
  const mode = trafficModes.find(item => item === params.get('mode')) ?? 'traffic';
  const filter = readTrafficFilter(params,mode);
  const resource = useReport<TrafficReport>(guestVisible ? '/analytics/accounts/' + encodeURIComponent(accountId) : null,filter);
  const origin = params.get('returnTo') ?? '';
  const back = /^\/analytics\/(traffic|qr)(\?|$)/.test(origin) ? origin : undefined;
  function apply(values:Record<string,string>) {
    setParams(updateReportParams(params,values));
  }
  return <div className="metrics stack">
    <div className="between"><h2>Account analytics</h2>{guestVisible && <Refresh retry={resource.refresh} at={resource.data?.asOf}/>}</div>
    {back && <Link to={back}>Back to analytics</Link>}
    {!guestVisible ? <p>Traffic reporting is available for guest-visible accounts.</p> : <>
      <Select name="Account report" value={mode} choices={{traffic:'Traffic',qr:'QR views',geo_views:'Views by country',geo_qr:'QR views by country'}}
        set={mode => apply({mode})}/>
      <TrafficFilters params={params} filter={filter} apply={apply}/>
      {resource.data ? <TrafficDetails key={params.toString()} report={resource.data} origin={back}/>
        : <Pending source="Account analytics" resource={resource}/>}
    </>}
  </div>;
}
