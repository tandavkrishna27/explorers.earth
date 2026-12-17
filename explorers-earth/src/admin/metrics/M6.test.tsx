import { OperationsPage } from './Operations';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const growthCounts = {
  users:19, accounts:22, organicCreated:12, seededCreated:2, unknownOrigin:8, firstOwned:15, complete:11,
  handovers:2, organicOwned:11, organicComplete:10, mature:9, activated:0,
};
const liveGrowth = {
  asOf:'2026-12-15T12:00:00Z',version:1,retention:'within',
  period:{start:'2026-12-11T00:00:00Z',end:'2026-12-14T00:00:00Z',priorStart:'2026-12-08T00:00:00Z',priorEnd:'2026-12-11T00:00:00Z'},
  current:{...growthCounts,sources:[]},previous:growthCounts,
};
const capturedAt = '2026-12-14T01:00:00Z';
const dailyGrowth = {
  asOf:'2026-12-15T12:15:00Z',definitionVersion:2,from:'2026-12-11',toExclusive:'2026-12-15',
  rows:[
    {day:'2026-12-11',users:{value:2,coverage:'complete',capturedAt},accounts:{value:3,coverage:'complete',capturedAt}},
    {day:'2026-12-12',users:{value:0,coverage:'complete',capturedAt},accounts:{value:1,coverage:'complete',capturedAt}},
    {day:'2026-12-13',users:{value:null,coverage:'missing',capturedAt:null},accounts:{value:4,coverage:'partial',capturedAt}},
    {day:'2026-12-14',users:{value:0,coverage:'partial',capturedAt},accounts:{value:null,coverage:'unavailable',capturedAt:null}},
  ],
};

function openGrowth(search = '') {
  return render(<MemoryRouter initialEntries={['/analytics/growth' + search]}><AnalyticsPage/></MemoryRouter>);
}

it('reports separate daily user and account counts, a captured zero, and missing or partial coverage', async () => {
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series' ? dailyGrowth : liveGrowth);
  openGrowth('?range=custom&from=2026-12-11&through=2026-12-14');
  const growth = within(await screen.findByRole('region',{name:'Daily growth'}));
  expect(await growth.findByRole('button',{name:'2026-12-12 · 0 new users'})).toBeVisible();
  expect(growth.getByRole('button',{name:'2026-12-13 · No capture'}).querySelector('span')).toBeNull();
  const partialZero = growth.getByRole('button',{name:'2026-12-14 · 0 new users · Partial capture'});
  expect(partialZero.querySelector('span')).toHaveClass('m-growth-partial');
  expect(growth.getByRole('button',{name:'2026-12-12 · 0 new users'}).querySelector('span')).not.toHaveClass('m-growth-partial');
  expect(growth.getByText(/striped bars and dashed zero markers/i)).toBeVisible();
  fireEvent.change(growth.getByRole('combobox',{name:'Growth metric'}),{target:{value:'accounts'}});
  expect(growth.getByRole('button',{name:'2026-12-11 · 3 new accounts'})).toBeVisible();
  expect(growth.getByRole('button',{name:'2026-12-14 · Unavailable'}).querySelector('span')).toBeNull();
  const partial = growth.getByRole('button',{name:'2026-12-13 · 4 new accounts · Partial capture'});
  expect(partial.querySelector('span')).toHaveClass('m-growth-partial');
  fireEvent.focus(partial);
  expect(partial).toHaveAttribute('aria-pressed','true');

  fireEvent.click(growth.getByText('Daily counts',{exact:true}));
  const table = within(growth.getByRole('table',{name:'Daily growth by UTC day'}));
  for (const [day, users, accounts] of [
    ['2026-12-11','2','3'],['2026-12-12','0','1'],['2026-12-13','No capture','4'],['2026-12-14','0','Unavailable'],
  ]) {
    const [userCell,accountCell] = within(table.getByRole('row',{name:new RegExp(day)})).getAllByRole('cell');
    expect(within(userCell).getByText(users,{exact:true})).toBeVisible();
    expect(within(accountCell).getByText(accounts,{exact:true})).toBeVisible();
  }
  expect(vi.mocked(adminFetch).mock.calls.filter(([path])=>path==='/analytics/growth-series').map(([,request])=>JSON.parse(String(request?.body))))
    .toEqual([{range:'custom',from:'2026-12-11',through:'2026-12-14'}]);
});

