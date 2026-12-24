import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, river, session } from '../../src/admin/__tests__/records';

const origin = 'https://admin.example.invalid';
const dist = fileURLToPath(new URL('../../dist/super-admin/', import.meta.url));
const username = 'explorers-earth-official';
const previewId = 'a9cb2d39-633c-49e9-8f28-2ce262a9170a';
const publicationId = 'a9cb2d39-633c-49e9-8f28-2ce262a9170b';
const draftId = 'a9cb2d39-633c-49e9-8f28-2ce262a9170c';

test('founder confirms the designated publication and reconciles the same request after an interrupted reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const current = { ...session, environment: 'production', capabilities: ['records', 'audit', 'seedPilot'] };
  const headers = { 'X-Admin-Session': current.sessionId, 'X-Admin-Generation': current.generation };
  let requestKey: string | undefined;
  await page.route(origin + '/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/^\/super-admin\/assets\/[A-Za-z0-9._-]+$/.test(path)) {
      return route.fulfill({ path: join(dist, path.slice('/super-admin/'.length)) });
    }
    if (path === '/super-admin/seeding/pilot' && route.request().isNavigationRequest()) {
      return route.fulfill({ path: join(dist, 'index.html') });
    }
    if (path.endsWith('/admin/session') || path.endsWith('/admin/activity')) return route.fulfill({ json: current, headers });
    if (path.endsWith('/admin/access')) return route.fulfill({ json: access, headers });
    if (path.endsWith('/seed-pilot/preview')) {
      const input = route.request().postDataJSON();
      expect(input).toMatchObject({ operation: 'publish', requestKey: expect.any(String) });
      requestKey = input.requestKey;
      return route.fulfill({ json: { previewId, operation: 'publish', username, displayName: 'Explorers',
        expiresAt: new Date(Date.now() + 60_000).toISOString(), accountType: 'business', bio: 'Official profile',
        source: 'https://www.instagram.com/explorers.earth.official/', attribution: 'Official Instagram', publicationId: null }, headers });
    }
    if (path.endsWith('/seed-pilot/commit')) {
      expect(route.request().postDataJSON()).toEqual({ requestKey, previewId, confirmation: username, rightsConfirmed: true });
      return route.abort('connectionreset');
    }
    if (path.endsWith('/seed-pilot/receipt')) {
      expect(route.request().postDataJSON()).toEqual({ requestKey });
      return route.fulfill({ json: { requestKey, operation: 'publish', publicationId, accountId: river.id, draftId,
        revision: 1, username, rightsConfirmed: true }, headers });
    }
    return route.abort();
  });
  await page.goto(origin + '/super-admin/seeding/pilot');
  await expect(page.getByRole('heading', { name: 'Founder seed pilot' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview publication' }).click();
  const publish = page.getByRole('button', { name: 'Publish profile' });
  await expect(publish).toBeDisabled();
  await page.getByRole('checkbox', { name: /permission to publish/ }).check();
  await page.getByRole('textbox', { name: 'Type ' + username + ' to confirm' }).fill(username);
  await publish.click();
  await expect(page.getByRole('alert')).toContainText('outcome is unconfirmed');
  await page.getByRole('button', { name: 'Check receipt' }).click();
  await expect(page.getByRole('heading', { name: 'Profile published' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View public profile' })).toHaveAttribute('href', '/' + username);
  await expect(page.getByRole('link', { name: 'View admin profile' })).toHaveAttribute('href', '/super-admin/accounts/' + river.id);
});
