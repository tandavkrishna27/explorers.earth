import { useId, useState } from 'react';
import type { GrowthCapture as Capture, GrowthSeriesReport, ReportFilter } from '../../../../tunes/shared/admin/metrics';
import { Select } from '../Common';
import { utc } from '../ui';
import { amount, rangeText } from './format';
import { GrowthActivationCard } from './GrowthActivation';
import { Pending } from './parts';
import { useReport } from './useReport';

const measures = { users: 'New users', accounts: 'New accounts' };
const groupNames = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
type Grain = keyof typeof groupNames;
type DayCounts = Record<Capture['coverage'], number>;
type ChartCapture = Capture & { days?: DayCounts };
type Point = { day: string; through?: string; boundary?: boolean; users: ChartCapture; accounts: ChartCapture };
const dayMs = 86_400_000;
const maxGrowthDays = 90;
const csvCoverage = ['complete', 'partial', 'missing', 'unavailable'] as const;
const csvHeader = [
  'grain', 'range_from_utc', 'range_through_utc', 'from_utc', 'through_utc', 'selected_dates_only',
  'new_users', 'users_coverage', ...csvCoverage.map(state => 'users_' + state + '_days'),
  'new_accounts', 'accounts_coverage', ...csvCoverage.map(state => 'accounts_' + state + '_days'),
];
const captureStatus = {
  complete: 'Unavailable',
  partial: 'Partial capture',
  unavailable: 'Unavailable',
  missing: 'No capture',
};