it('retries the daily growth request without replacing or reloading live totals', async () => {
  let fail = true;
  vi.mocked(adminFetch).mockImplementation(async path => {
    if (path !== '/analytics/growth-series') return liveGrowth;
    if (fail) throw new Error('Snapshot unavailable');
    return dailyGrowth;
  });
  openGrowth();
  expect(await screen.findByRole('link',{name:/New users.*19/})).toBeVisible();
  const growth = within(await screen.findByRole('region',{name:'Daily growth'}));
  const retry = await growth.findByRole('button',{name:'Try again'});
  fail = false;
  fireEvent.click(retry);
  expect(await growth.findByRole('button',{name:'2026-12-11 · 2 new users'})).toBeVisible();
  expect(vi.mocked(adminFetch).mock.calls.map(([path])=>path).filter(path=>path==='/analytics')).toHaveLength(1);
});

it('clears the previous series on range changes and skips the request for Today', async () => {
  let resolveOlder: (value: unknown)=>void = () => undefined;
  const older = new Promise(resolve => { resolveOlder = resolve; });
  vi.mocked(adminFetch).mockImplementation(async (path, request) => {
    if (path !== '/analytics/growth-series') return liveGrowth;
    return JSON.parse(String(request?.body)).range === '30' ? older : dailyGrowth;
  });
  openGrowth();
  const growth = within(await screen.findByRole('region',{name:'Daily growth'}));
  expect(await growth.findByRole('button',{name:'2026-12-11 · 2 new users'})).toBeVisible();
  fireEvent.change(screen.getByRole('combobox',{name:'Date range'}),{target:{value:'30'}});
  expect(await growth.findByText('Loading…',{exact:false})).toBeVisible();
  expect(growth.queryByRole('button',{name:'2026-12-11 · 2 new users'})).toBeNull();
  fireEvent.change(screen.getByRole('combobox',{name:'Date range'}),{target:{value:'today'}});
  await act(async () => resolveOlder(dailyGrowth));
  expect(growth.getByText('Daily growth uses complete UTC days.')).toBeVisible();
  expect(growth.queryByRole('button',{name:'2026-12-11 · 2 new users'})).toBeNull();
  expect(vi.mocked(adminFetch).mock.calls.filter(([path])=>path==='/analytics/growth-series').map(([,request])=>JSON.parse(String(request?.body))))
    .toEqual([{range:'7'},{range:'30'}]);
});

const retainedActivation = {
  definitionVersion:1, cohort:'retained_organic', coverage:'partial', rateStatus:'available',
  sourceCoverageStart:'2026-12-01T12:00:00Z', firstCoveredDay:'2026-12-02',
  matureThroughExclusive:'2026-12-09', observedFrom:'2026-12-02', observedToExclusive:'2026-12-05',
  starters:4, activated:0, excludedUncovered:2, younger:3, excludedDeleted:1, excludedSourceGap:5,
} as const;

it.each([[0,'0%'],[2,'50%']] as const)('calculates activation from the observed retained cohort with %s completions', async (activated, rate) => {
  vi.mocked(adminFetch).mockImplementation(async path => {
    if (path === '/analytics/growth-series') return {...dailyGrowth,activation:{...retainedActivation,activated}};
    if (path === '/analytics') return liveGrowth;
    throw new Error('Unexpected report');
  });
  openGrowth();
  const card = within(await screen.findByRole('region',{name:'Seven-day activation'}));
  expect(await card.findByText(rate,{exact:true})).toBeVisible();
  expect(card.getByText('Retained organic first ownership',{exact:true})).toBeVisible();
  expect(card.getByText('Partial cohort coverage',{exact:true})).toBeVisible();
  expect(card.getByText(/2026-12-02 – 2026-12-04 UTC/)).toBeVisible();
  expect(card.getByText(activated+' of 4 mature retained starters activated.')).toBeVisible();
  for (const [label,count] of [
    ['Before coverage','2'],['Still within seven days','3'],['Deleted accounts','1'],['Incomplete source evidence','5'],
  ]) {
    expect(card.getByText(label,{exact:true}).parentElement).toHaveTextContent(count);
  }
  expect(vi.mocked(adminFetch).mock.calls.map(([path])=>path).sort()).toEqual(['/analytics','/analytics/growth-series']);
});

