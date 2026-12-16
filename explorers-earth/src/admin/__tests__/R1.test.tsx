import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { alex, group, list, lookup, openApp, river } from './fixtures';

afterEach(() => { vi.unstubAllGlobals(); });
it('distinguishes missing ownership from an explicitly unclaimed account', async () => {
  openApp('/accounts', { '/lookup': { ...lookup, accounts: group([
    { ...river, name: 'North', manager: null, managerState: 'unknown' },
    { ...river, id: 'b', name: 'South', manager: null, managerState: 'unclaimed' },
  ]) } });
  expect(await screen.findByRole('link', { name: /North/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /North/ })).not.toHaveTextContent(/Unclaimed/);
  expect(screen.getByRole('link', { name: /South/ })).toHaveTextContent(/Unclaimed/);
});
it('keeps an email out of the URL and restores the search on return', async () => {
  const { requests } = openApp('/accounts');
  const field = await screen.findByLabelText('Search name, username, email or link');
  fireEvent.change(field, { target: { value: alex.email } });
  await waitFor(() => expect(requests.find(r => r.route === '/lookup' && r.json.query === alex.email)).toBeDefined());
  fireEvent.click(await screen.findByRole('link', { name: /River Club/ }));
  expect(await screen.findByText(river.bio!)).toBeVisible();
  expect(location.href).not.toContain('alex');
  fireEvent.click(screen.getByRole('link', { name: /Back to results/ }));
  expect(await screen.findByLabelText('Search name, username, email or link')).toHaveValue(alex.email);
});
it('restores a conflict drill-down and its visible filters using the record breadcrumb', async () => {
  openApp('/accounts?managerState=conflict');
  fireEvent.click(await screen.findByRole('link', { name: /River Club/ }));
  fireEvent.click(await screen.findByRole('link', { name: /Back to results/ }));
  expect(await screen.findByLabelText('Manager')).toHaveValue('conflict');
});
it('requests only an authorized avatar and falls back to initials on failure', async () => {
  const { requests } = openApp('/accounts', {
    '/lookup': { ...lookup, accounts: group([{ ...river, avatarId: 'a-photo' }]) },
    '/avatar': new Response(null, {status: 503}),
  });
  await waitFor(() => expect(requests.find(r => r.route === '/avatar')?.json).toEqual({ accountId: river.id, mediaId: 'a-photo' }));
  expect(await screen.findByText('RC')).toBeVisible();
});
it('opens a record by keyboard from global search and restores the trigger on Escape', async () => {
  openApp('/settings');
  const trigger = await screen.findByRole('button', { name: 'Search' });
  trigger.focus();
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  const field = screen.getByRole('searchbox');
  fireEvent.change(field, { target: { value: 'river' } });
  await screen.findByRole('option', { name: /^River Club/ });
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(await screen.findByText(river.bio!)).toBeVisible();
});

