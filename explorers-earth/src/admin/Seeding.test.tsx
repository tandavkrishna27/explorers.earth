import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { at, openApp, river, session, status } from './__tests__/fixtures';

const enabled = { ...session, capabilities: [...session.capabilities, 'seeding'] };
const draft = {
  draftId: river.id, revision: 2, status: 'submitted', username: 'alpine', digest: 'a'.repeat(64),
  profile: { name: 'Alpine Club', accountType: 'business', sources: [{ field: 'name', url: 'https://example.org/club' }] },
  content: { lists: [], guides: [] }, updatedAt: at, claimed: false, published: false,
};
const workspace = { opportunities: [], runs: [], clients: [], thresholds: { places: 3 }, paused: false, version: 4 };
const detailPath = '/seeding/drafts/' + river.id;
const api = { '/session': enabled, '/seeding': workspace, [detailPath]: draft,
  '/seeding/preview/alpine': {edition:null},
  '/seeding/query': {rows:[{...draft,...draft.profile}],total:1,claimed:0,published:0} };
const review = '/seeding?draftId=' + river.id;
const button = (name: string) => screen.getByRole('button', { name });
afterEach(() => vi.unstubAllGlobals());

it.each([session, { ...enabled, environment: 'production' }])('hides seeding and sends no requests without a test grant', async auth => {
  const { requests } = openApp(review, { '/session': auth });
  await screen.findByText('Unavailable');
  expect(screen.queryByRole('link', { name: 'Seeding' })).toBeNull();
  expect(requests.some(r => r.route.startsWith('/seeding'))).toBe(false);
});

it('opens a read-only preview, requires evidence and the exact username and rejects stale approvals', async () => {
  const { requests } = openApp(review + '&action=approve', { ...api, '/seeding/review': status(409) });
  await screen.findByText('Alpine Club');
  expect(screen.getByText('https://example.org/club')).toBeVisible();
  fireEvent.click(button('Approve'));
  const field = screen.getByLabelText('Confirmation');
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button('Approve'));
  expect(requests.filter(r => r.route.startsWith('/seeding')).map(r => r.init.method)).toEqual(['GET','GET']);
  fireEvent.change(screen.getByLabelText('Confirmation'), { target: { value: 'alpine' } });
  expect(button('Confirm approval')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Confirm approval'));
  await screen.findByText(/preview has changed/i);
  expect(requests.filter(r => r.route === '/seeding/review').map(r => r.json)).toEqual([{
    action: 'approve', rightsConfirmed: true, draftId: draft.draftId, digest: draft.digest, revision: 2, requestKey: expect.any(String), confirmation: 'alpine',
  }]);
});

it('pauses the test workspace against the displayed version', async () => {
  const { requests } = openApp('/settings/seeding', { ...api, '/seeding/settings': { ok: true } });
  fireEvent.click(await screen.findByRole('button', { name: 'Pause seeding' }));
  await screen.findByText('Settings updated.');
  expect(requests.find(r => r.route === '/seeding/settings')?.json).toEqual({ version: 4, paused: true, pauseReason: 'operator_requested' });
});

it('shows branch evidence and run failures through the workspace links', async () => {
  openApp('/accounts', { ...api, '/seeding': { ...workspace,
    opportunities: [{ subject: 'ChIJNorthBranch', displayName: 'North branch', category: 'places', status: 'account_review', count: 3,
      threshold: 3, existingMatches: ['north-market'], privateMatchCount: 1, updatedAt: at, evidence: ['/community-list'] }],
    runs: [{ id: 'Daily run', clientId: 'test-client', startedAt: at, saved: 1, failed: 2 }],
  } });
  fireEvent.click(await screen.findByRole('link', { name: 'Seeded accounts' }));
  await screen.findByText('Alpine Club');
  fireEvent.click(screen.getByRole('link', { name: 'Suggested profiles' }));
  await screen.findByText('North branch');
  expect(screen.getByText(/3 distinct recommending accounts/)).toHaveTextContent('Threshold 3');
  expect(screen.getByText('@north-market')).toBeInTheDocument();
  expect(screen.getByText(/1 additional account/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '@community-list' })).toHaveAttribute('href', '/community-list');
  fireEvent.click(screen.getByRole('link', { name: 'Run history' }));
  await screen.findByText('2 failed');
});