it.each([
  ['empty','No mature retained organic starters in the observed dates.'],
  ['only_deleted','All mature starters in this cohort were deleted.'],
  ['source_unavailable','Activation source evidence is unavailable.'],
  ['before_coverage','The selected dates are before activation coverage began.'],
  ['awaiting_maturity','The selected dates have not completed seven days of observation.'],
  ['source_gap','The mature cohort has incomplete activation source evidence.'],
] as const)('shows %s without manufacturing an activation percentage', async (rateStatus, message) => {
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series'
    ? {...dailyGrowth,activation:{...retainedActivation,rateStatus,starters:0,activated:0}} : liveGrowth);
  openGrowth();
  const card = within(await screen.findByRole('region',{name:'Seven-day activation'}));
  expect(await card.findByText(message,{exact:true})).toBeVisible();
  expect(card.queryByText(/\d\s*%/)).toBeNull();
});

it('keeps the activation rate unavailable when a Growth report has no activation result', async () => {
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series' ? dailyGrowth : liveGrowth);
  openGrowth();
  const card = within(await screen.findByRole('region',{name:'Seven-day activation'}));
  expect(await card.findByText('Activation data is unavailable.')).toBeVisible();
  expect(card.queryByText(/\d\s*%/)).toBeNull();
});


const grainCapturedAt = '2026-12-10T01:00:00Z';
const grainComplete = (value:number) => ({value,coverage:'complete',capturedAt:grainCapturedAt});
const grainUnavailable = {value:null,coverage:'unavailable',capturedAt:null};
const grainReport = {
  ...dailyGrowth,from:'2026-11-25',toExclusive:'2026-12-09',
  rows: [
    {day:'2026-11-24',users:grainComplete(900),accounts:grainComplete(900)},
    {day:'2026-11-25',users:grainComplete(2),accounts:grainComplete(1)},
    {day:'2026-11-26',users:{value:3,coverage:'partial',capturedAt:grainCapturedAt},accounts:grainComplete(1)},
    {day:'2026-11-27',users:{value:null,coverage:'missing',capturedAt:null},accounts:grainComplete(1)},
    {day:'2026-11-28',users:grainUnavailable,accounts:grainComplete(1)},
    {day:'2026-11-29',users:{value:null,coverage:'missing',capturedAt:null},accounts:grainComplete(0)},
    ...['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06']
      .map(day=>({day,users:grainComplete(0),accounts:grainComplete(2)})),
    {day:'2026-12-07',users:grainUnavailable,accounts:grainComplete(0)},
    {day:'2026-12-09',users:grainComplete(900),accounts:grainComplete(900)},
  ],
};

function openGrainReport() {
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series' ? grainReport : liveGrowth);
  openGrowth('?range=custom&from=2026-11-25&through=2026-12-08');
}

