import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { alex, group, lookup, openApp, river } from './fixtures';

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