function plottedValue({ value, coverage }: Capture) {
  return (coverage === 'complete' || coverage === 'partial') &&
    value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function displayedCoverage(capture: Capture, value: number | null): Capture['coverage'] {
  if (capture.coverage === 'missing') return 'missing';
  if (capture.coverage === 'partial' && (value !== null || capture.value === null)) return 'partial';
  return value === null ? 'unavailable' : 'complete';
}

function dayKey(date: number) {
  return new Date(date).toISOString().slice(0, 10);
}

function dayValue(day: string) {
  const date = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(date) && dayKey(date) === day ? date : NaN;
}

function combineCaptures(captures: (Capture | undefined)[]): ChartCapture {
  const days: DayCounts = { complete: 0, partial: 0, missing: 0, unavailable: 0 };
  let total = 0;
  for (const capture of captures) {
    if (!capture || capture.coverage === 'missing') {
      days.missing++;
      continue;
    }
    const value = plottedValue(capture);
    if (value === null) {
      days.unavailable++;
      continue;
    }
    if (capture.coverage === 'complete') days.complete++;
    else days.partial++;
    total += value;
  }
  if (!(days.complete + days.partial) || !Number.isSafeInteger(total)) {
    return { value: null, coverage: days.missing === captures.length ? 'missing' : 'unavailable', capturedAt: null, days };
  }
  return { value: total, coverage: days.complete === captures.length ? 'complete' : 'partial', capturedAt: null, days };
}

function growthPoints({ from, toExclusive, rows }: GrowthSeriesReport, grain: Grain): Point[] {
  if (grain === 'day') return rows;
  const start = dayValue(from);
  const end = dayValue(toExclusive);
  const length = (end - start) / dayMs;
  if (!(length >= 1 && length <= maxGrowthDays)) return [];
  const byDay = new Map(rows.map(row => [row.day, row]));
  if (byDay.size !== rows.length) return [];

  const points: Point[] = [];
  for (let day = start; day < end;) {
    const utcStart = new Date(day);
    const weekday = (utcStart.getUTCDay() + 6) % 7;
    const startsPeriod = grain === 'week' ? weekday === 0 : utcStart.getUTCDate() === 1;
    const boundary = grain === 'week' ? day + (7 - weekday) * dayMs : utcStart.setUTCMonth(utcStart.getUTCMonth() + 1, 1);
    const next = Math.min(boundary, end);
    const selectedDays = [];
    for (let cursor = day; cursor < next; cursor += dayMs) selectedDays.push(byDay.get(dayKey(cursor)));
    points.push({
      day: dayKey(day), through: dayKey(next - dayMs), boundary: !startsPeriod || next < boundary,
      users: combineCaptures(selectedDays.map(row => row?.users)),
      accounts: combineCaptures(selectedDays.map(row => row?.accounts)),
    });
    day = next;
  }
  return points;
}

function dateLabel(point: Point) {
  if (!point.through) return point.day;
  return (point.day === point.through ? point.day : point.day + ' – ' + point.through) + ' UTC';
}

function captureCsv(capture: ChartCapture, grain: Grain, length: number) {
  const value = plottedValue(capture);
  const coverage = displayedCoverage(capture, value);
  const counts = csvCoverage.map(state => grain === 'day' ? Number(state === coverage) : capture.days?.[state] ?? -1);
  if (counts.some(count => !Number.isSafeInteger(count) || count < 0 || count > length) ||
      counts.reduce((total, count) => total + count, 0) !== length) return undefined;
  return [value ?? '', coverage, ...counts];
}

function growthCsv({ from, toExclusive }: GrowthSeriesReport, grain: Grain, rows: Point[]) {
  const start = dayValue(from);
  const end = dayValue(toExclusive);
  const length = (end - start) / dayMs;
  if (!Object.keys(groupNames).includes(grain) || !rows.length || rows.length > maxGrowthDays ||
      !(length >= 1 && length <= maxGrowthDays)) return undefined;

  const through = dayKey(end - dayMs);
  const lines = [csvHeader.join(',')];
  let nextDay = start;
  for (const row of rows) {
    const last = row.through ?? row.day;
    const firstDay = dayValue(row.day);
    const lastDay = dayValue(last);
    if (!(firstDay >= nextDay && lastDay >= firstDay && lastDay < end)) return undefined;
    const days = (lastDay - firstDay) / dayMs + 1;
    const users = captureCsv(row.users, grain, days);
    const accounts = captureCsv(row.accounts, grain, days);
    if (!users || !accounts) return undefined;
    // All cells are fixed tokens, canonical ISO dates, or checked integers.
    lines.push([grain, from, through, row.day, last, row.boundary ? 'yes' : 'no', ...users, ...accounts].join(','));
    nextDay = lastDay + dayMs;
  }
  return { name: 'growth-' + grain + '-' + from + '-through-' + through + '.csv', text: lines.join('\r\n') + '\r\n' };
}

function saveGrowthCsv(csv: { name: string; text: string }) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv.text], { type: 'text/csv;charset=utf-8' }));
  try {
    link.href = url;
    link.download = csv.name;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function CaptureCell({ capture }: { capture: ChartCapture }) {
  const value = plottedValue(capture);
  const coverage = displayedCoverage(capture, value);
  const days = capture.days && Object.entries(capture.days).filter(([, count]) => count > 0)
    .map(([coverage, count]) => count + ' ' + coverage + (count === 1 ? ' day' : ' days')).join(' · ');
  return <td className="m-growth-capture">
    <strong>{value === null ? captureStatus[coverage] : amount(value)}</strong>
    {value !== null && coverage !== 'complete' && <small>{captureStatus[coverage]}</small>}
    {days && <small>{days}</small>}
    {capture.capturedAt && <small>Captured {utc(capture.capturedAt)}</small>}
  </td>;
}

function GrowthTrend({ report, grain, setGrain }: {
  report: GrowthSeriesReport; grain: Grain; setGrain: (grain: Grain) => void;
}) {
  const [measure, setMeasure] = useState<keyof typeof measures>('users');
  const [selected, select] = useState('');
  const [exportError, setExportError] = useState('');
  const rows = growthPoints(report, grain);
  const chosen = rows.find(row => row.day === selected) ?? rows[rows.length - 1];

  const max = Math.max(...rows.map(row => plottedValue(row[measure]) ?? 0), 1);
  const hasPartial = rows.some(row => row[measure].coverage === 'partial' && plottedValue(row[measure]) !== null);
  const pointLabel = (row: Point) => {
    const capture = row[measure];
    const value = plottedValue(capture);
    return dateLabel(row) + ' · ' + (value === null ? captureStatus[displayedCoverage(capture, value)]
      : amount(value) + ' ' + measures[measure].toLowerCase() + (capture.coverage === 'partial' ? ' · Partial capture' : '')) +
      (row.boundary ? ' · Selected dates only' : '');
  };

  function download() {
    const csv = growthCsv(report, grain, rows);
    if (!csv) {
      setExportError('Growth CSV is unavailable for this range.');
      return;
    }
    try {
      saveGrowthCsv(csv);
      setExportError('');
    } catch {
      setExportError('Growth CSV could not be downloaded.');
    }
  }

  return <>
    <div className="between">
      {chosen && <p aria-live="polite">{pointLabel(chosen)}</p>}
      <div className="row">
        <Select name="Growth grouping" choices={groupNames} value={grain} set={value => {
          setGrain(value as Grain);
          setExportError('');
        }}/>
        <Select name="Growth metric" choices={measures} value={measure} set={value => setMeasure(value as keyof typeof measures)}/>
        <button type="button" disabled={!rows.length} onClick={download}>Download growth CSV</button>
      </div>
    </div>
    {exportError && <p role="status">{exportError}</p>}
    {!chosen ? <p className="muted">{grain === 'day'
      ? 'No daily growth rows in this range.' : 'No growth rows are available for this grouping.'}</p> : <>
      <div className="m-chart m-growth-chart" role="group" aria-label={measures[measure] + ' by UTC ' + grain}>
        {rows.map(row => {
          const capture = row[measure];
          const value = plottedValue(capture);
          return <button key={row.day} aria-label={pointLabel(row)} aria-pressed={row === chosen}
            onClick={() => select(row.day)} onFocus={() => select(row.day)} onPointerEnter={() => select(row.day)}>
            {value !== null && <span className={capture.coverage === 'partial' ? 'm-growth-partial' : undefined}
              data-zero={value === 0 || undefined} style={{height: (100 * value / max) + '%'}}/>}
            <small>{grain === 'month' ? row.day.slice(0, 7) : row.day.slice(5)}</small>
          </button>;
        })}
      </div>
      {hasPartial && <small>Striped bars and dashed zero markers indicate partial captures.</small>}
      {grain !== 'day' && <small>Grouped counts sum the reported days within the selected dates.</small>}
      <details><summary>{groupNames[grain]} counts</summary>
        <div className="m-table" tabIndex={0} role="region" aria-label={groupNames[grain] + ' growth table'}>
          <table aria-label={groupNames[grain] + ' growth by UTC ' + grain}>
            <thead><tr><th scope="col">{grain === 'day' ? 'Day (UTC)' : 'Selected dates (UTC)'}</th>
              <th scope="col">New users</th><th scope="col">New accounts</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.day}>
              <th scope="row">{dateLabel(row)}{row.boundary && <small className="stack tight">Selected dates only</small>}</th>
              <CaptureCell capture={row.users}/><CaptureCell capture={row.accounts}/>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </>}
  </>;
}

export function DailyGrowth({ filter: { range, from, through } }: { filter: ReportFilter }) {
  const heading = useId();
  const [grain, setGrain] = useState<Grain>('day');
  const today = range === 'today';
  const headingText = (today ? groupNames.day : groupNames[grain]) + ' growth';
  const resource = useReport<GrowthSeriesReport>(today ? null : '/analytics/growth-series', { range, from, through });
  const report = resource.data;
  return <>
    <GrowthActivationCard data={report?.activation} today={today} loading={!today && !report && !resource.failed}/>
    <section className="panel stack" aria-labelledby={heading}>
      <h2 id={heading}>{headingText}</h2>
      {today ? <p>Daily growth uses complete UTC days.</p> : !report ? <Pending source={headingText} resource={resource}/> : <>
        <small>{rangeText(report.from, report.toExclusive)} · Reported {utc(report.asOf)}</small>
        <GrowthTrend report={report} grain={grain} setGrain={setGrain}/>
      </>}
    </section>
  </>;
}
