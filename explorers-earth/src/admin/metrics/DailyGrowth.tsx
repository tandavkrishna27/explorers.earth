import { useId, useState } from 'react';
import { growthBreakdownKeys, type GrowthBreakdownKey, type GrowthCapture as Capture,
  type GrowthSeriesReport } from '../../../../tunes/shared/admin/metrics';
import { Select } from '../Common';
import { utc } from '../ui';
import { amount, rangeText } from './format';
import { GrowthActivationCard } from './GrowthActivation';
import { Pending } from './parts';
import type { useReport } from './useReport';

const baseKeys = ['users', 'accounts'] as const;
const seedingKeys = ['seededCreated', 'handovers'] as const;
type Metric = typeof baseKeys[number] | GrowthBreakdownKey;
const measures: Record<Metric, { label: string; valueColumn: string; coveragePrefix: string }> = {
  users: { label: 'New users', valueColumn: 'new_users', coveragePrefix: 'users' },
  accounts: { label: 'New accounts', valueColumn: 'new_accounts', coveragePrefix: 'accounts' },
  organicCreated: { label: 'Organic accounts', valueColumn: 'organic_accounts', coveragePrefix: 'organic_accounts' },
  seededCreated: { label: 'Founder-seeded accounts', valueColumn: 'founder_seeded_accounts', coveragePrefix: 'founder_seeded_accounts' },
  unknownOrigin: { label: 'Accounts of unknown origin', valueColumn: 'unknown_origin_accounts', coveragePrefix: 'unknown_origin_accounts' },
  handovers: { label: 'Handovers', valueColumn: 'handovers', coveragePrefix: 'handovers' },
};
const groupNames = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
type Grain = keyof typeof groupNames;
type DayCounts = Record<Capture['coverage'], number>;
type ChartCapture = Capture & { days?: DayCounts };
type Point = { day: string; through?: string; boundary?: boolean; captures: Partial<Record<Metric, ChartCapture>> };
const missingCapture: Capture = { value: null, coverage: 'missing', capturedAt: null };
const dayMs = 86_400_000;
const maxGrowthDays = 90;
const csvCoverage = ['complete', 'partial', 'missing', 'unavailable'] as const;
function csvHeader(metrics: readonly Metric[]) {
  return [
    'grain', 'range_from_utc', 'range_through_utc', 'from_utc', 'through_utc', 'selected_dates_only',
    ...metrics.flatMap(metric => {
      const { valueColumn, coveragePrefix } = measures[metric];
      return [valueColumn, coveragePrefix + '_coverage', ...csvCoverage.map(state => coveragePrefix + '_' + state + '_days')];
    }),
  ];
}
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