it('keeps each tab count filtered while showing only the current directory’s active filter indicator', async () => {
  openApp('/accounts', {
    '/lookup': ({ type, blocked }: { type?: string; blocked?: boolean }) => ({
      ...lookup, accounts: { ...lookup.accounts, total: type === 'Business' ? 1 : 12 },
      users: { ...lookup.users, total: blocked ? 1 : 7 },
    }),
  });
  fireEvent.click(await screen.findByText('Filters'));
  fireEvent.change(screen.getByLabelText('Account type'), { target: { value: 'Business' } });
  await screen.findByRole('link', { name: 'Accounts · 1' });
  expect(screen.getByText('Filters · Active')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Users · 7' }));
  await screen.findByRole('link', { name: /Alex Rivera/ });
  expect(screen.getByRole('link', { name: 'Accounts · 1' })).toBeVisible();
  expect(screen.getByText('Filters')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Login'), { target: { value: 'true' } });
  await screen.findByRole('link', { name: 'Users · 1' });
  fireEvent.click(screen.getByRole('link', { name: 'Accounts · 1' }));
  await screen.findByRole('link', { name: /River Club/ });
  expect(screen.getByLabelText('Account type')).toHaveValue('Business');
  expect(screen.getByRole('link', { name: 'Users · 1' })).toBeVisible();
});

it('keeps a manager filter out of the Users summary and preserves it when resetting login filters', async () => {
  openApp('/users?managerState=conflict');
  await screen.findByRole('link', { name: /Alex Rivera/ });
  expect(screen.queryByText('Filters · Active')).toBeNull();
  fireEvent.change(screen.getByLabelText('Login'), { target: { value: 'false' } });
  expect(screen.getByText('Filters · Active')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Accounts · 1' }));
  expect(await screen.findByLabelText('Manager')).toHaveValue('conflict');
});

it('does not claim an empty directory when some results are missing', async () => {
  openApp('/accounts', {
    '/lookup': { ...lookup, accounts: { ...group([]), coverage: 'partial' } },
  });
  expect(await screen.findByText(/Some records are missing/)).toBeVisible();
  expect(screen.queryByText(/No matching accounts/)).toBeNull();
});

it('identifies managed accounts with identical names by username in user results', async () => {
  const [first] = alex.accounts;
  openApp('/users', { '/lookup': {
    ...lookup, users: group([{ ...alex, accounts: [first, { ...first, id: 'second', handle: 'river-north' }] }]),
  } });
  const row = await screen.findByRole('link', { name: /Alex Rivera/ });
  expect(row).toHaveTextContent(/River Club.*@river\b.*River Club.*@river-north/);
});

it('preserves the account cursor when switching tabs and applying only a user filter', async () => {
  openApp('/accounts', {
    '/lookup': ({ accountCursor }: { accountCursor?: string }) => ({
      ...lookup, accounts: accountCursor === '25'
        ? { ...group([{ ...river, name: 'Next Club' }]), total: 26 }
        : { ...lookup.accounts, total: 26, next: '25' },
    }),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByRole('link', { name: /Next Club/ });
  fireEvent.click(screen.getByRole('link', { name: 'Users · 1' }));
  await screen.findByRole('link', { name: /Alex Rivera/ });
  fireEvent.click(screen.getByText('Filters'));
  fireEvent.change(screen.getByLabelText('Login'), { target: { value: 'false' } });
  fireEvent.click(await screen.findByRole('link', { name: 'Accounts · 26' }));
  await screen.findByRole('link', { name: /Club/ });
  expect(screen.getByText('Page 2')).toBeVisible();
  expect(screen.getByRole('link', { name: /Next Club/ })).toBeVisible();
});

it('shows the earliest visible River Club event without offering to retry partial history', async () => {
  const path = '/accounts/' + river.id;
  openApp(path, { [path]: {...river, activity:{...river.activity, coverage:'partial', items:[
    ...river.activity.items, {...river.activity.items[0], id:'older', at:'2025-01-01T00:00:00Z'},
  ]}} });
  expect(await screen.findByText(river.bio!)).toBeVisible();
  expect(screen.getByText(/Earliest record shown.*2025/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  expect(screen.queryByText(/Reliable coverage from/i)).toBeNull();
});

it('uses the earliest available River Club record even when it predates the page', async () => {
  const path = '/accounts/' + river.id;
  openApp(path, { [path]: {...river, activity:{...river.activity, coverage:'partial', coverageStart:'2024-01-01T00:00:00Z'}} });
  expect(await screen.findByText(/Earliest available record.*2024/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
});

it('shows all eight categories with scoped counts', async () => {
  const path = '/accounts/' + river.id;
  const scope = { id: 'inspection-a', accountId: river.id, purpose: 'support', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  const privateBook = { ...list, type: 'recommendation', version: '17', title: 'Private book', category: 'books', guestVisible: false };
  const { requests } = openApp(path + '/content', {
    [path]: { ...river, categoryCounts: { places: 3 } },
    '/content/query': ({ inspectionId, category, standalone, itemId }: {
      inspectionId?: string; category?: string; standalone?: boolean; itemId?: string;
    }) => ({
      ...(category || itemId ? group(inspectionId && standalone ? [privateBook] : []) : lookup.content),
      categoryCounts: inspectionId ? { places: 3, books: 21 } : { places: 3 },
    }),
    '/content/detail': { ...privateBook, description: 'Saved for later', parents: [], details: {} },
    '/inspections': scope,
    '/inspections/close': {},
  });
  const books = await screen.findByRole('link', { name: /Browse category Books/ });
  expect(screen.getAllByRole('link', { name: /Browse category/ })).toHaveLength(8);
  expect(books).toHaveTextContent('0 items');
  expect(screen.getByRole('link', { name: /Browse category Places/ })).toHaveTextContent('3 items');

  fireEvent.click(screen.getByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  await waitFor(() => expect(screen.getByRole('link', { name: /Browse category Books/ })).toHaveTextContent('21 items'));
  fireEvent.click(screen.getByRole('link', { name: /Browse category Books/ }));
  await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
    route: '/content/query', json: expect.objectContaining({ accountId: river.id, category: 'books', inspectionId: scope.id }),
  })));
  const itemName = /Private book.*Restricted item/;
  fireEvent.click(await screen.findByRole('link', { name: itemName }));
  expect(await screen.findByRole('heading', { name: privateBook.title })).toBeVisible();
  expect(requests.find(request => request.route === '/content/detail')?.json).toMatchObject({
    id: privateBook.id, type: privateBook.type, version: privateBook.version, inspectionId: scope.id,
  });
  expect(requests.some(request => request.route === '/content/query' && request.json.itemId)).toBe(false);
  expect(history.state?.usr?.version).toBeUndefined();
  fireEvent.click(screen.getByRole('link', { name: 'Back to content' }));
  expect(await screen.findByRole('link', { name: itemName })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'End inspection' }));
  expect(screen.queryByText('Private book')).toBeNull();
  await screen.findAllByText('No items available.');
  expect(screen.getByRole('link', { name: /Browse category Books/ })).toHaveTextContent('0 items');
  expect(location.href).not.toContain(scope.id);
});

it('shows Guides under their category and returns from the exact revision to the category', async () => {
  const path = '/accounts/' + river.id;
  const guide = { ...list, type: 'guide', category: 'guides', title: 'Weekend itinerary', version: '2' };
  const { requests } = openApp(path + '/content?category=guides', {
    [path]: { ...river, categoryCounts: { guides: 1 } },
    '/content/query': ({ type }: { type?: string }) => ({ ...group(type === 'guide' ? [guide] : []), restrictedCount: 0 }),
    '/content/detail': { ...guide, description: 'Two days by the river', parents: [], details: {} },
  });
  const link = await screen.findByRole('link', { name: /Weekend itinerary/ });
  expect(screen.getByRole('region', { name: 'Guides' })).toContainElement(link);
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { name: guide.title })).toBeVisible();
  expect(requests.find(request => request.route === '/content/detail')?.json).toMatchObject({
    id: guide.id, type: guide.type, version: guide.version,
  });
  fireEvent.click(screen.getByRole('link', { name: 'Back to content' }));
  expect(await screen.findByRole('link', { name: /Weekend itinerary/ })).toBeVisible();
  expect(location.search).toBe('?category=guides');
});