it('groups UTC Monday weeks within the selected dates and distinguishes partial zero from a gap', async () => {
  openGrainReport();
  const daily = within(await screen.findByRole('region',{name:'Daily growth'}));
  fireEvent.change(await daily.findByRole('combobox',{name:'Growth grouping'}),{target:{value:'week'}});
  const weekly = within(screen.getByRole('region',{name:'Weekly growth'}));
  const first = weekly.getByRole('button',{name:'2026-11-25 – 2026-11-29 UTC · 5 new users · Partial capture · Selected dates only'});
  const completeZero = weekly.getByRole('button',{name:'2026-11-30 – 2026-12-06 UTC · 0 new users'});
  const last = weekly.getByRole('button',{name:'2026-12-07 – 2026-12-08 UTC · Unavailable · Selected dates only'});
  expect(first.querySelector('span')).toHaveClass('m-growth-partial');
  expect(completeZero.querySelector('span')).toHaveAttribute('data-zero','true');
  expect(completeZero.querySelector('span')).not.toHaveClass('m-growth-partial');
  expect(last.querySelector('span')).toBeNull();

  fireEvent.change(weekly.getByRole('combobox',{name:'Growth metric'}),{target:{value:'accounts'}});
  expect(weekly.getByRole('button',{name:'2026-11-25 – 2026-11-29 UTC · 4 new accounts · Selected dates only'})).toBeVisible();
  const partialZero = weekly.getByRole('button',{name:'2026-12-07 – 2026-12-08 UTC · 0 new accounts · Partial capture · Selected dates only'});
  expect(partialZero.querySelector('span')).toHaveClass('m-growth-partial');
  expect(partialZero.querySelector('span')).toHaveAttribute('data-zero','true');

  fireEvent.click(weekly.getByText('Weekly counts',{exact:true}));
  const table = within(weekly.getByRole('table',{name:'Weekly growth by UTC week'}));
  const [users,accounts] = within(table.getByRole('row',{name:/2026-12-07 – 2026-12-08 UTC/})).getAllByRole('cell');
  expect(users).toHaveTextContent('Unavailable');
  expect(users).toHaveTextContent('1 missing day');
  expect(users).toHaveTextContent('1 unavailable day');
  expect(accounts).toHaveTextContent('1 complete day');
  expect(accounts).toHaveTextContent('1 missing day');
  expect(vi.mocked(adminFetch).mock.calls.filter(([path])=>path==='/analytics/growth-series')).toHaveLength(1);
});

it('groups UTC calendar months separately across a selected range boundary', async () => {
  openGrainReport();
  const daily = within(await screen.findByRole('region',{name:'Daily growth'}));
  fireEvent.change(await daily.findByRole('combobox',{name:'Growth grouping'}),{target:{value:'month'}});
  const monthly = within(screen.getByRole('region',{name:'Monthly growth'}));
  const chart = within(monthly.getByRole('group',{name:'New users by UTC month'}));
  expect(chart.getAllByRole('button')).toHaveLength(2);
  expect(chart.getByRole('button',{name:'2026-11-25 – 2026-11-30 UTC · 5 new users · Partial capture · Selected dates only'})).toBeVisible();
  const december = chart.getByRole('button',{name:'2026-12-01 – 2026-12-08 UTC · 0 new users · Partial capture · Selected dates only'});
  expect(december.querySelector('span')).toHaveClass('m-growth-partial');
  fireEvent.click(monthly.getByText('Monthly counts',{exact:true}));
  const table = within(monthly.getByRole('table',{name:'Monthly growth by UTC month'}));
  const novemberCells = within(table.getByRole('row',{name:/2026-11-25 – 2026-11-30 UTC/})).getAllByRole('cell');
  const decemberCells = within(table.getByRole('row',{name:/2026-12-01 – 2026-12-08 UTC/})).getAllByRole('cell');
  expect(within(novemberCells[1]).getByText('6',{exact:true})).toBeVisible();
  expect(within(decemberCells[1]).getByText('12',{exact:true})).toBeVisible();
  expect(decemberCells[1]).toHaveTextContent('1 missing day');
});

