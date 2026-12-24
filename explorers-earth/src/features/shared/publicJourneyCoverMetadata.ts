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
  timeZone: string | null | undefined,
): string | undefined {
  if (!startDate) return undefined;
  return `${startDate} – ${endDate || startDate}${timeZone ? ` · ${timeZone}` : ""}`;
}
