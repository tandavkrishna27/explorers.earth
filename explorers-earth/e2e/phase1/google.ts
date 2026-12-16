import type { Locator, Page } from '@playwright/test';
import { base, expect, origin } from './fixtures';

// Simulate Google's redirect locally. Browser requests to the real sign-in,
// callback, session, viewer and publisher endpoints still go through the proxy.
export async function signIn(page: Page, trigger: Locator, code: string | undefined, destination: string, cancel = false, duringRedirect?:()=>Promise<void>) {
  if (!code) throw Error('Missing owned Google scenario');
  await page.route(url => url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth', async route => {
    const url = new URL(route.request().url());
    const state = url.searchParams.get('state');
    const callback = origin + '/api/auth/callback/google';
    if (!route.request().isNavigationRequest() || !state || url.searchParams.get('redirect_uri') !== callback)
      return route.abort();
    const query = new URLSearchParams({state});
    if (cancel) query.set('error', 'access_denied');
    else query.set('code', code);
    await duringRedirect?.();
    await route.fulfill({status: 302, headers: {location: callback + '?' + query}, body: ''});
  }, {times: 1});
  const start = page.waitForRequest(origin + '/api/auth/sign-in/social');
  const callback = page.waitForResponse(url => new URL(url.url()).pathname === '/api/auth/callback/google');
  await trigger.click();
  expect((await start).postDataJSON()).toEqual({
    provider: 'google', callbackURL: '/google-auth/callback', errorCallbackURL: '/google-auth/callback',
  });
  expect((await callback).status()).toBe(302);
  await expect(page).toHaveURL(destination);
  expect(await page.evaluate(() => sessionStorage.getItem('explorers-return-intent'))).toBeNull();
}

export async function checkViewer(page: Page, loginId: string | null) {
  expect(loginId).toBeTruthy();
  const viewer = await page.request.get(base + '/viewer');
  expect(viewer.status()).toBe(200);
  expect(viewer.headers()['cache-control']).toContain('no-store');
  expect(await viewer.json()).toEqual({loginId, publisherId: null, state: 'viewer'});
  const legacy = await page.request.get(base + '/me');
  expect(legacy.status()).toBe(409);
  expect((await legacy.json()).error.code).toBe('PUBLISHER_REQUIRED');
}
