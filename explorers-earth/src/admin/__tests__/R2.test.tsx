import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { alex, openApp, river } from './fixtures';
afterEach(() => vi.unstubAllGlobals());
it('keeps six account tabs and opens the login as a separate record', async () => {
  openApp('/accounts/' + river.id);
  expect(await screen.findByText(river.bio!)).toBeVisible();
  expect([...screen.getByRole('navigation', { name: 'Account sections' }).children].map(e => e.textContent))
    .toEqual(['Overview', 'Content', 'Links & QR', 'Account', 'Messages', 'Activity']);
  expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).toHaveTextContent(/Users & accounts.*Accounts.*River Club/);
  fireEvent.click(screen.getByRole('link', { name: /Alex Rivera/ }));
  expect(await screen.findByRole('heading', { name: 'Alex Rivera' })).toBeVisible();
  expect(location.pathname).toBe('/super-admin/users/' + alex.id);
});
it('labels a single matching item and keeps restricted totals separate', async () => {
  openApp('/content');
  await screen.findByText('Swimming holes');
  expect(screen.getByText('1 result')).toBeVisible();
  expect(screen.getByText(/1 restricted/)).toBeVisible();
});
it('displays sanitized audit evidence and filters server-side', async () => {
  const { requests } = openApp('/audit', { '/audit': river.activity });
  expect(await screen.findByText(/Profile saved/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Access history' }));
  await screen.findByText(/Profile saved/i);
  expect(requests.filter(r => r.route === '/audit').at(-1)?.json).toEqual({ filter: 'access' });
});
