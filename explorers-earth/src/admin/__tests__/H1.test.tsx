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
  expect(requests.some(r => r.init.method === 'POST')).toBe(false);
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
it('uses lifecycle values from the account records', async () => {
  openApp('/accounts');
  const options = within(await screen.findByLabelText('Lifecycle')).getAllByRole('option', { hidden: true });
  expect(options.map(o => o.getAttribute('value'))).toEqual(['', 'active', 'suspended', 'pending_deletion', 'deleted']);
});
