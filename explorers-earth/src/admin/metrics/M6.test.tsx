import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { session } from '../__tests__/records';
import { SessionContext } from '../session';
import { MemoryRouter } from "react-router-dom";
import { TodayPage, AnalyticsPage } from "./index";
import { changeLabel } from "./format";
import { adminFetch } from "../api";

vi.mock("../api", () => ({ adminFetch: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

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
