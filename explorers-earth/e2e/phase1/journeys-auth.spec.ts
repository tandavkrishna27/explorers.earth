import type { Locator, Page } from '@playwright/test';
import { base, command, expect, origin, test } from './fixtures';

const profile = 'profile return, visitor menu and sign out';
const dashboard = 'dashboard return and cancelled sign-in';
const history = 'owner history and account change after logout';
const unbound = { publishers: 2, memberships: 0, samples: 0, publisher: null };

// Simulate Google's redirect locally. Browser requests to the real sign-in,
// callback, session, viewer and publisher endpoints still go through the proxy.
async function signIn(page: Page, trigger: Locator, code: string | undefined, destination: string, cancel = false) {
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

async function checkViewer(page: Page, loginId: string | null) {
  expect(loginId).toBeTruthy();
  const viewer = await page.request.get(base + '/viewer');
  expect(viewer.status()).toBe(200);
  expect(viewer.headers()['cache-control']).toContain('no-store');
  expect(await viewer.json()).toEqual({loginId, publisherId: null, state: 'viewer'});
  const legacy = await page.request.get(base + '/me');
  expect(legacy.status()).toBe(409);
  expect((await legacy.json()).error.code).toBe('PUBLISHER_REQUIRED');
}

async function signOut(page: Page) {
  const ended = page.waitForResponse(origin + '/api/auth/sign-out');
  await page.getByRole('button', {name: 'Sign out', exact: true}).click();
  expect((await ended).status()).toBe(200);
  await expect(page).toHaveURL('/login');
  for (const path of ['/viewer','/me']) expect((await page.request.get(base + path)).status()).toBe(401);
}

test('[A01] ' + profile, async ({session, accounts, snapshot}) => {
  const ctx = await session('guest');
  const page = await ctx.newPage();
  const path = '/' + accounts.owner.handle;
  const qr = path + '?utm_source=qr_code_scan&utm_medium=qr_code';
  const header = page.getByTestId('public-profile-header-metadata');
  const menu = page.getByRole('button', {name: 'Your account'});
  await page.goto(path);
  await expect(header).toContainText('Phase One');
  await expect(menu).toHaveCount(0);
  await page.goto(qr);
  await expect(header).toContainText('Phase One');
  await signIn(page, page.getByRole('button', {name: 'Sign in', exact: true}), accounts.callbackCode, qr);
  await expect(header).toContainText('Phase One');
  await menu.click();
  await expect(page.getByRole('link', {name: 'Dashboard'})).toHaveAttribute('href', '/home');
  await expect(page.getByRole('button', {name: 'Sign out'})).toBeVisible();
  const signedIn = await snapshot('A01', profile);
  expect(signedIn).toMatchObject({...unbound, sessions: 1});
  await checkViewer(page, signedIn.loginId);
  await page.goto('/' + accounts.other.handle);
  await expect(header).toContainText('Phase Two');
  await expect(header).not.toContainText('Phase One');
  await menu.click();
  await page.getByRole('link', {name: 'Dashboard'}).click();
  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('heading', {name: 'My dashboard'})).toBeVisible();
  await page.goBack();
  await expect(header).toContainText('Phase Two');
  await menu.click();
  await signOut(page);
  expect(await snapshot('A01', profile)).toEqual({...signedIn, sessions: 0});
});

