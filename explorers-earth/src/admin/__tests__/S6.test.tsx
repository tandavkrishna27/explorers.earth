import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { at, group, list, openApp, river, session, status } from './fixtures';

afterEach(() => vi.unstubAllGlobals());

const accountPath = '/accounts/' + river.id;
const itemPath = accountPath + '/content/list/' + list.id;
const held = {
  id: 'abc01234-abcd-4abc-a123-abc012345689', type: 'list', targetId: list.id, account: list.owner,
  category: 'places', available: true, imposedAt: '2026-12-02T05:00:00Z', reviewDueAt: '2026-12-09T05:00:00Z',
  due: true, version: '72',
};
const cursorKey = 'abc01234-abcd-4abc-a123-abc012345689.72';
const profile = {
  ...held, id: 'abc01234-abcd-4abc-a123-abc012345690', type: 'profile', targetId: river.id,
  category: null, due: false, reviewDueAt: '2026-12-18T05:00:00Z',
};
const metrics = {
  '/session': { ...session, capabilities: ['records', 'privateInspection', 'analytics', 'operations'] },
  '/today': { dueHolds: 1, issues: [], decisions: [], asOf: at },
};

it('opens the due set from Today without reading held content, then follows the exact item through inspection', async () => {
  const { requests } = openApp('/', {
    ...metrics, '/holds/query': group([held]),
    '/content/query': ({ inspectionId }: { inspectionId?: string }) => inspectionId
      ? { ...group([list]), restrictedCount: 0 } : { ...group([]), restrictedCount: 1 },
    '/content/detail': { ...list, held: true, details: {}, parents: [] },
    '/inspections': { id: 'private-reading', accountId: river.id, purpose: 'moderation', expiresAt: session.idleExpiresAt },
    '/inspections/close': status(204),
  });
  fireEvent.click(await screen.findByRole('link', { name: /Due restrictions/ }));
  const link = await screen.findByRole('link', { name: /List.*River Club/ });
  expect(link).toHaveTextContent('@river');
  expect(link).toHaveTextContent(/9 Dec 2026.*05:00 UTC/);
  expect(link).toHaveAttribute('href', '/super-admin' + itemPath);
  expect(requests.find(r => r.route === '/holds/query')?.json).toEqual({ status: 'due' });
  expect(requests.some(r => r.route.startsWith('/content'))).toBe(false);
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { name: 'Restriction details' })).toBeVisible();
  expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json)
    .toEqual({ status: 'active', accountId: river.id, type: 'list', targetId: list.id });
  expect(requests.some(r => r.route === '/content/detail' || r.route === '/inspections')).toBe(false);
  expect(screen.queryByText(list.title)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'moderation' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  expect(await screen.findByRole('heading', { name: list.title })).toBeVisible();
  expect(requests.find(r => r.route === '/content/detail')?.json)
    .toEqual({ accountId: river.id, id: list.id, type: 'list', version: '1', inspectionId: 'private-reading' });
  expect(requests.filter(r => r.route === '/holds/query').every(r => !('inspectionId' in r.json))).toBe(true);
  fireEvent.click(screen.getByRole('link', { name: 'Back to reviews' }));
  expect(await screen.findByRole('link', { name: /List.*River Club/ })).toHaveFocus();
  expect(location.search).toBe('?reviews=due');
  expect(screen.queryByText(list.title)).toBeNull();
  await waitFor(() => expect(requests.some(r => r.route === '/inspections/close')).toBe(true));
});

it('links active restrictions to the profile and narrows the full queue to the selected account', async () => {
  const { requests } = openApp('/analytics/inbox', {
    ...metrics, '/analytics': { current: {}, activeHolds: 1, asOf: at }, '/holds/query': group([profile]),
  });
  fireEvent.click(await screen.findByRole('link', { name: /Active restrictions/ }));
  fireEvent.click(await screen.findByRole('link', { name: /Profile.*River Club/ }));
  expect(location.pathname).toBe('/super-admin' + accountPath);
  const scope = await screen.findByRole('link', { name: 'View account restrictions' });
  expect(screen.getByText(/18 Dec 2026.*05:00 UTC/)).toBeVisible();
  fireEvent.click(scope);
  await screen.findByRole('link', { name: /Profile.*River Club/ });
  expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json).toEqual({ status: 'active', accountId: river.id });
  fireEvent.click(screen.getByRole('link', { name: 'Due for review' }));
  await waitFor(() => expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json)
    .toEqual({ status: 'due', accountId: river.id }));
  fireEvent.click(screen.getByRole('link', { name: 'All accounts' }));
  await waitFor(() => expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json).toEqual({ status: 'due' }));
});

