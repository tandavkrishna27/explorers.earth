import { OperationsPage } from './Operations';
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { GeoReport } from "../../../../tunes/shared/admin/metrics";
import GeographyReport from "./Geography";
import { session } from '../__tests__/records';
import { SessionContext } from '../session';
import { MemoryRouter } from "react-router-dom";
import { TodayPage, AnalyticsPage } from "./index";
import { changeLabel } from "./format";
import { adminFetch } from "../api";

vi.mock("../api", () => ({ adminFetch: vi.fn() }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it("shows absolute change against zero and refuses a missing comparison", () => {
  expect(changeLabel(9,0)).toBe("+9");
  expect(changeLabel(2,4)).toContain("50%");
  expect(changeLabel(2,null)).toBe("No comparison");
});
it("keeps the review queue usable when analytics and health fail", async () => {
  vi.mocked(adminFetch).mockImplementation(async path => {
    if (path === "/today") return {asOf:"2026-12-14T12:00:00Z", support:null, conflicts:1,
      dueHolds:0, pendingActions:0, exceptions:0, decisions:[],
      issues:[{kind:"conflict", at:"2026-12-13T00:00:00Z", account:"example", due:null}]};
    throw new Error("Internal untrusted error");
  });
  render(<MemoryRouter>
    <SessionContext.Provider value={{session:{...session,environment:'test',capabilities:['analytics','operations','records','audit']},lock:vi.fn()}}>
      <TodayPage/>
    </SessionContext.Provider>
  </MemoryRouter>);
  expect(await screen.findByRole("link",{name:/Review account/i})).toHaveAttribute("href","/accounts/example");
  expect(screen.queryByRole("link",{name:/Access issues/i})).toBeNull();
  expect(screen.getByRole("link",{name:/Due restrictions/i})).toHaveAttribute("href","/content?reviews=due");
  expect(screen.getByText("Disconnected or conflicting manager access")).toBeVisible();
  expect(screen.getByText("Active holds past their review time")).toBeVisible();
  expect(screen.getByRole("link",{name:/Pending decisions/i})).toHaveAttribute("href","/audit?filter=pending");
  expect(screen.getAllByText(/Unavailable/i).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Internal untrusted error/)).toBeNull();
});
it.each(['content','inbox'])('links %s metrics only to matching record sets', async tab => {
  vi.mocked(adminFetch).mockResolvedValue({
    asOf:'2026-12-15T12:00:00Z',version:1,retention:'within',sessions:2,activeHolds:3,
    current:{sources:[],categories:[],publicProfiles:5,owned:2,unclaimed:1,lists:3,guides:1,recommendations:12},
    snapshots:[],
  });
  render(<MemoryRouter initialEntries={['/analytics/' + tab]}>
    <SessionContext.Provider value={{session:{...session,environment:'test',capabilities:['analytics','records','audit']},lock:vi.fn()}}>
      <AnalyticsPage/>
    </SessionContext.Provider>
  </MemoryRouter>);
  if (tab === 'content') {
    expect(await screen.findByText('Public profiles')).toBeVisible();
    expect(screen.getByText('Guest-visible now, including empty profiles')).toBeVisible();
    expect(screen.getByRole('link',{name:/Lists/})).toHaveAttribute('href','/content?guestVisible=true&type=list');
  } else {
    expect(await screen.findByText('Active restrictions')).toBeVisible();
    expect(screen.getByText('All unreleased visibility holds')).toBeVisible();
    expect(screen.getByRole('link',{name:/Active restrictions/})).toHaveAttribute('href','/content?reviews=active');
    expect(screen.getByRole('link',{name:/Valid admin sessions/})).toHaveAttribute('href','/settings/sessions');
  }
  expect(screen.queryByRole('link',{name:/Public profiles/})).toBeNull();
});

it("distinguishes a missing map from a zero denominator", async () => {
  vi.mocked(adminFetch).mockRejectedValue(new Error("timeout"));
  render(<MemoryRouter initialEntries={["/analytics/maps"]}><AnalyticsPage/></MemoryRouter>);
  expect(await screen.findByText(/Unavailable/i)).toBeVisible();
  expect(screen.queryByText("0%")).toBeNull();
});
it('keeps one linked investigation available independently of pulse and queue diagnostics', async () => {
  vi.mocked(adminFetch).mockImplementation(async path => {
    if (path === '/inbox') return {asOf:'2026-12-14T12:00:00Z',needsReviewCount:1,
      items:[{id:'abc',subject:'Check the book',priority:'urgent',type:'technical',threadCount:3,
        receivedAt:'2026-12-14T08:00:00Z',firstReviewDueAt:'2026-12-14T12:00:00Z'}]};
    throw new Error('timeout');
  });
  render(<MemoryRouter>
    <SessionContext.Provider value={{session:{...session,environment:'test',capabilities:['support']},lock:vi.fn()}}>
      <TodayPage/>
    </SessionContext.Provider>
  </MemoryRouter>);
  expect(await screen.findByRole('link',{name:/Review ticket/})).toHaveAttribute('href','/inbox/abc?status=needs_review');
  expect(screen.getByText(/3 threads/)).toBeVisible();
  expect(vi.mocked(adminFetch).mock.calls.map(([path]) => path)).toEqual(['/inbox']);
  expect(screen.getByText(/Operations unavailable/)).toBeVisible();
  expect(screen.getByText(/Product pulse unavailable/)).toBeVisible();
});

const countryReport: GeoReport = {
  asOf:'2026-12-15T12:00:00Z',version:1,retention:'within',coverage:'partial',
  period:null,filter:{layer:'profiles'},total:28,known:28,
  rows:[{name:'IN',count:18},{name:'CA',count:10}],
};

it('refreshes the selected country and drops details if the country is no longer reportable', async () => {
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('Atlas offline')));
  const {rerender} = render(<GeographyReport report={countryReport}/>);
  await screen.findByText(/Map unavailable/);
  const india = screen.getByRole('button',{name:'India'});
  fireEvent.click(india);
  expect(screen.getByRole('heading',{name:'India · 18 public profiles'})).toBeVisible();
  rerender(<GeographyReport report={{...countryReport,rows:[{name:'IN',count:16},{name:'CA',count:12}]}}/>);
  expect(screen.getByRole('heading',{name:'India · 16 public profiles'})).toBeVisible();
  expect(india).toHaveAttribute('aria-pressed','true');
  rerender(<GeographyReport report={{...countryReport,rows:[{name:'CA',count:21},{name:'Other',count:7}]}}/>);
  expect(screen.queryByText(/India/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Other'})).toBeNull();
});

it('shows the direction only on the sorted column and supports both country and count directions', async () => {
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('Atlas offline')));
  render(<GeographyReport report={countryReport}/>);
  await screen.findByText(/Map unavailable/);
  const country = screen.getByRole('button',{name:'Country'});
  const count = screen.getByRole('button',{name:/^Count( |$)/});
  function expectOrder(button: HTMLElement, direction: 'ascending'|'descending', first: string) {
    expect(button.closest('th')).toHaveAttribute('aria-sort',direction);
    expect(button).toHaveTextContent(direction === 'ascending' ? '↑' : '↓');
    expect(button === country ? count : country).not.toHaveTextContent(/[↑↓]/);
    expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent(first);
  }
  expectOrder(count,'descending','India');
  fireEvent.click(country);
  expectOrder(country,'ascending','Canada');
  fireEvent.click(country);
  expectOrder(country,'descending','India');
  fireEvent.click(count);
  expectOrder(count,'descending','India');
  fireEvent.click(count);
  expectOrder(count,'ascending','Canada');
});

