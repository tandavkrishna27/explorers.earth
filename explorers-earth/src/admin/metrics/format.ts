import type { Period } from '../../../../tunes/shared/admin/metrics';

const number = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, style: 'percent' });

export function amount(value?: number | null) {
  return value == null ? 'Unavailable' : number.format(value);
}

export function share(n: number | null, d: number | null) {
  return n == null || d == null ? 'Unavailable' : d === 0 ? 'No cohort' : percent.format(n / d);
}

export function qrViewShare(tagged: number | null | undefined, comparable: number | null | undefined) {
  if (tagged == null || comparable == null) return {value:'Withheld'};
  if (comparable === 0) return {value:'No views'};
  return {
    value:share(tagged,comparable),
    note:amount(tagged) + ' of ' + amount(comparable) + ' accepted views with these filters',
  };
}

export function changeLabel(current: number | null, previous: number | null) {
  if (current == null || previous == null) return 'No comparison';
  const diff = current - previous;
  const absolute = (diff > 0 ? '+' : '') + amount(diff);
  return previous ? absolute + ' (' + percent.format(diff / previous) + ')' : absolute;
}

export function age(start: string, asOf: string) {
  const minutes = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(start)) / 60_000));
  if (!Number.isFinite(minutes)) return 'Unknown';
  return minutes < 60 ? minutes + ' min' : minutes < 1440 ? Math.floor(minutes / 60) + ' h' : Math.floor(minutes / 1440) + ' d';
}

export function rangeText(start: string, end: string) {
  if (start.slice(0,10) === end.slice(0,10)) return start.slice(0,10) + ' to ' + end.slice(11,16) + ' UTC';
  const through = new Date(Date.parse(end) - 1).toISOString().slice(0,10);
  return (start.slice(0,10) === through ? through : start.slice(0,10) + ' – ' + through) + ' UTC';
}

export function cohortLink(destination: string, period: Period) {
  return destination + '?from=' + period.start.slice(0,10) + '&to='
    + new Date(Math.max(Date.parse(period.start), Date.parse(period.end) - 1) + 86_400_000).toISOString().slice(0,10);
}
