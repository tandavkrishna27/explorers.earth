import { useState } from 'react';
import type { TrafficCounts } from '../../../../tunes/shared/admin/metrics';
import { Select } from '../Common';
import { amount } from './format';

const measures = {views:'Views',qr:'QR views',clicks:'Clicks',interactions:'Interactions'};
export function TrafficTrend({ rows, onlyQr = false }: { rows:(TrafficCounts & {day:string})[]; onlyQr?:boolean }) {
  const [measure,set] = useState<keyof typeof measures>(onlyQr ? 'qr' : 'views');
  const [selected,select] = useState('');
  const max = Math.max(...rows.map(row => row[measure] ?? 0),1);
  const chosen = rows.find(row => row.day === selected) ?? rows[rows.length-1];
  if (!chosen) return <p className="muted">Daily series unavailable.</p>;
  const measuresShown = onlyQr ? (["qr"] as const) : (["views","qr","clicks","interactions"] as const);
  return <div className="stack tight">
    <div className="between">
      <div><h3>{measures[measure]} by UTC day</h3>
        <span aria-live="polite">{chosen.day} · <b>{chosen[measure] ?? 'Withheld'}</b></span>
      </div>
      {!onlyQr && <Select name="Chart metric" choices={measures} value={measure} set={value => set(value as keyof typeof measures)}/>}
    </div>
    <div className="m-chart" aria-label="Daily activity">
      {rows.map(row => <button key={row.day} aria-label={row.day + ' · ' + (row[measure] ?? 'withheld') + ' ' + measures[measure]}
        aria-pressed={chosen === row} onClick={() => select(row.day)} onFocus={() => select(row.day)} onPointerEnter={() => select(row.day)}>
        <span style={{height: (100 * (row[measure] ?? 0)/max)+'%'}}/>
        <small>{row.day.slice(5)}</small>
      </button>)}
    </div>
    <details><summary>Daily counts</summary>
      <div className="m-table"><table><thead><tr><th>Day</th>{measuresShown.map(key => <th key={key}>{measures[key]}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.day}><th scope="row">{row.day}</th>
          {measuresShown.map(key => <td key={key}>{row[key] === null ? 'Withheld' : amount(row[key])}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>
  </div>;
}
