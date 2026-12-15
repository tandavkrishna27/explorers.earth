import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Copy } from 'lucide-react';
import { probes, type HealthState, type OperationsReport } from '../../../../tunes/shared/admin/metrics';
import { Facts, Refresh } from '../Common';
import { label, utc } from '../ui';
import { age, amount } from './format';
import { More, Pending, Stat } from './parts';
import { useReport } from './useReport';

const workers = { lifecycle: 'Account lifecycle', media: 'Media cleanup', analytics: 'Traffic retention', reporting: 'Daily snapshots' };
const probeNames = {
  live: 'Process liveness', ready: 'Database & schema', dns: 'DNS', tls: 'TLS',
  'sign-in': 'Founder sign-in', storage: 'Storage', pool: 'Connection pool', latency: 'API latency',
  errors: 'API errors', deployment: 'Deployment', backup: 'Backup', restore: 'Restore drill',
};

function State({ state }: {state:HealthState}) {
  const style = state === 'Critical' ? 'bad' : state === 'Warning' ? 'warn' : state === 'Healthy' ? 'good' : '';
  return <span className={'badge ' + style}>{state}</span>;
}

function CopySummary({ data, reference, state, code, at }: {
  data:OperationsReport; reference:string; state:string; code:string|null; at:string;
}) {
  const [message, update] = useState('');
  async function copy() {
    try {
      const summary = [data.environment, new Date(at).toISOString(), reference, state, code ?? 'NO_CODE'];
      await navigator.clipboard.writeText(summary.join(' · '));
      update('Copied');
    } catch { update('Clipboard unavailable'); }
  }
  return <div className="row"><button onClick={copy}><Copy aria-hidden size={15}/> Copy summary</button>
    <small role="status">{message}</small></div>;
}

function Jobs({data}:{data:OperationsReport}) {
  return <div>{Object.entries(workers).map(([key,title]) => {
    const run = data.jobs.find(item => item.key === key);
    return <div key={key} className="m-line">
      <div className="between"><strong>{title}</strong><State state={run?.health ?? 'Unknown'}/></div>
      {!run ? <small>No observation. Check the worker and its reporting connection.</small> :
        <div className="stack tight">
          <small>Last start {utc(run.startedAt)} · Last success {utc(run.successAt)}</small>
          <div className="row">
            <span>{label(run.state)}</span>
            {run.finishedAt && <span>{amount(Date.parse(run.finishedAt)-Date.parse(run.startedAt))} ms</span>}
            <span>{amount(run.processed)} processed</span><span>{amount(run.failed)} failed</span>
            <span>{amount(run.skipped)} skipped</span>
          </div>
          <small>Reference {run.reference}{run.code ? ' · ' + run.code : ''}</small>
          <CopySummary data={data} reference={run.reference} at={run.finishedAt ?? run.startedAt} state={run.state} code={run.code}/>
        </div>}
    </div>;
  })}</div>;
}

export function OperationsSummary({data}:{data:OperationsReport}) {
  const ready = data.probes.find(probe => probe.name === 'ready');
  const warnings = data.jobs.filter(job => ['Warning','Critical'].includes(job.health)).length;
  const missing = Object.keys(workers).length - data.jobs.filter(job => job.health !== 'Unknown').length;
  return <section className="panel stack tight">
    <div className="between"><h2 className="row"><Activity size={19}/>Operations</h2><More to="/operations">Open diagnostics</More></div>
    <div className="m-health">
      <span>Readiness <State state={ready?.state ?? 'Unknown'}/></span>
      <span>Delayed or failed <b>{warnings}</b></span>
      <span>Jobs unknown <b>{missing}</b></span>
      <span>Cleanup overdue <b>{data.overdue}</b></span>
    </div>
    <details><summary>Worker details · Checked {utc(data.asOf)}</summary><Jobs data={data}/></details>
  </section>;
}

