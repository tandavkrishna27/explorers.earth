import { describe, expect, it } from "vitest";
import { periodFor, reportFilter } from "../../admin/metrics/period";
import { jobState, readProbe } from "../../admin/metrics/operations";
import type { JobRun } from "../../../shared/admin/metrics";

const now = new Date("2026-12-14T09:31:01.001Z");
describe("M1 UTC intervals and M2 effective filters", () => {
  it("compares complete days without including the open UTC day", () => {
    expect(periodFor({}, now)).toEqual({
      start: "2026-12-07T00:00:00.000Z", end: "2026-12-14T00:00:00.000Z",
      priorStart: "2026-11-30T00:00:00.000Z", priorEnd: "2026-12-07T00:00:00.000Z",
    });
    expect(periodFor({ range: "today" }, now).priorEnd).toBe("2026-12-13T09:31:01.001Z");
    const midnight = periodFor({ range: "today" }, new Date("2026-12-14"));
    expect(midnight.start).toBe(midnight.end);
    expect(midnight.priorStart).toBe(midnight.priorEnd);
  });
  it("validates real UTC calendar days, inclusive custom end and bounds", () => {
    expect(periodFor({range:"custom", from:"2026-02-01", through:"2026-05-01"}, now).end).toBe("2026-05-02T00:00:00.000Z");
    for (const [from,through] of [
      ["2026-02-29","2026-03-01"], ["2026-12-14","2026-12-14"],
      ["2026-01-01","2026-04-01"], ["2026-02-01","2026-01-01"],
    ]) expect(() => periodFor({ range:"custom", from, through }, now)).toThrow();
  });
  it("clears QR source, ignores inventory dates, denies arbitrary dimensions", () => {
    expect(reportFilter({layer:"qr", source:"direct"}, true).source).toBeUndefined();
    expect(reportFilter({layer:"profiles", range:"today", accountType:"Creator"}, true)).toEqual({layer:"profiles", accountType:"Creator"});
    for (const input of [{country:"GB"}, {source:"name@example.com"}, {range:["7","90"]}, {limit:10}, {category:"all;"}]) {
      expect(() => reportFilter(input, false)).toThrow();
    }
  });
});
describe("M3 worker and external observations", () => {
  const job: JobRun = {key:"lifecycle", state:"succeeded", startedAt:"2026-12-14T09:30:00Z",
    finishedAt:"2026-12-14T09:30:01Z", successAt:"2026-12-14T09:30:01Z",
    processed:25, failed:0, skipped:0, reference:"abc", code:null};
  it("separates delay, intentional pause, failure and a missed observation", () => {
    expect(jobState(undefined,now)).toBe("Unknown");
    expect(jobState(job,now)).toBe("Healthy");
    expect(jobState({...job,failed:1},now)).toBe("Warning");
    expect(jobState({...job,state:"paused"},now)).toBe("Paused");
    expect(jobState({...job,state:"failed"},now)).toBe("Critical");
    expect(jobState(job,new Date("2026-12-14T09:36:00Z"))).toBe("Warning");
    expect(jobState(job,new Date("2026-12-14T09:29:00Z"))).toBe("Unknown");
  });
  it("accepts only allowlisted, recent probes without copying payloads", () => {
    const probe = {version:1, name:"dns", at:now.toISOString(), ok:true, durationMs:4, description:"private"};
    expect(readProbe(probe,now)).toEqual({name:"dns", at:probe.at, state:"Healthy", durationMs:4});
    const expired = new Date(now.valueOf() + 300001);
    expect(readProbe(probe,expired)).toBeNull();
    expect(readProbe(probe,expired,true)).toEqual({name:"dns", at:probe.at, state:"Unknown", durationMs:4});
    for (const bad of [{name:"https://private"}, {version:2}, {at:"2037-01-01"}, {at:"2000-01-01"}, {durationMs:-1}, {ok:"yes"}]) {
      expect(readProbe({...probe,...bad},now)).toBeNull();
    }
  });
});
