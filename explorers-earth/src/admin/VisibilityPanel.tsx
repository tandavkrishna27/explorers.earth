import type { PublicResult } from '../../../tunes/shared/admin/records';
import { label } from './ui';

const colors = { passed: 'good', blocked: 'bad', unknown: 'warn', inapplicable: '' };

export function VisibilityPanel({ result }: { result: PublicResult }) {
  return <section className="panel stack">
    <h2>Visibility checks</h2>
    {result.checks.length === 0 && <p className="muted">No individual checks available.</p>}
    {result.checks.map(check => <div key={check.key} className="between rule">
      <span>{label(check.key)}</span><span className={'badge ' + colors[check.result]}>{label(check.result)}</span>
    </div>)}
    {!!result.eligibleParents.length && <small>Eligible parent lists · {result.eligibleParents.length}</small>}
  </section>;
}
