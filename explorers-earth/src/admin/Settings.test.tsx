import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { openApp, session, status } from './__tests__/fixtures';

const enabled = { ...session, capabilities: [...session.capabilities, 'seeding'] };
const thresholds = { people: 2, places: 3, apps: 3, products: 3 };
const workspace = { opportunities: [], locations: [], runs: [], clients: [], thresholds, paused: false, version: 4 };

afterEach(() => vi.unstubAllGlobals());

it('explains what pausing seeding stops and what remains available', async () => {
  let paused = false;
  let version = workspace.version;
  let lastPauseChange: object | null = null;
  const { requests } = openApp('/settings/seeding', {
    '/session': enabled,
    '/seeding': () => ({ ...workspace, paused, version, lastPauseChange }),
    '/seeding/settings': (change: { paused: boolean; pauseReason: string }) => {
      paused = change.paused;
      lastPauseChange = { actor: 'Founder', at: '2026-12-16T08:00:00Z', paused, reason: change.pauseReason };
      version += 1;
      return { ok: true };
    },
  });

  const pause = await screen.findByRole('button', { name: 'Pause seeding' });
  expect(pause).toHaveAccessibleDescription(/pausing seeding blocks agent calls, approvals, and publishing/i);
  expect(pause).toHaveAccessibleDescription(/review.*request changes.*withdraw.*published test pages stay available/i);
  expect(screen.getByRole('link', { name: 'Open review queue' })).toHaveAttribute('href', '/super-admin/seeding');
  expect(pause).toHaveAccessibleDescription(/external agent schedules keep running/i);
  fireEvent.change(screen.getByLabelText('Reason for changing seeding'), { target: { value: 'maintenance' } });
  fireEvent.click(pause);
  await screen.findByText(/Paused by Founder.*Maintenance/);
  fireEvent.click(await screen.findByRole('button', { name: 'Resume seeding' }));
  await screen.findByRole('button', { name: 'Pause seeding' });

  expect(requests.filter(request => request.route === '/seeding/settings').map(request => request.json)).toEqual([
    { version: 4, paused: true, pauseReason: 'maintenance' },
    { version: 5, paused: false, pauseReason: 'operator_requested' },
  ]);
});

it('explains how recommendations count and saves the displayed threshold version', async () => {
  const { requests } = openApp('/settings/seeding', {
    '/session': enabled,
    '/seeding': workspace,
    '/seeding/settings': { ok: true },
  });
  const places = await screen.findByRole('spinbutton', { name: 'Places' });
  expect(places).toHaveValue(3);
  expect(places).toHaveAccessibleDescription(/eligible public accounts.*instagram identity.*google place id.*canonical app.*catalog product/i);
  expect(places).toHaveAccessibleDescription(/seeded accounts.*each business branch counts separately/i);
  fireEvent.change(places, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
  await screen.findByText('Settings updated.');

  expect(requests.find(request => request.route === '/seeding/settings')?.json).toEqual({
    version: 4,
    thresholds: { ...thresholds, places: 5 },
  });
});

it('revokes an active client using the displayed settings version', async () => {
  const client = { id: 'active-client', enabled: true, revoked: false, scopes: ['seed:read'], lastActivity: null };
  let revoked = false;
  const { requests } = openApp('/settings/seeding', {
    '/session': enabled,
    '/seeding': () => ({ ...workspace, clients: [{ ...client, revoked, enabled: !revoked }] }),
    '/seeding/settings': () => {
      revoked = true;
      return { ok: true };
    },
  });

  fireEvent.click(await screen.findByRole('button', { name: 'Revoke access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm revocation' }));
  expect(await screen.findByText('Revoked')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Revoke access' })).toBeNull();
  expect(requests.find(request => request.route === '/seeding/settings')?.json).toEqual({
    version: 4,
    revokeClientId: client.id,
  });
});

it('asks for a refresh after a stale threshold save', async () => {
  openApp('/settings/seeding', {
    '/session': enabled,
    '/seeding': workspace,
    '/seeding/settings': status(409),
  });
  const places = await screen.findByRole('spinbutton', { name: 'Places' });
  fireEvent.change(places, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));

  await screen.findByText('Could not confirm the change. Refresh before retrying.');
  expect(screen.queryByText('Settings updated.')).toBeNull();
});

it('shows Seeding MCP in Integrations for a synthetic test workspace', async () => {
  const { requests } = openApp('/settings/seeding', { '/session': enabled, '/seeding': workspace });
  fireEvent.click(await screen.findByRole('link', { name: 'Integrations' }));

  expect(await screen.findByRole('heading', { name: 'Seeding MCP' })).toBeVisible();
  expect(screen.getByText('Synthetic test only')).toBeVisible();
  expect(screen.getByText(/external connections are unavailable/i)).toBeVisible();
  expect(requests.some(request => request.route === '/access')).toBe(false);
});

it.each([session, { ...enabled, environment: 'production' }])(
  'shows Seeding MCP as unavailable outside the granted test workspace',
  async auth => {
    const { requests } = openApp('/settings/integrations', { '/session': auth });
    await screen.findByRole('heading', { name: 'Seeding MCP' });

    expect(screen.getByText('Unavailable')).toBeVisible();
    expect(requests.some(request => request.route === '/access' || request.route.startsWith('/seeding'))).toBe(false);
  },
);