function growthPoints({ from, toExclusive, rows }: GrowthSeriesReport, grain: Grain, metrics: readonly Metric[]): Point[] {
  if (grain === 'day') return rows.map(({ day, users, accounts, breakdowns }) => ({
    day, captures: { users, accounts, ...breakdowns },
  }));
  const start = dayValue(from);
  const end = dayValue(toExclusive);
  const length = (end - start) / dayMs;
  if (!(length >= 1 && length <= maxGrowthDays)) return [];
  const byDay = new Map(rows.map(({day, users, accounts, breakdowns}) => [day, {users, accounts, ...breakdowns}]));
  if (byDay.size !== rows.length) return [];

  const points: Point[] = [];
  for (let day = start; day < end;) {
    const utcStart = new Date(day);
    const weekday = (utcStart.getUTCDay() + 6) % 7;
    const startsPeriod = grain === 'week' ? weekday === 0 : utcStart.getUTCDate() === 1;
    const boundary = grain === 'week' ? day + (7 - weekday) * dayMs : utcStart.setUTCMonth(utcStart.getUTCMonth() + 1, 1);
    const next = Math.min(boundary, end);
    const selectedDays: (Partial<Record<Metric, Capture>> | undefined)[] = [];
    for (let cursor = day; cursor < next; cursor += dayMs) selectedDays.push(byDay.get(dayKey(cursor)));
    points.push({
      day: dayKey(day), through: dayKey(next - dayMs), boundary: !startsPeriod || next < boundary,
      captures: Object.fromEntries(metrics.map(metric => [metric, combineCaptures(selectedDays.map(row => row?.[metric]))])),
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

function growthCsv({ from, toExclusive }: GrowthSeriesReport, grain: Grain, rows: Point[], metrics: readonly Metric[], name: string) {
  const start = dayValue(from);
  const end = dayValue(toExclusive);
  const length = (end - start) / dayMs;
  if (!Object.keys(groupNames).includes(grain) || !rows.length || rows.length > maxGrowthDays ||
      !(length >= 1 && length <= maxGrowthDays)) return undefined;

  const through = dayKey(end - dayMs);
  const lines = [csvHeader(metrics).join(',')];
  let nextDay = start;
  for (const row of rows) {
    const last = row.through ?? row.day;
    const firstDay = dayValue(row.day);
    const lastDay = dayValue(last);
    if (!(firstDay >= nextDay && lastDay >= firstDay && lastDay < end)) return undefined;
    const days = (lastDay - firstDay) / dayMs + 1;
    const captures = metrics.map(metric => captureCsv(row.captures[metric] ?? missingCapture, grain, days));
    if (captures.some(capture => !capture)) return undefined;
    // All cells are fixed tokens, canonical ISO dates, or checked integers.
    lines.push([grain, from, through, row.day, last, row.boundary ? 'yes' : 'no', ...captures.flat()].join(','));
    nextDay = lastDay + dayMs;
  }
  return { name: name + '-' + grain + '-' + from + '-through-' + through + '.csv', text: lines.join('\r\n') + '\r\n' };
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

function GrowthTrend({ report, grain, setGrain, seeding }: {
  report: GrowthSeriesReport; grain: Grain; setGrain: (grain: Grain) => void; seeding: boolean;
}) {
  const [selectedMeasure, setMeasure] = useState<Metric>(seeding ? 'seededCreated' : 'users');
  const [selected, select] = useState('');
  const [exportError, setExportError] = useState('');
  const hasBreakdowns = report.rows.some(row => row.breakdowns);
  const metrics: readonly Metric[] = seeding ? seedingKeys : hasBreakdowns ? [...baseKeys, ...growthBreakdownKeys] : baseKeys;
  const measure = metrics.includes(selectedMeasure) ? selectedMeasure : metrics[0];
  const reportName = seeding ? 'seeding and claims' : 'growth';
  const choices = Object.fromEntries(metrics.map(metric => [metric, measures[metric].label]));
  const rows = growthPoints(report, grain, metrics);
  const chosen = rows.find(row => row.day === selected) ?? rows[rows.length - 1];

  const measureCapture = (row: Point) => row.captures[measure] ?? missingCapture;
  const max = Math.max(...rows.map(row => plottedValue(measureCapture(row)) ?? 0), 1);
  const hasPartial = rows.map(measureCapture).some(capture => capture.coverage === 'partial' && plottedValue(capture) !== null);
  const pointLabel = (row: Point) => {
    const capture = measureCapture(row);
    const value = plottedValue(capture);
    return dateLabel(row) + ' · ' + (value === null ? captureStatus[displayedCoverage(capture, value)]
      : amount(value) + ' ' + measures[measure].label.toLowerCase() + (capture.coverage === 'partial' ? ' · Partial capture' : '')) +
      (row.boundary ? ' · Selected dates only' : '');
  };

  function download() {
    const csv = growthCsv(report, grain, rows, metrics, seeding ? 'seeding-claims' : 'growth');
    if (!csv) {
      setExportError(seeding ? 'Seeding and claims CSV is unavailable for this range.' : 'Growth CSV is unavailable for this range.');
      return;
    }
    try {
      saveGrowthCsv(csv);
      setExportError('');
    } catch {
      setExportError(seeding ? 'Seeding and claims CSV could not be downloaded.' : 'Growth CSV could not be downloaded.');
    }
  }

  return <>
    <div className="between">
      {chosen && <p aria-live="polite">{pointLabel(chosen)}</p>}
      <div className="row">
        <Select name={seeding ? 'Seeding and claims grouping' : 'Growth grouping'} choices={groupNames} value={grain} set={value => {
          setGrain(value as Grain);
          setExportError('');
        }}/>
        <Select name={seeding ? 'Seeding and claims metric' : 'Growth metric'} choices={choices} value={measure} set={value => setMeasure(value as Metric)}/>
        <button type="button" disabled={!rows.length} onClick={download}>Download {reportName} CSV</button>
      </div>
    </div>
    {exportError && <p role="status">{exportError}</p>}
    {!chosen ? <p className="muted">{grain === 'day'
      ? 'No daily ' + reportName + ' rows in this range.' : 'No ' + reportName + ' rows are available for this grouping.'}</p> : <>
      <div className="m-chart m-growth-chart" role="group" aria-label={measures[measure].label + ' by UTC ' + grain}>
        {rows.map(row => {
          const capture = measureCapture(row);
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
      {!seeding && hasBreakdowns && <small>Organic counts use initial signup bindings. Founder-seeded counts use draft creation receipts.
        Unknown origin means there is no proven origin on a covered date. Handovers count verified first claims on their claim date.</small>}
      <details><summary>{groupNames[grain]} counts</summary>
        <div className="m-table" tabIndex={0} role="region" aria-label={groupNames[grain] + ' ' + reportName + ' table'}>
          <table aria-label={groupNames[grain] + ' ' + reportName + ' by UTC ' + grain}>
            <thead><tr><th scope="col">{grain === 'day' ? 'Day (UTC)' : 'Selected dates (UTC)'}</th>
              {metrics.map(metric => <th key={metric} scope="col">{measures[metric].label}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.day}>
              <th scope="row">{dateLabel(row)}{row.boundary && <small className="stack tight">Selected dates only</small>}</th>
              {metrics.map(metric => <CaptureCell key={metric} capture={row.captures[metric] ?? missingCapture}/>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </>}
  </>;
}

export function DailyGrowth({ today, resource, seeding = false }: {
  today: boolean; resource: ReturnType<typeof useReport<GrowthSeriesReport>>; seeding?: boolean;
}) {
  const heading = useId();
  const [grain, setGrain] = useState<Grain>('day');
  const headingText = seeding ? 'Seeding & Claims' : (today ? groupNames.day : groupNames[grain]) + ' growth';
  const report = resource.data;
  return <>
    {!seeding && <GrowthActivationCard data={report?.activation} today={today} loading={!today && !report && !resource.failed}/>}
    <section className="panel stack" aria-labelledby={heading}>
      <h2 id={heading}>{headingText}</h2>
      {seeding && <p>Founder-seeded accounts count draft creation receipts. Handovers count verified first claims on their claim date. Seed runs and published edition counts are unavailable in this series.</p>}
      {today ? <p>{seeding ? 'Seeding and claims use complete UTC days.' : 'Daily growth uses complete UTC days.'}</p> : !report ? <Pending source={headingText} resource={resource}/> : <>
        <small>{rangeText(report.from, report.toExclusive)} · Reported {utc(report.asOf)}</small>
        <GrowthTrend report={report} grain={grain} setGrain={setGrain} seeding={seeding}/>
      </>}
    </section>
  </>;
}
