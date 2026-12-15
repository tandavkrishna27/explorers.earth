import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { access, openApp, river, session, status } from './fixtures';

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it('posts a normalized record path to the dedicated founder flow without leaking search input', async () => {
  const { requests } = openApp('/accounts/' + river.id + '?q=private#target', { '/session': status(401) });
  const form = (await screen.findByRole('button', { name: 'Continue with Google' })).closest('form')!;
  expect(form).toHaveAttribute('method', 'post');
  expect(form).toHaveAttribute('action', '/api/explorers/v1/admin/auth/start');
  expect(new FormData(form).get('returnPath')).toBe('/super-admin/accounts/' + river.id);
  expect(requests.map(r => r.route)).toEqual(['/session']);
  expect(screen.queryByRole('navigation')).toBeNull();
});
it.each(['/users', '/users/' + river.id, '/operations'])('restores a supported deep link after login from %s', async path => {
  openApp(path + '?unsafe=personal', { '/session': status(401) });
  const form = (await screen.findByRole('button', { name: 'Continue with Google' })).closest('form')!;
  expect(new FormData(form).get('returnPath')).toBe('/super-admin' + path);
});
it('reports cancelled verification inside a still-valid session without opening private content', async () => {
  const { requests } = openApp('/?entry=denied');
  await screen.findByRole('button', { name: 'Founder menu' });
  expect(screen.getByText(/Google verification did not finish/)).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Dismiss' }));
  expect(screen.queryByText(/Google verification did not finish/)).toBeNull();
  expect(location.search).toBe('');
  expect(requests.some(r => r.route.startsWith('/inspections'))).toBe(false);
});
it('keeps denial private and rejects unrecognized redirects', async () => {
  openApp('/accounts/unknown?returnPath=https://invalid.test', { '/session': status(403) });
  const form = (await screen.findByRole('button', { name: 'Try another account' })).closest('form')!;
  expect(new FormData(form).get('returnPath')).toBe('/super-admin');
  expect(screen.queryByText(access.email)).toBeNull();
});
it('shows only the authorized email, current device first, then confirms revocation', async () => {
  let revoked = false;
  const { requests } = openApp('/settings', {
    '/access': () => revoked ? { ...access, sessions: [access.sessions[1]] } : access,
    '/sessions/revoke': () => { revoked = true; return status(204); },
  });
  expect(await screen.findByText(access.email)).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Sessions' }));
  const current = await screen.findByText(/Edge/);
  expect(current.compareDocumentPosition(screen.getByText(/Safari/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'End session' }));
  expect(revoked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(screen.queryByText(/Safari/)).toBeNull());
  const revoke = requests.find(r => r.route === '/sessions/revoke')!;
  expect(revoke.json).toEqual({ sessionId: 'other' });
  const headers = new Headers(revoke.init.headers);
  expect(headers.get('X-Admin-Generation')).toBe('g1');
  expect(headers.get('X-Admin-Session')).toBe('session-a');
  expect(headers.get('X-Admin-CSRF')).toBe('csrf-a');
  expect(revoke.init.cache).toBe('no-store');
});
it('cannot render a late record after another tab locks', async () => {
  let resolve!: (response: unknown) => void;
  const late = new Promise(done => { resolve = done; });
  let active = true;
  const { requests } = openApp('/settings', { '/access': () => late, '/session': () => active ? session : status(401) });
  await waitFor(() => expect(requests.some(r => r.route === '/access')).toBe(true));
  active = false;
  fireEvent(window, new StorageEvent('storage', { key: 'ee.admin.lock', newValue: 'pending' }));
  await act(async () => { resolve(access); });
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(screen.queryByText(access.email)).toBeNull();
  expect(requests.find(r => r.route === '/access')?.init.signal?.aborted).toBe(true);
});
it('keeps a lost logout locked across reload and reconciles before another login', async () => {
  const first = openApp('/settings', { '/logout': status(503) });
  await screen.findByText(access.email);
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible();
  expect(screen.queryByText(access.email)).toBeNull();
  expect(localStorage.getItem('ee.admin.lock')).toBeTruthy();
  first.unmount();
  const second = openApp('/settings', { '/logout': status(204) });
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(second.requests.map(r => r.route)).toEqual(['/session', '/logout']);
  expect(localStorage.getItem('ee.admin.lock')).toBeNull();
});
it('retries server logout on focus and Retry when storage cannot persist the lock', async () => {
  let confirmed = false;
  const { requests } = openApp('/settings', { '/logout': () => status(confirmed ? 204 : 503) });
  await screen.findByText(access.email);
  const writes = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Quota exhausted', 'QuotaExceededError');
  });
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(await screen.findByText('Workspace locked')).toBeVisible();
    expect(writes).toHaveBeenCalledWith('ee.admin.lock', expect.any(String));
    expect(requests.filter(r => r.route === '/logout')).toHaveLength(1);
    expect(localStorage.getItem('ee.admin.lock')).toBeNull();
    fireEvent.focus(window);
    expect(await screen.findByText('Workspace locked')).toBeVisible();
    expect(requests.filter(r => r.route === '/logout')).toHaveLength(2);
    expect(screen.queryByText(access.email)).toBeNull();
    confirmed = true;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
    expect(requests.filter(r => r.route === '/logout')).toHaveLength(3);
    expect(requests.filter(r => r.route === '/access')).toHaveLength(1);
  } finally {
    writes.mockRestore();
  }
});
it('drops a reply stamped for another session generation before rendering the founder identity', async () => {
  openApp('/settings', {
    '/access': Response.json(access, { headers: { 'X-Admin-Session': 'session-a', 'X-Admin-Generation': 'g2' } }),
  });
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(screen.queryByText(access.email)).toBeNull();
});
it('drops an existing private view on a server-side proof rejection', async () => {
  let valid = true;
  openApp('/settings', {
    '/access': () => valid ? access : Response.json({ code: 'DENIED' }, { status: 403 }),
  });
  await screen.findByText(access.email);
  valid = false;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(screen.queryByText(access.email)).toBeNull();
});
it('closes a pending inspection dialog on expiry, even while the browser is inactive', async () => {
  vi.useFakeTimers();
  try {
    openApp('/accounts/' + river.id, { '/session': { ...session, idleExpiresAt: new Date(Date.now() + 4000).toISOString() } });
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole('button', { name: 'Inspect as founder' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(4001));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(river.bio!)).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
it('never reinstalls an expired session when lock reports it has already ended', async () => {
  const { requests } = openApp('/settings', { '/logout': status(401) });
  await screen.findByText(access.email);
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
  await waitFor(() => expect(requests.some(r => r.route === '/logout')).toBe(true));
  await waitFor(() => expect(localStorage.getItem('ee.admin.lock')).toBeNull());
  expect(screen.queryByText(access.email)).toBeNull();
  expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});
it('rejects protected data with no response authorization stamps', async () => {
  const { requests } = openApp('/settings', { '/access': Response.json(access) });
  await waitFor(() => expect(requests.some(r => r.route === '/access')).toBe(true));
  expect(screen.queryByText(access.email)).toBeNull();
  expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});
it('checks the session again on focus without polling to extend idle time', async () => {
  let active = true;
  const { requests } = openApp('/settings', { '/session': () => active ? session : status(401) });
  await screen.findByText(access.email);
  active = false;
  fireEvent.focus(window);
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(requests.some(r => r.route === '/activity')).toBe(false);
});
