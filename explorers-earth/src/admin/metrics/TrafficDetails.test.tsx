import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import type { TrafficReport } from '../../../../tunes/shared/admin/metrics';
import { adminFetch } from '../api';
import { session } from '../__tests__/records';
import { SessionContext } from '../session';
import { AnalyticsPage } from './Analytics';
import { AccountAnalytics, TrafficDetails, trafficCsv } from './TrafficDetails';

vi.mock('../api', () => ({adminFetch:vi.fn()}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const accountId = '0551cb8e-6485-4c9f-92a8-4318c187cfbc';
const period = {start:'2026-12-01T00:00:00Z',end:'2026-12-02T00:00:00Z',priorStart:'2026-11-30T00:00:00Z',priorEnd:'2026-12-01T00:00:00Z'};

function AccountReport() {
  const {id = ''} = useParams();
  return <AccountAnalytics accountId={id} guestVisible/>;
}

function data(filter:TrafficReport['filter'], account:string|null = null): TrafficReport {
  return {
    account, filter, period, asOf:'2026-12-03T00:00:00Z', status:'available', retention:'within', coverage:'partial',
    version:1, qr:5,views:5,clicks:null, interactions:null, accounts:[{id:accountId,handle:'river',count:5}],
    daily:[{day:'2026-12-01',views:5,qr:5,clicks:null,interactions:null}],
    groups:[{dimension:'target',name:'guide',count:5}],
  };
}

it('keeps a QR target and dates when opening a map or account and returning', async () => {
  vi.mocked(adminFetch).mockImplementation(async (path,request) =>
    data(JSON.parse(String(request?.body)),path.includes('/accounts/')?accountId:null));
  const search = '?range=custom&from=2026-12-01&through=2026-12-01&target=guide&category=guides';
  render(<SessionContext.Provider value={{session,lock:vi.fn()}}>
    <MemoryRouter initialEntries={['/analytics/qr' + search]}><Routes>
      <Route path="/analytics/*" element={<AnalyticsPage/>}/>
      <Route path="/accounts/:id/analytics" element={<AccountReport/>}/>
    </Routes></MemoryRouter>
  </SessionContext.Provider>);
  const map = await screen.findByRole('link',{name:'Map QR views'});
  const mapHref = new URL(map.getAttribute('href') ?? '', 'https://example.invalid');
  expect(mapHref.pathname).toBe('/analytics/maps');
  expect(Object.fromEntries(mapHref.searchParams)).toMatchObject({
    layer:'qr', range:'custom', from:'2026-12-01', through:'2026-12-01', target:'guide', category:'guides',
  });
  expect(screen.queryByLabelText('Source')).toBeNull();
  fireEvent.click(screen.getByRole('link',{name:'@river'}));
  expect(await screen.findByRole('heading',{name:'Account analytics'})).toBeVisible();
  await screen.findByRole('heading',{name:'QR-tagged traffic'});
  const [path,request] = vi.mocked(adminFetch).mock.calls.at(-1) ?? [];
  expect(path).toBe('/analytics/accounts/' + accountId);
  expect(JSON.parse(String(request?.body))).toEqual({
    mode:'qr', range:'custom', from:'2026-12-01', through:'2026-12-01', target:'guide', category:'guides',
  });
  fireEvent.click(screen.getByRole('link',{name:'Back to analytics'}));
  expect(await screen.findByRole('heading',{name:'Analytics'})).toBeVisible();
  expect(screen.getByLabelText('Target')).toHaveValue('guide');
});

it('exports returned rows with their UTC filters, withheld cells, and escaped text', () => {
  const report = data({mode:'geo_qr',range:'custom',target:'guide',category:'guides'},accountId);
  const csv = trafficCsv({...report, accounts:[{id:accountId,handle:'=2+2',count:5}],qr:null});
  expect(csv).toContain('"geo_qr","' + accountId + '","' + period.start + '","' + period.end + '","guide","guides",');
  expect(csv).toContain('"totals","","5",,,,,');
  expect(csv).toContain('"account","\'=2+2"');
  expect(trafficCsv({...report,status:'limited'})).toBeNull();
});


it.each([
  {qr:5,comparable:20,display:'25%'},
  {qr:0,comparable:20,display:'0%'},
  {qr:0,comparable:0,display:'No views'},
  {qr:5,comparable:null,display:'Withheld'},
  {qr:null,comparable:20,display:'Withheld'},
])('shows a QR share of $display from the protected totals', ({qr,comparable,display}) => {
  const report = {...data({mode:'qr',range:'custom',target:'guide'}),qr,comparable};
  render(<MemoryRouter><TrafficDetails report={report}/></MemoryRouter>);
  const share = screen.getByText('QR share of views').closest('.m-stat')!;
  expect(within(share as HTMLElement).getByText(display)).toBeVisible();
  if (display === 'Withheld') expect(share).not.toHaveTextContent('accepted views with these filters');
});