it('shows a separate synthetic publication confirmation only for an approved edition', async () => {
  openApp(review, { ...api, [detailPath]: { ...draft, status: 'approved' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Publish in test' }));
  expect(button('Confirm publication')).toBeDisabled();
});

it('blocks preview of unpublished records by username', async () => {
  openApp('/seeding/preview/alpine', api);
  await screen.findByText('Preview unavailable');
  expect(screen.queryByText('Alpine Club')).toBeNull();
});

it('previews the published list and keeps the newer draft private', async () => {
  const previous = { profile: { ...draft.profile, name: 'Original Club' }, content: {
    guides: [], lists: [{ key: 'books', title: 'Library', category: 'books', items: [{
      key: 'book', entity: { kind: 'manual', details: { title: 'Fire and Ice' } },
      evidence: { attribution: 'Original Club', url: 'https://example.org/story' },
    }] }],
  } };
  openApp('/seeding/preview/alpine', { ...api, '/seeding/preview/alpine': {edition:previous} });
  await screen.findByText('Original Club');
  fireEvent.click(screen.getByText(/Library/));
  expect(screen.getByText('Fire and Ice')).toBeVisible();
  expect(screen.queryByText('Alpine Club')).toBeNull();
});

it('identifies paused client access separately from revocation', async () => {
  openApp('/settings/seeding', { ...api, '/seeding': { ...workspace, clients: [
    { id: 'client-1', enabled: false, revoked: false, scopes: ['read'], lastActivity: at },
  ] } });
  await screen.findByText('client-1');
  expect(screen.getByText('Paused')).toBeVisible();
});

it('prevents review through a superseded edition link', async () => {
  openApp(review + '&revision=1', api);
  await screen.findByText(/This edition has changed/);
  expect(screen.queryByRole('button',{name:'Approve'})).toBeNull();
});

it('can withdraw the published version while the next edition is being reviewed', async () => {
  openApp(review, {...api,[detailPath]:{...draft,published:true}});
  await screen.findByRole('button',{name:'Withdraw from test'});
  expect(button('Approve')).toBeVisible();
});

it('requires a confirmed branch removal and sends the business and place together',async()=>{
  const { requests } = openApp('/settings/seeding', { ...api, '/seeding/settings': { ok:true },
    '/seeding':{...workspace,locations:[{placeId:'market',username:'alpine',label:'Market',address:'Broadway'}]} });
  fireEvent.click(await screen.findByRole('button',{name:'Unlink'}));
  fireEvent.click(button('Confirm unlink'));
  await screen.findByText('Settings updated.');
  expect(requests.find(r=>r.route==='/seeding/settings')?.json).toEqual({version:4,unlink:{placeId:'market',username:'alpine'}});
});

it('requests another page and resets to the first page when searching',async()=>{
  const { requests }=openApp('/seeding',{...api,'/seeding/query':({page,query}:{page:number;query:string})=>({
    total:query?1:26,claimed:0,published:0,rows:[{...draft,name:page===2?'Last profile':query?'Matched profile':'First profile',accountType:'creator'}]
  })});
  await screen.findByText('First profile');
  fireEvent.click(button('Next page'));
  await screen.findByText('Last profile');
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'@alpine'}});
  await screen.findByText('Matched profile');
  expect(requests.filter(r=>r.route==='/seeding/query').pop()?.json).toMatchObject({page:1,query:'@alpine'});
  expect(location.search).toBe('');
});

