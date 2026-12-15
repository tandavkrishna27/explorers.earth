import { screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { at, openApp, river } from './fixtures';
afterEach(() => vi.unstubAllGlobals());
const guest = {
  observedAt: at, guestVisible: false, url: null, qrUrl: null, eligibleParents: [],
  checks: [{ key: 'publication', result: 'blocked' }], preview: null,
};
it('never offers a QR or link for a blocked destination', async () => {
  openApp('/accounts/' + river.id + '/links', { '/public-view': guest });
  expect(await screen.findByText('Publication')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Download QR/ })).toBeNull();
});
it('shows the canonical guest address and safe projection without a public fetch', async () => {
  const { requests } = openApp('/accounts/' + river.id + '/links', { '/public-view': {
    ...guest, guestVisible: true, checks: [], url: 'https://explorers.earth/river', qrUrl: 'https://explorers.earth/river?utm_source=qr',
    preview: { title: 'Guest view', description: 'Public club page' },
  } });
  expect(await screen.findByText('Public club page')).toBeVisible();
  expect(screen.getByText('https://explorers.earth/river')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
  expect(requests.map(r => r.route)).toContain('/public-view');
});
