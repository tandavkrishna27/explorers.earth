import { Temporal } from "@js-temporal/polyfill";
import { CommandError } from "./command";

type LocalStart = { date: string; time: string; zone: string };
export type ScheduleInput = LocalStart & { offset?: string };
export type ResolvedSchedule = LocalStart & { offset: string; instant: string };

function invalid(): never {
  throw new CommandError("INVALID_INPUT");
}

function checked<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof RangeError) invalid();
    throw error;
  }
}

function calendarDate(date: string) {
  if (typeof date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) invalid();
  return checked(() => Temporal.PlainDate.from(date));
}

export function endDate(startDate: string, inclusiveDays: number): string {
  if (!Number.isSafeInteger(inclusiveDays) || inclusiveDays < 1) invalid();
  const start = calendarDate(startDate);
  const end = checked(() => start.add({ days: inclusiveDays - 1 }));
  if (end.year > 9999) invalid();
  return end.toString();
}

function candidates({ date, time, zone }: LocalStart) {
  const day = calendarDate(date);
  if (typeof time !== "string" || !/^\d{2}:\d{2}$/.test(time)) invalid();
  if (typeof zone !== "string" || (zone !== "UTC" && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(zone))) invalid();

  return checked(() => {
    const local = day.toPlainDateTime(time);
    // A gap shifts both choices away from the requested wall time. An overlap
    // round-trips twice, while an ordinary minute yields the same instant twice.
    const choices = new Map<string, Temporal.Instant>();
    for (const disambiguation of ["earlier", "later"] as const) {
      const instant = local.toZonedDateTime(zone, { disambiguation }).toInstant();
      const roundTrip = instant.toZonedDateTimeISO(zone);
      if (!roundTrip.toPlainDateTime().equals(local)) continue;
      if (!/^[+-]\d{2}:\d{2}$/.test(roundTrip.offset)) invalid();
      choices.set(roundTrip.offset, instant);
    }
    return choices;
  });
}

export function possibleOffsets(input: LocalStart): string[] {
  return Array.from(candidates(input).keys());
}

export function resolveSchedule(input: ScheduleInput): ResolvedSchedule {
  const choices = candidates(input);
  const offset = input.offset === undefined && choices.size === 1 ? choices.keys().next().value : input.offset;
  if (offset === undefined) invalid();
  const instant = choices.get(offset);
  if (!instant) invalid();
  const { date, time, zone } = input;
  return { date, time, zone, offset, instant: instant.toString({ fractionalSecondDigits: 3 }) };
}