test('[A01] ' + dashboard, async ({session, accounts, snapshot}) => {
  const page = await (await session('guest')).newPage();
  const google = page.getByRole('button', {name: /Google/});
  await page.goto('/home');
  await expect(page).toHaveURL('/login');
  await signIn(page, google, accounts.callbackCode, '/login?error=oauth_failed', true);
  expect(await snapshot('A01', dashboard)).toEqual({...unbound, loginId: null, sessions: 0});
  expect((await page.request.get(base + '/viewer')).status()).toBe(401);
  await page.goto('/home');
  await signIn(page, google, accounts.callbackCode, '/home');
  await expect(page.getByRole('heading', {name: 'My dashboard'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', {name: 'Start publishing'})).toBeVisible();
  const signedIn = await snapshot('A01', dashboard);
  await checkViewer(page, signedIn.loginId);
  expect(await snapshot('A01', dashboard)).toEqual({...unbound, loginId: signedIn.loginId, sessions: 1});
  await signOut(page);
});

test('[A01] ' + history, async ({session, accounts, snapshot}) => {
  const ctx = await session('owner');
  const title = 'Private jade notebook';
  const created = await command(ctx.request, 'post', '/collections', {
    category: 'apps', title, slug: 'jade-notebook', visibility: 'private', publicationState: 'draft',
  });
  expect(created.status()).toBe(201);
  const {collection} = await created.json();
  const path = '/recommendations/apps/' + collection.id;
  const oldTab = await ctx.newPage();
  const previous = await ctx.newPage();
  for (const tab of [oldTab, previous]) {
    await tab.goto(path);
    await expect(tab.locator('body')).toContainText(title);
  }
  await previous.goto('/' + accounts.other.handle);
  await expect(previous.getByTestId('public-profile-header-metadata')).toContainText('Phase Two');
  const logout = await ctx.newPage();
  await logout.goto('/' + accounts.other.handle);
  await logout.getByRole('button', {name: 'Your account'}).click();
  await signOut(logout);
  await previous.goBack();
  for (const tab of [oldTab, previous]) {
    await expect(tab).toHaveURL('/login');
    await expect(tab.locator('#dashboard-sidebar')).toHaveCount(0);
    expect(await tab.content()).not.toContain(title);
  }
  const revoked = await ctx.request.get(base + '/me', {headers: {Cookie: accounts.owner.cookie}});
  expect(revoked.status()).toBe(401);
  await logout.goto('/home');
  await signIn(logout, logout.getByRole('button', {name: /Google/}), accounts.callbackCode, '/home');
  await expect(logout.getByRole('heading', {name: 'My dashboard'})).toBeVisible();
  const changed = await snapshot('A01', history);
  expect(changed).toMatchObject({...unbound, sessions: 1});
  expect(changed.loginId).not.toBe(accounts.owner.userId);
  await checkViewer(logout, changed.loginId);
  await oldTab.goto(path);
  await expect(oldTab.getByRole('heading', {name: 'My dashboard'})).toBeVisible();
  expect(await oldTab.content()).not.toContain(title);
  const denied = await ctx.request.get(base + '/collections/' + collection.id);
  expect(denied.status()).toBe(401);
  expect(await denied.text()).not.toContain(title);
});

for (const type of ['Personal', 'Creator', 'Business']) {
  const variant = type + ' publication and type changes';
  test('[A02] ' + variant, async ({session, accounts, snapshot}) => {
    const page = await (await session('guest')).newPage();
    const guest = await (await session('guest')).newPage();
    const handle = 'journey' + type.toLowerCase();
    const name = 'Explorer ' + type;
    const publicPath = '/profiles/' + handle;
    await page.goto('/home');
    await signIn(page, page.getByRole('button', {name: /Google/}), accounts.callbackCode, '/home');
    const initial = await snapshot('A02', variant);
    await checkViewer(page, initial.loginId);
    expect(await snapshot('A02', variant)).toMatchObject({...unbound, sessions: 1});
    const receipt = page.waitForResponse(origin + base + '/publisher');
    await page.getByRole('button', {name: 'Start publishing'}).click();
    const response = await receipt;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({intent: 'publish'});
    expect(response.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    const {account} = await response.json();
    expect(account).toMatchObject({accountType: 'Personal', publicProfile: false, onboardingStatus: 'incomplete', handle: null});
    expect(account.categories).toHaveLength(8);
    expect(account.categories.every((row: {isPublic: boolean}) => row.isPublic === false)).toBe(true);
    const bound = {loginId: initial.loginId, sessions: 1, publishers: 3, memberships: 1};
    const identity = {id: account.id, handle: null, accountType: 'Personal', publicProfile: false};
    await expect(page).toHaveURL('/onboarding');
    await page.getByText('Not now', {exact: true}).click();
    await expect(page).toHaveURL('/home');
    await page.getByRole('button', {name: 'Dismiss setup reminder'}).click();
    await expect(page.getByRole('link', {name: 'Continue setup'})).toHaveCount(0);
    expect(await snapshot('A02', variant)).toEqual({...bound, samples: 0, publisher: identity});
    await page.getByRole('link', {name: 'Set up profile'}).click();
    await expect(page.getByRole('radio', {name: 'Personal', exact: true})).toBeChecked();
    await expect(page.getByRole('radio', {name: 'Private', exact: true})).toBeChecked();
    await page.locator('[name="accountName"]').fill(name);
    await page.locator('[name="username"]').fill(handle);
    await page.getByRole('radio', {name: type, exact: true}).check();
    const panel = page.locator('[data-profile-account-settings="account"]');
    const sidebar = page.locator('#dashboard-sidebar');
    const menu = sidebar.getByRole('button', {name: 'Account', exact: true});
    const changeAudience = 'Private · Change audience';
    async function openAccount() {
      await expect(page).toHaveURL('/settings');
      await panel.getByRole('button', {name: 'Account', exact: true}).click();
      await expect(page.getByPlaceholder('Enter your username')).toHaveValue(handle);
    }
    expect((await guest.request.get(base + publicPath)).status()).toBe(404);
    if (type === 'Personal') {
      await page.getByRole('button', {name: 'Save privately', exact: true}).click();
      await expect(page).toHaveURL('/home');
      expect(await snapshot('A02', variant)).toMatchObject({...bound, publisher: {...identity, handle}});
      const me = await page.request.get(base + '/me');
      expect(me.status()).toBe(200);
      expect((await me.json()).account).toMatchObject({...identity, handle, displayName: name, onboardingStatus: 'complete'});
      const hidden = await guest.request.get(base + publicPath, {maxRedirects: 0});
      expect(hidden.status()).toBe(404);
      expect(await hidden.text()).not.toContain(name);
      const homeAction = page.getByText(changeAudience, {exact: true});
      await expect(homeAction).toBeVisible();
      await expect(page.getByTitle('Share Profile')).toHaveCount(0);
      await homeAction.click();
      await expect(page).toHaveURL('/settings');
      await page.goto('/home');
      await menu.click();
      await expect(sidebar.getByText('View public profile', {exact: true})).toHaveCount(0);
      await sidebar.getByText(changeAudience, {exact: true}).click();
      await openAccount();
      await expect(panel.getByRole('radio', {name: 'Private', exact: true})).toBeChecked();
      await panel.getByRole('radio', {name: 'Public', exact: true}).check();
      await panel.getByRole('button', {name: /Save & Publish/i}).click();
    } else {
      await page.getByRole('radio', {name: 'Public', exact: true}).check();
      await page.getByRole('button', {name: 'Publish profile', exact: true}).click();
      await expect(page).toHaveURL('/home');
    }
    const published = {id: account.id, handle, publicProfile: true};
    async function verify(accountType: string) {
      await expect.poll(() => snapshot('A02', variant)).toMatchObject({...bound, publisher: {...published, accountType}});
      const me = await page.request.get(base + '/me');
      expect(me.status()).toBe(200);
      expect((await me.json()).account).toMatchObject({...published, accountType, displayName: name, onboardingStatus: 'complete'});
      const shell = await guest.request.get(base + publicPath, {maxRedirects: 0});
      expect(shell.status()).toBe(200);
      const profile = await shell.json();
      expect(profile).toMatchObject({username: handle, Account_Name: name, Account_Type: accountType});
      expect(profile).not.toHaveProperty('documentId');
      await guest.goto('/' + handle);
      await expect(guest.getByTestId('public-profile-header-metadata')).toContainText(name);
      await expect(guest).toHaveURL('/' + handle);
    }
    await verify(type);
    if (type === 'Personal') {
      await page.goto('/home');
      await expect(page.getByTitle('Share Profile')).toBeVisible();
      await menu.click();
      await expect(page.getByText(changeAudience, {exact: true})).toHaveCount(0);
      await sidebar.getByText('View public profile', {exact: true}).click();
      await expect(page).toHaveURL('/' + handle);
      await expect(page.getByTestId('public-profile-header-metadata')).toContainText(name);
    }
    for (const next of [type === 'Business' ? 'Creator' : 'Business', type]) {
      await page.goto('/settings');
      await openAccount();
      await page.getByRole('radio', {name: next, exact: true}).check();
      await panel.getByRole('button', {name: /Save & Publish/i}).click();
      await verify(next);
    }
  });
}