it('renders an unrepresentable grouped sum as unavailable without changing the other metric', async () => {
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series' ? {
    ...dailyGrowth,from:'2026-12-01',toExclusive:'2026-12-03',rows:[
      {day:'2026-12-01',users:grainComplete(Number.MAX_SAFE_INTEGER),accounts:grainComplete(1)},
      {day:'2026-12-02',users:grainComplete(1),accounts:grainComplete(2)},
    ],
  } : liveGrowth);
  openGrowth('?range=custom&from=2026-12-01&through=2026-12-02');
  const daily = within(await screen.findByRole('region',{name:'Daily growth'}));
  fireEvent.change(await daily.findByRole('combobox',{name:'Growth grouping'}),{target:{value:'week'}});
  const weekly = within(screen.getByRole('region',{name:'Weekly growth'}));
  const gap = weekly.getByRole('button',{name:'2026-12-01 – 2026-12-02 UTC · Unavailable · Selected dates only'});
  expect(gap.querySelector('span')).toBeNull();
  fireEvent.change(weekly.getByRole('combobox',{name:'Growth metric'}),{target:{value:'accounts'}});
  expect(weekly.getByRole('button',{name:'2026-12-01 – 2026-12-02 UTC · 3 new accounts · Selected dates only'})).toBeVisible();
});