it('does not offer record navigation when the workspace only has report permissions', async () => {
  openApp('/', { ...metrics, '/session': { ...session, capabilities: ['analytics', 'operations'] } });
  expect(await screen.findByText('Due restrictions')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Due restrictions/ })).toBeNull();
});

it('keeps cursors in memory, resets them on a type change and never links unavailable records', async () => {
  const { requests } = openApp('/content', {
    '/holds/query': ({ cursor, type }: { cursor?: string; type?: string }) =>
      type ? group([]) : cursor ? group([{ ...profile, available: false, account: null }])
        : { ...group([held]), total: 2, next: cursorKey },
  });
  fireEvent.click(await screen.findByRole('link', { name: 'Due for review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Account unavailable')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Profile.*unavailable/i })).toBeNull();
  expect(document.body.textContent).not.toContain(profile.id);
  expect(location.href + JSON.stringify(history.state)).not.toContain(held.id);
  expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json).toEqual({ status: 'due', cursor: cursorKey });
  fireEvent.change(screen.getByLabelText('Restriction type'), { target: { value: 'guide' } });
  expect(await screen.findByText('No restrictions due for review.')).toBeVisible();
  expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json).toEqual({ status: 'due', type: 'guide' });
  expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Content library' }));
  expect(await screen.findByText(list.title)).toBeVisible();
});

it('distinguishes failed reads from an empty set and removes released holds on refresh', async () => {
  let result: unknown = status(503);
  openApp('/content?reviews=due', { '/holds/query': () => result });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByText('No restrictions due for review.')).toBeNull();
  result = group([held]);
  fireEvent.click(retry);
  await screen.findByRole('link', { name: /List.*River Club/ });
  result = group([]);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('No restrictions due for review.')).toBeVisible();
  expect(screen.queryByRole('link', { name: /List.*River Club/ })).toBeNull();
});

it('starts again at the first page when the previous review cursor is stale', async () => {
  const { requests } = openApp('/content?reviews=due', {
    '/holds/query': ({ cursor }: { cursor?: string }) => cursor
      ? status(409) : { ...group([held]), total: 2, next: cursorKey },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(requests.filter(r => r.route === '/holds/query').at(-1)?.json).toEqual({ status: 'due' }));
  expect(await screen.findByRole('link', { name: /List.*River Club/ })).toBeVisible();
});

it('returns focus to the chosen restriction if more than one refers to a single target', async () => {
  openApp('/content?reviews=due', {
    '/holds/query': group([held, { ...held, id: profile.id, reviewDueAt: '2026-12-10T05:00:00Z' }]),
    '/content/query': { ...group([]), restrictedCount: 1 },
  });
  fireEvent.click((await screen.findAllByRole('link', { name: /List.*River Club/ }))[0]);
  fireEvent.click(await screen.findByRole('link', { name: 'Back to reviews' }));
  const rows = await screen.findAllByRole('link', { name: /List.*River Club/ });
  expect(rows[0]).toHaveFocus();
  expect(rows[1]).not.toHaveFocus();
});

it('explains the library visibility limit and links the chosen kind to restriction reviews', async () => {
  openApp('/content?held=true&type=list', { '/content/query': { ...group([]), restrictedCount: null } });
  expect(await screen.findByRole('link', { name: 'View matching restrictions' }))
    .toHaveAttribute('href', '/super-admin/content?reviews=active&type=list');
});

it('does not direct a records-only user to a missing inspection control', async () => {
  openApp(itemPath, {
    '/session': { ...session, capabilities: ['records'] }, '/holds/query': group([held]),
    '/content/query': { ...group([]), restrictedCount: 1 },
  });
  await screen.findByRole('heading', { name: 'Saved content unavailable' });
  expect(screen.queryByRole('button', { name: 'Inspect as founder' })).toBeNull();
  expect(screen.queryByText(/open an inspection/i)).toBeNull();
  expect(screen.getByText(/Private inspection is unavailable/i)).toBeVisible();
});
