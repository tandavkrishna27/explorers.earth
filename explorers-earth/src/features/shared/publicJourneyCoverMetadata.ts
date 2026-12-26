/** Normalize only metadata already authorized and projected for a public cover. */
export function publicJourneyDestinations(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const label = value?.trim();
    if (!label) continue;
    const key = label.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}

export function publicJourneyDuration(days: number | null | undefined): string | undefined {
  if (!Number.isInteger(days) || (days ?? 0) < 1) return undefined;
  return `${days} ${days === 1 ? "Day" : "Days"}`;
}

export function publicTripDepartureRange(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  locale?: string,
): string | undefined {
  if (!startDate) return undefined;
  const start = new Date(startDate + "T00:00:00Z");
  if (!Number.isFinite(start.getTime())) return undefined;
  const last = endDate ? new Date(endDate + "T00:00:00Z") : start;
  const full = new Intl.DateTimeFormat(locale,{year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
  if (!Number.isFinite(last.getTime()) || last <= start) return full.format(start);
  const first = last.getUTCFullYear() === start.getUTCFullYear()
    ? new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",timeZone:"UTC"}).format(start)
    : full.format(start);
  return `${first} – ${full.format(last)}`;
}