function captureGrowthDownload() {
  const blobs = vi.fn((_blob: Blob) => 'blob:growth-fixture');
  const revoke = vi.fn();
  const names: string[] = [];
  class DownloadURL extends URL {
    static createObjectURL = blobs;
    static revokeObjectURL = revoke;
  }
  vi.stubGlobal('URL',DownloadURL);
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement) {
    names.push(this.download);
  });
  async function readCsv() {
    const blob = blobs.mock.calls[0][0];
    const text = await new Promise<string>((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    return {blob,rows:text.trimEnd().split('\r\n').map(line=>line.split(',')),text};
  }
  return {blobs,revoke,names,anchorClick,readCsv};
}

it('exports both daily Growth metrics on click with explicit zero, partial, missing and unavailable cells', async () => {
  const download = captureGrowthDownload();
  vi.mocked(adminFetch).mockImplementation(async path=>path==='/analytics/growth-series' ? dailyGrowth : liveGrowth);
  openGrowth('?range=custom&from=2026-12-11&through=2026-12-14');
  const growth = within(await screen.findByRole('region',{name:'Daily growth'}));
  const button = await growth.findByRole('button',{name:'Download growth CSV'});
  expect(download.blobs).not.toHaveBeenCalled();
  fireEvent.change(growth.getByRole('combobox',{name:'Growth metric'}),{target:{value:'accounts'}});
  fireEvent.click(button);
  const {blob,rows} = await download.readCsv();
  expect(blob.type).toBe('text/csv;charset=utf-8');
  expect(download.names).toEqual(['growth-day-2026-12-11-through-2026-12-14.csv']);
  expect(rows[0]).toEqual([
    'grain','range_from_utc','range_through_utc','from_utc','through_utc','selected_dates_only',
    'new_users','users_coverage','users_complete_days','users_partial_days','users_missing_days','users_unavailable_days',
    'new_accounts','accounts_coverage','accounts_complete_days','accounts_partial_days','accounts_missing_days','accounts_unavailable_days',
  ]);
  expect(rows.slice(1)).toEqual([
    ['day','2026-12-11','2026-12-14','2026-12-11','2026-12-11','no','2','complete','1','0','0','0','3','complete','1','0','0','0'],
    ['day','2026-12-11','2026-12-14','2026-12-12','2026-12-12','no','0','complete','1','0','0','0','1','complete','1','0','0','0'],
    ['day','2026-12-11','2026-12-14','2026-12-13','2026-12-13','no','','missing','0','0','1','0','4','partial','0','1','0','0'],
    ['day','2026-12-11','2026-12-14','2026-12-14','2026-12-14','no','0','partial','0','1','0','0','','unavailable','0','0','0','1'],
  ]);
  expect(vi.mocked(adminFetch).mock.calls.map(([path])=>path).sort()).toEqual(['/analytics','/analytics/growth-series']);
  await waitFor(()=>expect(download.revoke).toHaveBeenCalledWith('blob:growth-fixture'));
});

it('exports the selected grouped Growth dates and their daily coverage counts', async () => {
  const download = captureGrowthDownload();
  openGrainReport();
  const daily = within(await screen.findByRole('region',{name:'Daily growth'}));
  fireEvent.change(await daily.findByRole('combobox',{name:'Growth grouping'}),{target:{value:'week'}});
  const weekly = within(screen.getByRole('region',{name:'Weekly growth'}));
  fireEvent.click(weekly.getByRole('button',{name:'Download growth CSV'}));
  const {rows,text} = await download.readCsv();
  expect(download.names).toEqual(['growth-week-2026-11-25-through-2026-12-08.csv']);
  expect(rows.slice(1)).toEqual([
    ['week','2026-11-25','2026-12-08','2026-11-25','2026-11-29','yes','5','partial','1','1','2','1','4','complete','5','0','0','0'],
    ['week','2026-11-25','2026-12-08','2026-11-30','2026-12-06','no','0','complete','7','0','0','0','14','complete','7','0','0','0'],
    ['week','2026-11-25','2026-12-08','2026-12-07','2026-12-08','yes','','unavailable','0','0','1','1','0','partial','1','0','1','0'],
  ]);
  expect(text).not.toContain('900');
  await waitFor(()=>expect(download.revoke).toHaveBeenCalledTimes(1));
});

it('disables the Growth CSV download for an empty view', async () => {
  const download = captureGrowthDownload();
  vi.mocked(adminFetch).mockImplementation(async path=>path==='/analytics/growth-series'
    ? {...dailyGrowth,rows:[]} : liveGrowth);
  openGrowth();
  const button = await screen.findByRole('button',{name:'Download growth CSV'});
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(download.blobs).not.toHaveBeenCalled();
  expect(download.anchorClick).not.toHaveBeenCalled();
});

it('keeps formula-like metric values out of an otherwise valid Growth CSV', async () => {
  const download = captureGrowthDownload();
  const formula = '=HYPERLINK("https://example.invalid","click")';
  vi.mocked(adminFetch).mockImplementation(async path=>path==='/analytics/growth-series' ? {
    ...dailyGrowth,from:'2026-12-11',toExclusive:'2026-12-12',
    rows:[{day:'2026-12-11',users:{value:formula,coverage:'partial',capturedAt:null},accounts:grainComplete(2)}],
  } : liveGrowth);
  openGrowth('?range=custom&from=2026-12-11&through=2026-12-11');
  fireEvent.click(await screen.findByRole('button',{name:'Download growth CSV'}));
  const {rows,text} = await download.readCsv();
  expect(rows[1]).toEqual([
    'day','2026-12-11','2026-12-11','2026-12-11','2026-12-11','no',
    '','unavailable','0','0','0','1','2','complete','1','0','0','0',
  ]);
  expect(text).not.toContain(formula);
  await waitFor(()=>expect(download.revoke).toHaveBeenCalledTimes(1));
});

it('refuses to export a non-date Growth point instead of placing it in a spreadsheet cell', async () => {
  const download = captureGrowthDownload();
  vi.mocked(adminFetch).mockImplementation(async path=>path==='/analytics/growth-series' ? {
    ...dailyGrowth,rows:[{...dailyGrowth.rows[0],day:'=1+2'}],
  } : liveGrowth);
  openGrowth();
  fireEvent.click(await screen.findByRole('button',{name:'Download growth CSV'}));
  expect(await screen.findByText('Growth CSV is unavailable for this range.')).toBeVisible();
  expect(download.blobs).not.toHaveBeenCalled();
  expect(download.anchorClick).not.toHaveBeenCalled();
});

it('refuses a Growth CSV response beyond the 90-day row bound', async () => {
  const download = captureGrowthDownload();
  const rows = Array.from({length:91},(_,index)=>({
    day:new Date(Date.UTC(2026,8,1)+index*86_400_000).toISOString().slice(0,10),
    users:grainComplete(1),accounts:grainComplete(0),
  }));
  vi.mocked(adminFetch).mockImplementation(async path=>path==='/analytics/growth-series' ? {
    ...dailyGrowth,from:'2026-09-01',toExclusive:'2026-11-30',rows,
  } : liveGrowth);
  openGrowth('?range=custom&from=2026-09-01&through=2026-11-29');
  fireEvent.click(await screen.findByRole('button',{name:'Download growth CSV'}));
  expect(await screen.findByText('Growth CSV is unavailable for this range.')).toBeVisible();
  expect(download.blobs).not.toHaveBeenCalled();
});

it('charts account origins and handovers from independent captures and exports their coverage', async () => {
  const download = captureGrowthDownload();
  const complete = (value:number) => ({value,coverage:'complete',capturedAt});
  const partial = (value:number) => ({value,coverage:'partial',capturedAt});
  const missing = {value:null,coverage:'missing',capturedAt:null};
  const unavailable = {value:null,coverage:'unavailable',capturedAt};
  const report = {...dailyGrowth,toExclusive:'2026-12-13',rows:[
    {...dailyGrowth.rows[0],breakdowns:{organicCreated:partial(2),seededCreated:partial(1),unknownOrigin:partial(0),handovers:complete(0)}},
    {...dailyGrowth.rows[1],breakdowns:{organicCreated:unavailable,seededCreated:missing,unknownOrigin:partial(1),handovers:complete(4)}},
  ]};
  vi.mocked(adminFetch).mockImplementation(async path => path === '/analytics/growth-series' ? report : liveGrowth);
  openGrowth('?range=custom&from=2026-12-11&through=2026-12-12');
  const daily = within(await screen.findByRole('region',{name:'Daily growth'}));
  const metric = await daily.findByRole('combobox',{name:'Growth metric'});
  fireEvent.change(metric,{target:{value:'organicCreated'}});
  expect(daily.getByRole('button',{name:'2026-12-11 · 2 organic accounts · Partial capture'})).toBeVisible();
  expect(daily.getByRole('button',{name:'2026-12-12 · Unavailable'})).toBeVisible();
  fireEvent.change(metric,{target:{value:'seededCreated'}});
  expect(daily.getByRole('button',{name:'2026-12-12 · No capture'})).toBeVisible();
  fireEvent.change(metric,{target:{value:'handovers'}});
  expect(daily.getByRole('button',{name:'2026-12-12 · 4 handovers'})).toBeVisible();
  fireEvent.change(daily.getByRole('combobox',{name:'Growth grouping'}),{target:{value:'week'}});
  const weekly = within(screen.getByRole('region',{name:'Weekly growth'}));
  expect(weekly.getByRole('button',{name:'2026-12-11 – 2026-12-12 UTC · 4 handovers · Selected dates only'})).toBeVisible();
  fireEvent.click(weekly.getByText('Weekly counts',{exact:true}));
  const table = within(weekly.getByRole('table',{name:'Weekly growth by UTC week'}));
  const cells = within(table.getByRole('row',{name:/2026-12-11 – 2026-12-12 UTC/})).getAllByRole('cell');
  expect(cells[2]).toHaveTextContent(/2.*1 partial day.*1 unavailable day/);
  expect(cells[3]).toHaveTextContent(/1.*1 partial day.*1 missing day/);
  expect(cells[4]).toHaveTextContent(/1.*2 partial days/);
  expect(cells[5]).toHaveTextContent(/4.*2 complete days/);
  fireEvent.click(weekly.getByRole('button',{name:'Download growth CSV'}));
  const {rows} = await download.readCsv();
  expect(rows[0].slice(18).filter((_,i)=>i%6===0)).toEqual(['organic_accounts','founder_seeded_accounts','unknown_origin_accounts','handovers']);
  expect(rows[1].slice(18)).toEqual([
    '2','partial','0','1','0','1', '1','partial','0','1','1','0',
    '1','partial','0','2','0','0', '4','complete','2','0','0','0',
  ]);
});


it('reports the ordered activation funnel from the audited series with a mature default range', async () => {
  vi.mocked(adminFetch).mockResolvedValue({
    ...dailyGrowth, activation:{...retainedActivation,activated:1,funnel:{setupCompleted:3,originalSaved:2}},
  });
  render(<MemoryRouter initialEntries={['/analytics/activation']}><AnalyticsPage/></MemoryRouter>);
  const table = within(await screen.findByRole('table',{name:'Seven-day activation funnel'}));
  for (const [step,count,percent] of [
    ['Mature retained starters','4','100%'],
    ['Completed setup','3','75%'],
    ['Saved an original recommendation after setup','2','50%'],
    ['Published after the first original save','1','25%'],
  ]) {
    const cells = within(table.getByRole('row',{name:new RegExp(step)})).getAllByRole('cell');
    expect(cells.map(cell=>cell.textContent)).toEqual([count,percent]);
  }
  expect(screen.getByText(/Day 1, 7 and 30 retention and active creator counts are unavailable/)).toBeVisible();
  expect(vi.mocked(adminFetch).mock.calls.map(([path,request])=>[path,JSON.parse(String(request?.body))]))
    .toEqual([['/analytics/growth-series',{range:'30'}]]);
});

it('keeps Discovery unavailable without requesting general traffic or claiming a zero', () => {
  render(<MemoryRouter initialEntries={['/analytics/discovery?range=90']}><AnalyticsPage/></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'Discovery'})).toBeVisible();
  expect(screen.getByText(/Searches, zero-result rate and search result clicks are unavailable/)).toBeVisible();
  expect(screen.queryByLabelText('Date range')).toBeNull();
  expect(vi.mocked(adminFetch)).not.toHaveBeenCalled();
});

