import { useId, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import type { HealthState, JobRun, Probe } from '../../../../tunes/shared/admin/metrics';

const checks: Record<JobRun['key'] | Probe['name'] | 'schema', [string,string]> = {
  lifecycle: ['Account lifecycle','Processes account recovery and deletion.'],
  media: ['Media cleanup','Removes eligible files from storage.'],
  analytics: ['Traffic retention','Expires old traffic data.'],
  reporting: ['Daily snapshots','Builds daily reporting totals.'],
  live: ['Process liveness','Checks that the service responds.'],
  ready: ['Database & schema','Checks database connectivity and schema readiness.'],
  dns: ['DNS','Checks whether the domain resolves.'],
  tls: ['TLS','Checks the secure connection and certificate.'],
  'sign-in': ['Founder sign-in','Checks availability of the founder login.'],
  storage: ['Storage','Checks access to file storage.'],
  pool: ['Connection pool','Checks database connection capacity.'],
  latency: ['API latency','Checks how quickly the API responds.'],
  errors: ['API errors','Checks whether API requests are failing.'],
  deployment: ['Deployment','Checks release status.'],
  backup: ['Backup','Checks the reported backup status.'],
  restore: ['Restore drill','Checks the result of a practice recovery.'],
  schema: ['Private schema & grant','This report required access to private data through the founder grant.'],
};

const outcomes: Record<HealthState,[string,string]> = {
  Healthy: ['Last check passed.', 'No action needed.'],
  Unknown: ['No confirmed result.', 'Check reporting and the last observation.'],
  Paused: ['Work is paused.', 'Confirm the pause is intentional.'],
  Warning: ['Work is late or incomplete.', 'Check the schedule and failed or skipped items.'],
  Critical: ['Last check failed.', 'Verify the failure in monitoring and escalate if it persists.'],
  Unavailable: ['The source is unavailable.', 'Check access and source configuration.'],
};

export function describeHealth(key:string,state:HealthState) {
  const [label,description] = Object.prototype.hasOwnProperty.call(checks,key) ? checks[key as keyof typeof checks] : [key,''];
  const [result,nextStep] = outcomes[state];
  return {label, meaning: description + ' ' + result, nextStep};
}

export function HealthHelp({name,state,title}: {name:keyof typeof checks; state:HealthState; title?:string}) {
  const {label,meaning,nextStep} = describeHealth(name,state);
  const id = useId();
  const [open,setOpen] = useState(false);
  const style = state === 'Critical' ? 'bad' : state === 'Warning' ? 'warn' : state === 'Healthy' ? 'good' : '';
  return <div className="m-check" onMouseLeave={() => setOpen(false)}>
    <button type="button" className="quiet" aria-label={(title ?? label) + ' · ' + state}
      aria-describedby={open ? id : undefined} aria-expanded={open}
      onMouseEnter={() => setOpen(true)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onClick={() => setOpen(true)} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
      }}>
      <strong>{title ?? label}</strong><span className={'badge ' + style}>{state} <CircleHelp size={14} aria-hidden/></span>
    </button>
    {open && <small id={id} role="tooltip">{meaning} {nextStep}</small>}
  </div>;
}
