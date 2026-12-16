import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { endDate, HostDates, viewerTime } from "../HostDates";

afterEach(() => vi.unstubAllGlobals());

it("counts calendar days inclusively across month, leap and daylight changes", () => {
  expect(endDate("2027-06-29", 5)).toBe("2027-07-03");
  expect(endDate("2028-02-28", 2)).toBe("2028-02-29");
  expect(endDate("2028-02-30", 1)).toBe("");
  expect(endDate("2027-03-13", 3)).toBe("2027-03-15");
  expect(endDate("2027-11-07", 0)).toBe("");
});

const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

it("requires explicit time, rejects gaps and previews a selected overlap before submission", async () => {
  const save = vi.fn();
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    if (url.includes("offsets")) {
      const {points}=JSON.parse(String(opts.body));
      return Response.json({offsets:points.map(({time}:{time:string})=>time==="02:30"?[]:time==="01:30"?["-04:00","-05:00"]:["-05:00"])});
    }
    if (opts.body) {
      save(JSON.parse(String(opts.body)));
      return Response.json({ runId: crypto.randomUUID(), revision: 1 });
    }
    return Response.json({items:[]});
  });
  render(<HostDates offeringId="item" locations={[]} onDirty={vi.fn()} onBusy={vi.fn()} />);
  await click("Single day");
  change("Start date", "2027-03-14");
  change("Time zone", "America/New_York");
  change("End time", "05:00");
  expect(screen.getByRole("button", { name: "Review dates" })).toBeDisabled();
  change("Start time", "02:30");
  await click("Review dates");
  await screen.findByText(/doesn’t exist/);
  change("Start date", "2027-11-07");
  change("Start time", "01:30");
  await click("Review dates");
  await screen.findByLabelText("Start offset");
  expect(save).not.toHaveBeenCalled();
  change("Start offset", "-05:00");
  await click("Review dates");
  await screen.findByText(/2027-11-07 01:30 America\/New_York UTC-05:00/);
  await click("Save dates");
  await screen.findByText("Dates saved");
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    start: { date: "2027-11-07", time: "01:30", zone: "America/New_York", offset: "-05:00" },
  }));
});

it("keeps private notes out of review and retries the same drop-in edit after a lost response", async () => {
  const start = { date: "2030-01-10", time: "06:00", zone: "UTC", offset: "+00:00", instant: "2030-01-10T06:00:00.000Z" };
  const end = { ...start, time: "09:00", instant: "2030-01-10T09:00:00.000Z" };
  const row = { id: crypto.randomUUID(), title: "Yoga", start, end, revision: 5, logistics: { meeting: "Gate 9" } };
  const run = { runId: crypto.randomUUID(), revision: 7, start, end, mode: "drop_in", sessions: [row] };
  const attempts: RequestInit[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url.includes("offsets")) return Response.json({offsets:[["+00:00"],["+00:00"]]});
    if (!options.body) return Response.json({ items: [run] });
    attempts.push(options);
    if (attempts.length === 1) throw new TypeError("timeout");
    return Response.json({ runId: run.runId, revision: 8 });
  });
  render(<HostDates offeringId="item" locations={[]} onDirty={vi.fn()} onBusy={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /2030-01-10/ }));
  expect(screen.getByLabelText("Attendance")).toHaveValue("drop_in");
  change("Session title", "Sunrise yoga");
  await click("Review dates");
  await screen.findByText("Sunrise yoga");
  expect(screen.queryByDisplayValue("Gate 9")).toBeNull();
  expect(document.body).not.toHaveTextContent("Gate 9");
  await click("Save dates");
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Change dates" })).toBeDisabled();
  await click("Save dates");
  await screen.findByText("Dates saved");
  expect(attempts[0].method).toBe("PATCH");
  expect(attempts[1].headers).toEqual(attempts[0].headers);
  expect(attempts[1].body).toBe(attempts[0].body);
  const body = JSON.parse(String(attempts[0].body));
  expect(body).toMatchObject({ expectedRevision: 7, mode: "drop_in",
    sessions: [{ id: row.id, title: "Sunrise yoga", logistics: { meeting: "Gate 9" } }] });
  expect(body.sessions[0]).not.toHaveProperty("revision");
  expect(body.sessions[0].start).not.toHaveProperty("instant");
});

it("previews a long course with a single offset request and no logistics in the payload",async()=>{
  const point=(day:number,time:string)=>({date:new Date(Date.UTC(2030,0,day)).toISOString().slice(0,10),time,zone:"UTC",offset:"+00:00"});
  const run={runId:crypto.randomUUID(),revision:1,start:point(1,"06:00"),end:point(31,"18:00"),mode:"cohort",
    logistics:{meeting:"private"},sessions:Array.from({length:31},(_,i)=>({id:crypto.randomUUID(),title:"Day "+(i+1),start:point(i+1,"07:00"),end:point(i+1,"10:00")}))};
  const calls:string[]=[];
  vi.stubGlobal("fetch",async(url:string,opts:RequestInit)=>{
    if(!url.includes("offsets"))return Response.json({items:[run]});
    calls.push(String(opts.body));
    return Response.json({offsets:Array.from({length:64},()=>["+00:00"])});
  });
  render(<HostDates offeringId="item" locations={[]} onDirty={vi.fn()} onBusy={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button",{name:/2030-01-01/}));
  await click("Review dates");
  await screen.findByText("Day 31");
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0]).points).toHaveLength(64);
  expect(calls[0]).not.toContain("private");
});

it("renders the same Bali instant in India and on the previous day in Los Angeles",()=>{
  const start={date:"2030-01-10",time:"06:00",zone:"Asia/Makassar",offset:"+08:00"};
  expect(viewerTime(start,"Asia/Kolkata")).toBe("2030-01-10 03:30");
  expect(viewerTime(start,"America/Los_Angeles")).toBe("2030-01-09 14:00");
  expect(viewerTime(start,"Asia/Makassar")).toBeUndefined();
  expect(viewerTime(start,"Unknown")).toBeUndefined();
});
