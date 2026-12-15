import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { access, group, list, lookup, session, openApp, river, status } from './fixtures';
afterEach(() => vi.unstubAllGlobals());
it('requires explicit inspection, scopes private content and clears it on close', async () => {
  const { requests } = openApp('/accounts/' + river.id + '/content', {
    '/inspections': { id: 'private-scope', purpose: 'support', accountId: river.id, expiresAt: new Date(Date.now() + 60000).toISOString() },
    '/content/query': (input: { inspectionId?: string }) => input.inspectionId === 'private-scope'
      ? { ...group([{ ...list, title: 'Private note', guestVisible: false }]), restrictedCount: 0 } : lookup.content,
    '/inspections/close': status(204),
  });
  expect(await screen.findByText('Swimming holes')).toBeVisible();
  expect(screen.queryByText('Private note')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  expect(await screen.findByText('Private note')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'End inspection' }));
  expect(screen.queryByText('Private note')).toBeNull();
  await waitFor(() => expect(requests.some(r => r.route === '/inspections/close' && r.json.inspectionId === 'private-scope')).toBe(true));
});
it('loads private media only on request and drops the object URL at inspection close', async () => {
  const create = vi.fn(() => 'blob:inspected');
  const revoke = vi.fn();
  class TestURL extends URL {
    static readonly createObjectURL = create;
    static readonly revokeObjectURL = revoke;
  }
  vi.stubGlobal('URL', TestURL);
  const { requests } = openApp('/accounts/' + river.id, {
    '/inspections': { id: 'scope-a', purpose: 'support', accountId: river.id, expiresAt: new Date(Date.now() + 60000).toISOString() },
    '/inspections/profile': { media: [{ id: 'portrait', slot: 'profile' }] },
    '/inspections/media': new Response(new Uint8Array([123]), { headers: { 'Content-Type': 'image/png',
      'X-Admin-Session': session.sessionId, 'X-Admin-Generation': session.generation } }),
    '/inspections/close': status(204),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  const view = await screen.findByRole('button', { name: 'View image' });
  expect(requests.some(r => r.route === '/inspections/media')).toBe(false);
  fireEvent.click(view);
  expect(await screen.findByRole('img', { name: 'Saved media' })).toHaveAttribute('src', 'blob:inspected');
  expect(requests.find(r => r.route === '/inspections/media')?.json).toEqual({ inspectionId: 'scope-a', mediaId: 'portrait' });
  fireEvent.click(screen.getByRole('button', { name: 'End inspection' }));
  expect(revoke).toHaveBeenCalledWith('blob:inspected');
  expect(screen.queryByRole('img', { name: 'Saved media' })).toBeNull();
  await waitFor(() => expect(requests.find(r => r.route === '/inspections/close')?.json).toEqual({ inspectionId: 'scope-a' }));
});
it('clears an open inspection when revalidation removes that permission', async () => {
  let allowed = true;
  const { requests } = openApp('/accounts/' + river.id, {
    '/session': () => allowed ? session : { ...session, capabilities: ['records'] },
    '/inspections': { id: 'scope-a', purpose: 'support', accountId: river.id, expiresAt: new Date(Date.now() + 60000).toISOString() },
    '/inspections/profile': { privateEmail: access.email },
    '/inspections/close': status(204),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  expect(await screen.findByText(access.email)).toBeVisible();
  allowed = false;
  fireEvent.focus(window);
  await waitFor(() => expect(requests.filter(r => r.route === '/session')).toHaveLength(2));
  await waitFor(() => expect(screen.queryByText(access.email)).toBeNull());
  expect(screen.queryByRole('button', { name: 'End inspection' })).toBeNull();
});
it('ends active inspection if a protected read requires verification again', async () => {
  openApp('/accounts/' + river.id, {
    '/inspections': { id: 'private-scope', purpose: 'support', accountId: river.id, expiresAt: new Date(Date.now() + 60000).toISOString() },
    '/inspections/profile': Response.json({ code: 'verification_required' }, { status: 403 }),
    '/inspections/close': status(204),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('button', { name: 'End inspection' })).toBeNull();
});
it('offers action-bound verification without opening content on denial', async () => {
  const { requests } = openApp('/accounts/' + river.id, { '/inspections': Response.json({ code: 'verification_required' }, { status: 403 }) });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'diagnosis' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  const form = (await screen.findByRole('button', { name: 'Verify with Google' })).closest('form')!;
  expect(form).toHaveAttribute('action', '/api/explorers/v1/admin/auth/inspection');
  expect(new FormData(form).get('purpose')).toBe('diagnosis');
  expect(requests.some(r => r.route === '/inspections/profile')).toBe(false);
});
