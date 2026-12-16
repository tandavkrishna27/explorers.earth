import { expect, it } from "vitest";
import { CommandError } from "../../application/phase1/command";
import { endDate, possibleOffsets, resolveSchedule } from "../../application/phase1/schedule";

const ny = "America/New_York";
const overlap = { date: "2027-11-07", time: "01:30", zone: ny };

function invalid(action: () => unknown) {
  expect(action).toThrowError(expect.objectContaining({ code: "INVALID_INPUT", constructor: CommandError }));
}

it("inclusive_days_use_local_calendar", () => {
  expect(endDate("2027-06-29", 5)).toBe("2027-07-03");
  expect(endDate("2028-02-28", 2)).toBe("2028-02-29");
  expect(endDate("2028-02-29", 1)).toBe("2028-02-29");
  expect(endDate("2027-11-05", 7)).toBe("2027-11-11");
  for (const days of [0, -1, 1.5, Infinity]) invalid(() => endDate("2027-01-01", days));
  invalid(() => endDate("9999-12-31", 2));
  invalid(() => endDate("2028-02-30", 1));
});

it("overlap_needs_offset", () => {
  expect(possibleOffsets(overlap)).toEqual(["-04:00", "-05:00"]);
  invalid(() => resolveSchedule(overlap));
  invalid(() => resolveSchedule({ ...overlap, offset: "-06:00" }));
  expect(resolveSchedule({ ...overlap, offset: "-04:00" }).instant).toBe("2027-11-07T05:30:00.000Z");
  expect(resolveSchedule({ ...overlap, offset: "-05:00" }).instant).toBe("2027-11-07T06:30:00.000Z");
});

it("gap_has_no_instant", () => {
  const gap = { date: "2027-03-14", time: "02:30", zone: ny };
  expect(possibleOffsets(gap)).toEqual([]);
  invalid(() => resolveSchedule(gap));
  invalid(() => resolveSchedule({ ...gap, offset: "-05:00" }));
});

it.each([["2027-03-14", 23], ["2027-11-07", 25]] as const)("overnight from %s lasts %i hours", (date, hours) => {
  const midnight = (day: string) => Date.parse(resolveSchedule({ date: day, time: "00:00", zone: ny }).instant);
  expect(midnight(endDate(date, 2)) - midnight(date)).toBe(hours * 3600000);
});

it.each([
  ["Asia/Makassar", "+08:00", "2030-01-09T22:00:00.000Z"],
  ["Asia/Kolkata", "+05:30", "2030-01-10T00:30:00.000Z"],
  ["Asia/Kathmandu", "+05:45", "2030-01-10T00:15:00.000Z"],
  ["UTC", "+00:00", "2030-01-10T06:00:00.000Z"],
])("preserves local inputs in %s", (zone, offset, instant) => {
  const input = { date: "2030-01-10", time: "06:00", zone };
  expect(possibleOffsets(input)).toEqual([offset]);
  expect(resolveSchedule(input)).toEqual({ ...input, offset, instant });
  invalid(() => resolveSchedule({ ...input, offset: "-01:00" }));
});

it.each([
  { date: "2027-02-29" }, { date: "2028-02-30" }, { date: "0000-01-01" }, { date: "20270101" },
  { time: "" }, { time: "6:00" }, { time: "24:00" }, { time: "12:60" }, { time: "12:00:00" },
  { zone: "Asia/Unknown" }, { zone: "+08:00" }, { zone: "EST" }, { zone: "UTC", offset: "+0000" },
])("rejects invalid schedule %j", (fields) => {
  invalid(() => resolveSchedule({ ...overlap, ...fields }));
});