it('limits Seeding and Claims grouping and CSV to the two retained measures', async () => {
  const download = captureGrowthDownload();
  const missing = {value:null,coverage:'missing',capturedAt:null};
  vi.mocked(adminFetch).mockResolvedValue({
    ...dailyGrowth,toExclusive:'2026-12-13',rows:[
      {...dailyGrowth.rows[0],breakdowns:{seededCreated:grainComplete(2),handovers:grainComplete(0)}},
      {...dailyGrowth.rows[1],breakdowns:{seededCreated:missing,handovers:grainComplete(4)}},
    ],
  });
  render(<MemoryRouter initialEntries={['/analytics/seeding?range=custom&from=2026-12-11&through=2026-12-12']}>
    <AnalyticsPage/>
  </MemoryRouter>);
  const report = within(await screen.findByRole('region',{name:'Seeding & Claims'}));
  const metric = await report.findByRole('combobox',{name:'Seeding and claims metric'});
  expect(within(metric).getAllByRole('option').map(option=>option.textContent)).toEqual(['Founder-seeded accounts','Handovers']);
  fireEvent.change(metric,{target:{value:'handovers'}});
  expect(report.getByRole('button',{name:'2026-12-11 · 0 handovers'})).toBeVisible();
  fireEvent.change(report.getByRole('combobox',{name:'Seeding and claims grouping'}),{target:{value:'week'}});
  fireEvent.click(report.getByRole('button',{name:'Download seeding and claims CSV'}));
  const {rows} = await download.readCsv();
  expect(rows[0].slice(6).filter((_,i)=>i%6===0)).toEqual(['founder_seeded_accounts','handovers']);
  expect(rows[1].slice(6)).toEqual(['2','partial','1','0','1','0','4','complete','2','0','0','0']);
  expect(vi.mocked(adminFetch).mock.calls.map(([path])=>path)).toEqual(['/analytics/growth-series']);
});


it('keeps the QR map share withheld when zero tagged views have a withheld denominator', () => {
  const {rerender} = render(<GeographyReport report={{
    ...countryReport,filter:{layer:'qr'},protectedTraffic:true,total:0,known:0,rows:[],
  }}/>);
  const share = screen.getByText('QR share of views').closest('.m-stat') as HTMLElement;
  expect(within(share).getByText('Withheld')).toBeVisible();
  rerender(<GeographyReport report={{
    ...countryReport,filter:{layer:'qr'},protectedTraffic:true,total:0,known:0,rows:[],comparable:0,
  }}/>);
  expect(within(share).getByText('No views')).toBeVisible();
});