function Diagnostics({data}:{data:OperationsReport}) {
  const media = data.media;
  return <>
    <section className="panel stack" id="lifecycle">
      <h2>Account recovery & deletion</h2>
      <div className="m-stats">
        <Stat name="Pending deletion" value={data.pending} note="Includes accounts in grace"/>
        <Stat name="Overdue cleanup" value={data.overdue} note="60 minutes beyond eligibility"/>
        <Stat name="Lifecycle exceptions" value={data.exceptions} note="Latest operation per account"/>
      </div>
      <small>Deletion has a 30-day grace period. Up to 25 pending or failed operations appear below, exceptions first.</small>
      {data.lifecycle.map(row => <details key={row.account}>
        <summary>{label(row.kind)} · {label(row.state)} {row.issue && <State state="Warning"/>}</summary>
        <div className="stack tight">
          <Facts rows={[
            ['First seen',utc(row.first_seen)],['Last transition',utc(row.changed)],['Initiated by',label(row.initiator)],
            ['Eligible',row.eligible ? utc(row.eligible) : 'Does not apply'],['Reference',row.reference],['Reason',row.code ?? 'None recorded'],
          ]}/>
          <p>{row.state === 'failed' ? 'Escalate this failure with its reference.' : row.state === 'missing'
            ? 'A transition is missing. Ask engineering to reconcile the latest state.' : row.issue
            ? 'Review retry status and dependencies before escalating.' : 'Await the scheduled worker.'}</p>
          <div className="between">
            <Link to={'/accounts/' + encodeURIComponent(row.account)}>Check account</Link>
            {row.reference && <CopySummary data={data} reference={row.reference} state={row.state} code={row.code} at={row.changed}/>}
          </div>
        </div>
      </details>)}
    </section>
    <section className="panel stack">
      <h2>Media cleanup</h2>
      {media ? <>
        <div className="m-stats">
          <Stat name="Pending deletes" value={media.pending}/><Stat name="Uploads over 10 min" value={media.uploads}/>
          <Stat name="Unused over 24 h" value={media.unreferenced}/><Stat name="Affected accounts" value={media.accounts}/>
        </div>
        <small>All eligible assets in {data.environment}.{media.oldest && ' Oldest eligible for ' + age(media.oldest,data.asOf) + '.'}</small>
      </> : <p className="muted">Unavailable for this storage environment.</p>}
    </section>
    <section className="panel stack tight">
      <h2>Maintenance</h2>
      <p className="muted">Minute jobs warn after five missed minutes. Reporting runs daily. Latest complete snapshot {utc(data.latestSnapshot)}.</p>
      <Jobs data={data}/>
    </section>
    <section className="panel stack">
      <h2>Service checks</h2>
      <p className="muted">Missing or stale checks are unknown. Confirm incidents in external monitoring before escalating.</p>
      <div className="m-health-grid">
        <div className="m-line"><div className="between"><strong>Private schema & grant</strong><State state="Healthy"/></div><small>Read at {utc(data.asOf)}</small></div>
        {probes.map(name => {
          const probe = data.probes.find(item => item.name === name);
          return <div key={name} className="m-line">
            <div className="between"><strong>{probeNames[name]}</strong><State state={probe?.state ?? 'Unknown'}/></div>
            {probe && <small>{utc(probe.at)} · {amount(probe.durationMs)} ms</small>}
          </div>;
        })}
      </div>
      <small>Provider quotas, spend and availability are unknown. Ticket linkage is unavailable.</small>
    </section>
  </>;
}

export function OperationsPage() {
  const read = useReport<OperationsReport>('/operations',undefined,true);
  return <div className="metrics stack">
    <div className="between"><div><Link to="/">Today</Link><h1>Operations</h1></div>
      <Refresh retry={read.refresh} at={read.data?.asOf}/></div>
    {read.data ? <Diagnostics data={read.data}/> : <Pending resource={read} source="Operations"/>}
  </div>;
}