it('No observation is unknown', async () => {
  vi.mocked(adminFetch).mockResolvedValue({
    asOf:'2026-12-15T12:00:00Z', pending:0, overdue:0, exceptions:0, lifecycle:[],
    probes:[{name:'tls', state:'Unknown', at:'2026-12-15T11:30:00Z', durationMs:1}, {name:'dns', state:'Critical', at:'2026-12-15T11:59:00Z', durationMs:5}],
    media:null, latestSnapshot:null, jobs:[{
      key:'analytics', health:'Warning', state:'succeeded', reference:'run-1',
      startedAt:'2026-12-15T11:50:00Z', finishedAt:'2026-12-15T11:51:00Z',
      processed:5, skipped:0, failed:0,
    }],
  });
  render(<MemoryRouter><OperationsPage/></MemoryRouter>);
  await screen.findByText('Service checks');
  expect(screen.getByText(/Stale observation.*11:30/)).toBeVisible();
  expect(screen.getByText(/No recent report/)).toBeVisible();
  expect(screen.getByText(/Media counts unavailable/)).toBeVisible();
  expect(screen.getByText(/Stale report/)).toBeVisible();
  expect(screen.getByText(/Last observation.*11:51/)).toBeVisible();
  expect(screen.getByRole('button',{name:'Traffic retention · Warning'})).toBeVisible();
  expect(screen.getByRole('button',{name:'Media cleanup · Unknown'})).toBeVisible();
  expect(screen.getByText(/30-day grace period.*60 minutes.*25 pending/)).toBeVisible();
  const check = screen.getByRole('button',{name:'DNS · Critical'});
  fireEvent.focus(check);
  expect(screen.getByRole('tooltip')).toHaveTextContent(/domain.*failed/i);
  fireEvent.keyDown(check,{key:'Escape'});
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.mouseEnter(check);
  expect(screen.getByRole('tooltip')).toBeVisible();
  fireEvent.mouseLeave(check);
  fireEvent.click(check);
  expect(screen.getByRole('tooltip')).toBeVisible();
});
