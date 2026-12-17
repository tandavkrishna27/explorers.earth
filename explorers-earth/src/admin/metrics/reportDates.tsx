import { useState } from 'react';
import { ranges, type ReportFilter } from '../../../../tunes/shared/admin/metrics';

export const rangeNames = { '7': 'Last 7 complete days', today: 'Today so far', '30': 'Last 30 complete days',
  '90': 'Last 90 complete days', custom: 'Custom dates' };
function dayAgo(n: number) { return new Date(Date.now() - n*86_400_000).toISOString().slice(0,10); }

export function CustomDates({ params, apply }: {params: URLSearchParams; apply: (input: Record<string,string>) => void}) {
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


export function reportDates(params:URLSearchParams): Pick<ReportFilter,'range'|'from'|'through'> {
  const range = ranges.find(value => value === params.get('range')) ?? '7';
  return {range,...(range === 'custom' ? {from:params.get('from') ?? dayAgo(7),through:params.get('through') ?? dayAgo(1)} : {})};
}

export function updateReportParams(params:URLSearchParams, values:Record<string,string>) {
  const next = new URLSearchParams(params);
  for (const [key,value] of Object.entries(values)) {
    if (value) next.set(key,value); else next.delete(key);
  }
  if (values.layer === 'qr' || values.mode === 'qr' || values.mode === 'geo_qr') next.delete('source');
  if (values.range && values.range !== 'custom') { next.delete('from'); next.delete('through'); }
  return next;
}
