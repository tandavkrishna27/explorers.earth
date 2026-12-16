import { useId, useState } from 'react';
import type { GrowthCapture as Capture, GrowthDay, GrowthSeriesReport, ReportFilter } from '../../../../tunes/shared/admin/metrics';
import { Select } from '../Common';
import { utc } from '../ui';
import { amount, rangeText } from './format';
import { GrowthActivationCard } from './GrowthActivation';
import { Pending } from './parts';
import { useReport } from './useReport';

const measures = { users: 'New users', accounts: 'New accounts' };
const captureStatus = {
  complete: 'Unavailable',
  partial: 'Partial capture',
  unavailable: 'Unavailable',
  missing: 'No capture',
};

function plottedValue(capture: Capture) {
  return capture.coverage === 'complete' || capture.coverage === 'partial' ? capture.value : null;
}

function CaptureCell({ capture }: { capture: Capture }) {
  return <td className="m-growth-capture">
    <strong>{capture.value === null ? captureStatus[capture.coverage] : amount(capture.value)}</strong>
    {capture.value !== null && capture.coverage !== 'complete' && <small>{captureStatus[capture.coverage]}</small>}
    {capture.capturedAt && <small>Captured {utc(capture.capturedAt)}</small>}
  </td>;
}

function GrowthTrend({ rows }: { rows: GrowthDay[] }) {
  const [measure, setMeasure] = useState<keyof typeof measures>('users');
  const [selected, select] = useState('');
  const chosen = rows.find(row => row.day === selected) ?? rows[rows.length - 1];
  if (!chosen) return <p className="muted">No daily growth rows in this range.</p>;

  const max = Math.max(...rows.map(row => plottedValue(row[measure]) ?? 0), 1);
  const hasPartial = rows.some(row => row[measure].coverage === 'partial' && row[measure].value !== null);
  const pointLabel = (row: GrowthDay) => {
    const capture = row[measure];
    const value = plottedValue(capture);
    return row.day + ' · ' + (value === null ? captureStatus[capture.coverage]
      : amount(value) + ' ' + measures[measure].toLowerCase() + (capture.coverage === 'partial' ? ' · Partial capture' : ''));
  };

  return <>
    <div className="between">
      <p aria-live="polite">{pointLabel(chosen)}</p>
      <Select name="Growth metric" choices={measures} value={measure} set={value => setMeasure(value as keyof typeof measures)}/>
    </div>
    <div className="m-chart m-growth-chart" role="group" aria-label={measures[measure] + ' by UTC day'}>
      {rows.map(row => {
        const capture = row[measure];
        const value = plottedValue(capture);
        return <button key={row.day} aria-label={pointLabel(row)} aria-pressed={row === chosen}
          onClick={() => select(row.day)} onFocus={() => select(row.day)} onPointerEnter={() => select(row.day)}>
          {value !== null && <span className={capture.coverage === 'partial' ? 'm-growth-partial' : undefined}
            data-zero={value === 0 || undefined} style={{height: (100 * value / max) + '%'}}/>}
          <small>{row.day.slice(5)}</small>
        </button>;
      })}
    </div>
    {hasPartial && <small>Striped bars and dashed zero markers indicate partial captures.</small>}
    <details><summary>Daily counts</summary>
      <div className="m-table" tabIndex={0} role="region" aria-label="Daily growth table">
        <table aria-label="Daily growth by UTC day">
          <thead><tr><th scope="col">Day (UTC)</th><th scope="col">New users</th><th scope="col">New accounts</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.day}>
            <th scope="row">{row.day}</th><CaptureCell capture={row.users}/><CaptureCell capture={row.accounts}/>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </>;
}

export function DailyGrowth({ filter: { range, from, through } }: { filter: ReportFilter }) {
  const heading = useId();
  const today = range === 'today';
  const resource = useReport<GrowthSeriesReport>(today ? null : '/analytics/growth-series', { range, from, through });
  const report = resource.data;
  return <>
    <GrowthActivationCard data={report?.activation} today={today} loading={!today && !report && !resource.failed}/>
    <section className="panel stack" aria-labelledby={heading}>
      <h2 id={heading}>Daily growth</h2>
      {today ? <p>Daily growth uses complete UTC days.</p> : !report ? <Pending source="Daily growth" resource={resource}/> : <>
        <small>{rangeText(report.from, report.toExclusive)} · Reported {utc(report.asOf)}</small>
        <GrowthTrend rows={report.rows}/>
      </>}
    </section>
  </>;
}
