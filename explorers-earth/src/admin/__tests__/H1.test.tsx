import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { alex, at, group, lookup, openApp, river } from './fixtures';
import { utc } from '../ui';

const path = '/accounts/' + river.id;
const evidence = { binding: 'matched', suspended: false, deactivated: false, provider: ['Google'], formerEndedAt: {} };
afterEach(() => { vi.unstubAllGlobals(); });

async function manage() {
  fireEvent.click(await screen.findByRole('button', { name: 'Manage login' }));
  return within(screen.getByRole('dialog', { name: 'Manage login' }));
}

it.each(['', '/account'])('shows the confirmed manager, provider and read-only options on %s', async tab => {
  const { requests } = openApp(path + tab, { [path]: { ...river, managerEvidence: evidence } });
  const modal = await manage();
  expect(modal.getByRole('link', { name: /Alex Rivera/ })).toHaveTextContent(alex.email);
  expect(modal.getByText('Google')).toBeVisible();
  expect(modal.getByText('Replace login')).toBeVisible();
  expect(modal.getByText('Disconnect login')).toBeVisible();
  expect(modal.queryByRole('button', { name: /Replace|Disconnect/ })).toBeNull();
  expect(requests.filter(r => (r.init.method ?? 'GET') !== 'GET').map(r => [r.init.method, r.route, r.json]))
    .toEqual(tab ? [] : [['POST', '/holds/query', { status: 'active', accountId: river.id }]]);
});
it('keeps a disconnected pair separate from unclaimed accounts and shows when access ended', async () => {
  openApp(path, { [path]: { ...river, manager: null, formerManagers: [alex], managerState: 'disconnected',
    managerEvidence: { ...evidence, binding: 'unknown', formerEndedAt: { [alex.id]: at } } } });
  const modal = await manage();
  expect(modal.getByText('Reconnect login')).toBeVisible();
  expect(modal.getByText('Replace login')).toBeVisible();
  expect(modal.getByText(/Access ended/)).toHaveTextContent(utc(at));
  expect(modal.queryByText('Connect login')).toBeNull();
});
it.each(['conflict', 'unknown', 'missing'])('requires a review of %s ownership', async binding => {
  openApp(path, { [path]: { ...river, managerEvidence: { ...evidence, binding } } });
  const modal = await manage();
  expect(modal.getByText(/Ownership needs review/)).toBeVisible();
  expect(modal.queryByText('Connect login')).toBeNull();
  expect(modal.queryByText('Replace login')).toBeNull();
});
it('shows restrictions independently and opens the account controls', async () => {
  openApp(path, { [path]: { ...river, status: 'pending_deletion', managerEvidence: { ...evidence, suspended: true, deactivated: true } } });
  const modal = await manage();
  for (const text of ['Deletion scheduled', 'Suspended', 'Deactivated']) expect(modal.getByText(text)).toBeVisible();
  fireEvent.click(modal.getByRole('link', { name: 'Account controls' }));
  expect(await screen.findByRole('heading', { name: 'Account controls' })).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('distinguishes a login with no account from an approved claim and keeps lookup in memory', async () => {
  const { requests } = openApp(path, { [path]: { ...river, managerState: 'unclaimed', manager: null,
      managerEvidence: { ...evidence, binding: 'unknown' } },
    '/lookup': { ...lookup, users: group([{ ...alex, accounts: [] }]) } });
  const modal = await manage();
  expect(modal.getByText('Connect login')).toBeVisible();
  fireEvent.change(modal.getByRole('searchbox'), { target: { value: alex.email } });
  expect(await modal.findByText(/No current account/)).toBeVisible();
  expect(modal.getByText(/Identity approval unavailable/)).toBeVisible();
  expect(modal.queryByRole('button', { name: /Connect/ })).toBeNull();
  expect(requests.find(r => r.route === '/lookup')?.json.query).toBe(alex.email);
  expect(location.href).not.toContain('alex');
});
it('reviews the profile, type, verification and username separately without offering a save', async () => {
  openApp(path, { [path]: { ...river, managerEvidence: evidence, handleChangeAllowedAt: at } });
  fireEvent.click(await screen.findByRole('button', { name: 'Review profile' }));
  const modal = within(screen.getByRole('dialog', { name: 'Review profile' }));
  for (const text of ['Profile edits', 'Personal', 'Creator', 'Business · Current', 'Internal verification', 'Username']) {
    expect(modal.getByText(text)).toBeVisible();
  }
  expect(modal.getByText(new RegExp(utc(at)))).toBeVisible();
  expect(modal.queryByRole('button', { name: /Save|Apply/ })).toBeNull();
});
const candidate = { ...river, managerState: 'unclaimed', manager: null, managerEvidence: { ...evidence, binding: 'unknown' },
  name: 'East Bank', id: 'abc01234-abcd-4abc-a123-abc012345670', handle: 'east-bank', counts: { lists: 0, guides: 3, recommendations: 5 } };
const candidatePath = '/accounts/' + candidate.id;

async function searchLogin() {
  const modal = await manage();
  fireEvent.change(modal.getByRole('searchbox'), { target: { value: alex.email } });
  await modal.findByRole('link', { name: /Alex Rivera/ });
  return modal;
}

it('compares the two public records on request, without showing private details or changing anything', async () => {
  const { requests } = openApp(candidatePath, { [candidatePath]: candidate });
  const modal = await searchLogin();
  expect(requests.some(r => r.route === path)).toBe(false);
  fireEvent.click(modal.getByRole('button', { name: 'Compare profiles' }));
  const review = within(await screen.findByRole('dialog', { name: 'Compare profiles' }));
  expect(await review.findByText('@river')).toBeVisible();
  for (const value of ['East Bank', '@east-bank', 'River Club', 'No manager', 'Alex Rivera', '3', '5', '2']) {
    expect(review.getByText(value)).toBeVisible();
  }
  expect(review.getByText(/only one profile/i)).toBeVisible();
  expect(review.getByText(/duplicates/i)).toHaveTextContent(/unchanged/i);
  expect(review.queryByText(alex.email)).toBeNull();
  expect(review.queryByText(river.bio!)).toBeNull();
  expect(review.queryByRole('button', { name: /claim|merge|replace|disconnect|connect|verify/i })).toBeNull();
  fireEvent.click(review.getByRole('button', { name: 'Back to login search' }));
  expect(screen.getByRole('searchbox')).toHaveValue(alex.email);
  expect(requests.filter(r => (r.init.method ?? 'GET') !== 'GET').map(r => [r.init.method, r.route]))
    .toEqual([['POST', '/holds/query'], ['POST', '/lookup']]);
});

it.each([{ blocked: true }, { accounts: [] }, { accounts: [candidate] }, { accounts: [candidate, river] }])(
  'does not offer comparison for blocked, empty or conflicting login matches ($#)', async patch => {
    const { requests } = openApp(candidatePath, { [candidatePath]: candidate,
      '/lookup': { ...lookup, users: group([{ ...alex, ...patch }]) } });
    const modal = await searchLogin();
    expect(modal.queryByRole('button', { name: 'Compare profiles' })).toBeNull();
    expect(requests.some(r => r.route === path)).toBe(false);
  },
);

it.each([
  ['missing', new Response(null, { status: 404 })],
  ['empty', new Response(null, { status: 204 })],
  ['changed username', { ...river, handle: 'other' }],
  ['conflicting membership', { ...river, managerState: 'conflict' }],
  ['private', { ...river, name: 'Hidden profile', guestVisible: false }],
  ['suspended', { ...river, status: 'suspended' }],
  ['different manager', { ...river, manager: { ...alex, id: 'reassigned' } }],
  ['different profile', { ...river, id: 'other' }],
] as const)('withholds the comparison when the linked record is %s', async (_, linked) => {
  openApp(candidatePath, { [candidatePath]: candidate, [path]: linked });
  const modal = await searchLogin();
  fireEvent.click(modal.getByRole('button', { name: 'Compare profiles' }));
  const review = within(await screen.findByRole('dialog', { name: 'Compare profiles' }));
  expect(await review.findByText('Comparison unavailable')).toBeVisible();
  expect(review.queryByText('@river')).toBeNull();
  expect(review.queryByText('Hidden profile')).toBeNull();
});

it('rejects a changed unclaimed profile even if the other login still matches', async () => {
  let revision = '1';
  openApp(candidatePath, { [candidatePath]: () => ({ ...candidate, version: revision }) });
  const modal = await searchLogin();
  revision = '2';
  fireEvent.click(modal.getByRole('button', { name: 'Compare profiles' }));
  const review = within(await screen.findByRole('dialog', { name: 'Compare profiles' }));
  expect(await review.findByText('Comparison unavailable')).toBeVisible();
  expect(review.queryByText('@river')).toBeNull();
});

it('keeps inspection scoped to the current profile and explains why comparison is unavailable', async () => {
  const { requests } = openApp(candidatePath, { [candidatePath]: candidate,
    '/inspections': { id: 'private-scope', purpose: 'support', accountId: candidate.id, expiresAt: new Date(Date.now() + 60000).toISOString() },
    '/inspections/profile': { bio: 'Private note' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  await screen.findByText('Private note');
  const modal = await searchLogin();
  expect(modal.getByText(/End inspection to compare profiles/)).toBeVisible();
  expect(modal.queryByRole('button', { name: 'Compare profiles' })).toBeNull();
  expect(requests.some(r => r.route === path)).toBe(false);
});

it('uses lifecycle values from the account records', async () => {
  openApp('/accounts');
  const options = within(await screen.findByLabelText('Lifecycle')).getAllByRole('option', { hidden: true });
  expect(options.map(o => o.getAttribute('value'))).toEqual(['', 'active', 'suspended', 'pending_deletion', 'deleted']);
});

const userPath = '/users/' + alex.id;
it('reviews both memberships without inferring ownership or joining by handle', async () => {
  const { requests } = openApp(userPath, {
    [userPath]: { ...alex, accounts: [river, candidate] },
    '/lookup': { ...lookup, accounts: group([{ ...candidate, id: 'different', status: 'deleted' }, river]) },
    [userPath + '/activity']: { ...alex.activity, items: [{ ...alex.activity.items[0], event: 'sign_in' }] },
  });
  expect(await screen.findByRole('heading', { name: 'Managed accounts (2)' })).toBeVisible();
  expect(screen.getByText(/Ownership needs review/)).toBeVisible();
  for (const account of [river, candidate]) {
    const link = screen.getByRole('link', { name: new RegExp(account.name) });
    expect(link).toHaveAttribute('href', '/super-admin/accounts/' + account.id + '/account');
    expect(link).toHaveTextContent(account.id);
    expect(link).toHaveTextContent('@' + account.handle);
    expect(link).toHaveTextContent('Business');
  }
  expect(await screen.findByText('Status unavailable')).toBeVisible();
  expect(screen.getByRole('link', { name: /River Club/ })).toHaveTextContent('Active');
  expect(screen.queryByText('Deleted')).toBeNull();
  expect(screen.getByText('Sign in')).toBeVisible();
  expect(requests.filter(r => r.route === '/lookup').map(r => r.json)).toEqual([{ query: alex.id }]);
  expect(requests.find(r => r.route === userPath + '/activity')?.json).toEqual({ event: 'sign_in' });
  expect(screen.queryByRole('button', { name: /Connect|Disconnect|Replace|Revoke/ })).toBeNull();
});

it('copies the login ID and links to tickets without a content shortcut', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  openApp(userPath, { [userPath + '/activity']: { ...alex.activity, items: [], coverage: 'partial' } });
  expect(await screen.findByRole('heading', { name: 'Access & Security' })).toBeVisible();
  expect(screen.getByText(alex.email)).toBeVisible();
  expect(screen.getByText('Active sessions').nextElementSibling).toHaveTextContent('2');
  expect(screen.getByRole('link', { name: /tickets/i })).toHaveAttribute('href', '/super-admin' + userPath + '/messages');
  expect(screen.queryByText('View content')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Copy user ID' }));
  expect(writeText).toHaveBeenCalledWith(alex.id);
  expect(await screen.findByText('User ID copied')).toBeVisible();
  expect(await screen.findByText(/Other activity may be missing/)).toBeVisible();
});

it('keeps a previous link outside the current membership count', async () => {
  openApp(userPath, { [userPath]: { ...alex, accounts: [], formerAccounts: [river] } });
  expect(await screen.findByRole('heading', { name: 'Managed accounts (0)' })).toBeVisible();
  expect(screen.getByText('No linked account')).toBeVisible();
  expect(screen.getByText('Previous links · No access').parentElement).toHaveTextContent(river.id);
  expect(screen.queryByText(/Ownership needs review/)).toBeNull();
});

it('keeps earlier status matches when loading another page of linked accounts', async () => {
  openApp(userPath, {
    [userPath]: { ...alex, accounts: [river, candidate] },
    '/lookup': ({ accountCursor }: { accountCursor?: string }) => ({ ...lookup,
      accounts: accountCursor === '25' ? group([{ ...candidate, status: 'suspended' }]) : { ...group([river]), next: '25' } }),
    [userPath + '/activity']: alex.activity,
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Load more account statuses' }));
  expect(await screen.findByText('Suspended')).toBeVisible();
  expect(screen.getByRole('link', { name: /River Club/ })).toHaveTextContent('Active');
  expect(screen.queryByText('Load more account statuses')).toBeNull();
});