it('shows the published version alongside a pending revision and returns to inventory', async () => {
  const row = {
    draftId: draft.draftId, name: draft.profile.name, accountType: draft.profile.accountType, username: draft.username,
    revision: 2, reviewRevision: 2, publishedRevision: 1, status: 'submitted', updatedAt: at, claimed: false,
    published: true, ownership: 'unclaimed', publicationStatus: 'published', guestPath: '/seeding/preview/alpine',
  };
  openApp('/seeding/accounts', { ...api,
    '/seeding/query': { rows: [row], total: 1, claimed: 0, published: 1, seeded: 1 },
    [detailPath]: { ...draft, ...row },
    '/seeding/preview/alpine': { edition: { ...draft, profile: { ...draft.profile, name: 'Public Alpine Club' } } },
  });
  expect([row.publishedRevision, row.reviewRevision]).toEqual([1, 2]);
  await screen.findByText('Published revision 1');
  expect(screen.getByText('Review revision 2')).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Alpine Club' })).getByText('Unclaimed')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Review', exact: true }));
  fireEvent.click(await screen.findByRole('link', { name: 'View test publication' }));
  await screen.findByText('Public Alpine Club');
  expect(screen.getByRole('link', { name: 'Open visitor view' })).toHaveAttribute('href', '/alpine');
  fireEvent.click(screen.getByRole('link', { name: 'Back to draft' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Back to seeded accounts' }));
  await screen.findByText('Published revision 1');
});

it('links run receipts to reviewable draft revisions and identifies superseded and omitted receipts', async () => {
  const { requests } = openApp('/seeding/runs', { ...api, '/seeding': { ...workspace,
    runs: [{
      id: 'Import run', clientId: 'test-client', startedAt: at, saved: 4, failed: 2,
      savedReceipts: [
        { draftId: draft.draftId, revision: 2, currentRevision: 2 },
        { draftId: draft.draftId, revision: 1, currentRevision: 2 },
      ],
      errors: [{ request: 'request-1', outcome: 'conflict' }],
    }],
  } });
  fireEvent.click(await screen.findByText('Saved revisions'));
  const exact = screen.getByRole('link', { name: 'Open saved revision 2' });
  const current = screen.getByRole('link', { name: 'Open current revision 2' });
  expect(screen.getByText('Saved revision 1 was superseded.')).toBeVisible();
  expect(exact).toHaveAttribute('href', '/super-admin' + review + '&revision=2');
  expect(current).toHaveAttribute('href', '/super-admin' + review + '&revision=2');
  expect(screen.getByText('Showing 2 of 4 saved revisions.')).toBeVisible();
  fireEvent.click(screen.getByText('Failure details'));
  expect(screen.getByText('Showing 1 of 2 failure details.')).toBeVisible();
  fireEvent.click(current);
  expect(await screen.findByText('Alpine Club')).toBeVisible();
  expect(requests.filter(r => r.route === detailPath).map(r => r.init.method)).toEqual(['GET']);
});

it("opens the exact audited historical edition without current draft actions",async()=>{
  const event={id:river.id,event:"published",revision:1,at,name:"Original Alpine Club"};
  const historyPath="/seeding/review-history";
  const editionPath=historyPath+"/"+event.id;
  const {requests}=openApp(historyPath,{
    ...api,[historyPath]:{items:[event],more:false},
    [editionPath]:{event,edition:{profile:{...draft.profile,name:event.name,username:"first-alpine"},content:draft.content}},
  });
  fireEvent.click(await screen.findByRole("link",{name:"Original Alpine Club · Revision 1"}));
  expect(await screen.findByRole("heading",{name:event.name})).toBeVisible();
  expect(screen.getByText(/@first-alpine/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
  expect(requests.filter(request=>request.route.includes("/review-history")).map(request=>request.route))
    .toEqual([historyPath,editionPath]);
  expect(requests.some(request=>request.route.startsWith("/seeding/drafts/"))).toBe(false);
});

const exactRunId = 'ddfc69ee-ed2c-4e18-87d5-7caab16d60bf';
const exactClientId = 'fd533f56-4dff-44b7-8529-c2be9e2ab5d5';
const otherClientId = '906a4522-15ac-4504-8f00-5aca6c54d686';
const retainedRun = { id: exactRunId, clientId: exactClientId, startedAt: at, saved: 1, failed: 1,
  savedReceipts: [{ draftId: river.id, revision: 1, currentRevision: 2 }],
  errors: [{ outcome: 'blocked' }] };
const exactPath = '/seeding/runs/' + exactClientId + '/' + exactRunId;
const otherPath = '/seeding/runs/' + otherClientId + '/' + exactRunId;

it('opens a retained run directly by both IDs with the existing receipt and failure details', async () => {
  const { requests } = openApp(exactPath, { '/session': enabled, [exactPath]: retainedRun });
  await screen.findByText(exactRunId);
  expect(screen.getByRole('link', { name: 'Back to run history' })).toHaveAttribute('href', '/super-admin/seeding/runs');
  const saved = screen.getByText('Saved revisions');
  fireEvent.click(saved);
  expect(screen.getByText('Saved revision 1 was superseded.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open current revision 2' })).toHaveAttribute('href',
    '/super-admin/seeding?draftId=' + river.id + '&revision=2');
  fireEvent.click(screen.getByText('Failure details'));
  expect(screen.getByText('Blocked')).toBeVisible();
  const request = requests.find(row => row.route === exactPath);
  expect(request?.init.method).toBe('GET');
  expect(new Headers(request?.init.headers).get('X-Admin-Session')).toBe(enabled.sessionId);
  expect(requests.some(row => row.route === '/seeding')).toBe(false);
});

it('links repeated run IDs to their distinct retained client tuples', async () => {
  const otherRun = { ...retainedRun, clientId: otherClientId, saved: 0, failed: 2, savedReceipts: [] };
  const { requests } = openApp('/seeding/runs', { ...api,
    '/seeding': { ...workspace, runs: [retainedRun, otherRun] }, [otherPath]: otherRun });
  const links = await screen.findAllByRole('link', { name: new RegExp('Open run ' + exactRunId + ' for client ') });
  expect(links.map(link => link.getAttribute('href'))).toEqual(['/super-admin' + exactPath, '/super-admin' + otherPath]);
  fireEvent.click(links[1]);
  await screen.findByRole('heading', { name: 'Seeding run' });
  expect(await screen.findByText('2 failed')).toBeVisible();
  expect(screen.queryByText('Saved revisions')).toBeNull();
  expect(requests.filter(row => row.route.startsWith('/seeding/runs/')).map(row => row.route)).toEqual([otherPath]);
});

it.each([[status(404), 'Record unavailable'], [retainedRun, 'Run unavailable']] as const)(
  'shows the exact requested run as unavailable for a missing or mismatched tuple', async (response, notice) => {
    const { requests } = openApp(otherPath, { '/session': enabled, [otherPath]: response });
    expect(await screen.findByText(notice)).toBeVisible();
    expect(screen.queryByText('Saved revisions')).toBeNull();
    expect(requests.some(row => row.route === '/seeding' || row.route === exactPath)).toBe(false);
  });

it.each([
  { ...enabled, capabilities: enabled.capabilities.filter(cap => cap !== 'audit') },
  session,
  { ...enabled, environment: 'production' },
])('does not request a single run unless both capabilities are active in test', async auth => {
  const { requests } = openApp(exactPath, { '/session': auth, [exactPath]: retainedRun });
  expect(await screen.findByText('Unavailable')).toBeVisible();
  expect(requests.some(row => row.route.startsWith('/seeding'))).toBe(false);
});

it.each(['/seeding/runs/bad-client/' + exactRunId, '/seeding/runs/' + exactClientId + '/bad-run'])(
  'rejects invalid route UUIDs before sending any Seeding request', async path => {
    const { requests } = openApp(path, { '/session': enabled, [path]: retainedRun });
    expect(await screen.findByText('Run unavailable')).toBeVisible();
    expect(requests.some(row => row.route.startsWith('/seeding'))).toBe(false);
  });
