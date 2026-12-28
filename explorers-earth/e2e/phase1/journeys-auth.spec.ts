import type { Page } from '@playwright/test';
import { base, command, expect, origin, test } from './fixtures';

import { checkViewer, signIn } from './google';

const profile = 'profile return, visitor menu and sign out';
const dashboard = 'dashboard return and cancelled sign-in';
const history = 'owner history and account change after logout';
const unbound = { publishers: 2, memberships: 0, samples: 0, publisher: null };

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

test('[A01] cancel and retry sign-in for the same public Trip', async ({session, accounts}) => {
  const owner = await session('owner');
  const visitor = await session('guest');
  const title = 'Coastal Trip departure';
  const created = await command(owner.request, 'post', '/trips', {title, source:{kind:'blank'}});
  expect(created.status()).toBe(200);
  const trip = await created.json();
  const departure = {date:'2035-01-10', time:'06:00', zone:'Asia/Makassar'};
  const scheduled = await command(owner.request, 'patch', '/trips/' + trip.tripId, {
    title, expectedTripRevision:trip.tripRevision, expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:departure.date, endDate:departure.date, timeZone:departure.zone, departure},
  });
  expect(scheduled.status()).toBe(200);
  const summaryPath = '/trips/targets/' + trip.targetId;
  async function summary() {
    const response = await owner.request.get(base + summaryPath);
    expect(response.status()).toBe(200);
    return response.json();
  }
  const published = await command(owner.request, 'patch', '/targets/' + trip.targetId + '/access', {
    expectedRevision:(await summary()).accessRevision, audience:'public',
  });
  expect(published.status()).toBe(200);
  const {revision, accessRevision} = await summary();
  const configured = await command(owner.request, 'patch', summaryPath + '/participation', {
    expectedRevision:revision, expectedAccessRevision:accessRevision, mode:'instant', capacity:2,
  });
  expect(configured.status()).toBe(200);
  const plan = await owner.request.get(base + '/trips/' + trip.tripId + '/plan');
  expect(plan.status()).toBe(200);
  const [{id:dayId}] = (await plan.json()).sections;
  const path = '/' + accounts.owner.handle + '/guides/trips/' + trip.targetId + '?day=' + dayId;
  const publicSummary = await visitor.request.get(base + '/public/trips/' + trip.targetId);
  expect(publicSummary.status()).toBe(200);
  expect(await publicSummary.json()).toMatchObject({title, mode:'instant', openForParticipation:true});

  const page = await visitor.newPage();
  const participationPath = base + '/participation/' + trip.targetId;
  const decisionPosts: unknown[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === participationPath + '/decision')
      decisionPosts.push(request.postDataJSON());
  });
  async function roster() {
    const response = await owner.request.get(participationPath + '/roster');
    expect(response.status()).toBe(200);
    return (await response.json()).items;
  }
  const signInToJoin = page.getByRole('button', {name:'Sign in with Google', exact:true});
  await page.goto(path);
  await expect(page.getByRole('heading', {name:title, exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Join', exact:true}).click();
  await signIn(page, signInToJoin, accounts.callbackCode, '/login?error=oauth_failed', true);
  expect((await page.request.get(base + '/viewer')).status()).toBe(401);
  expect(await roster()).toEqual([]);

  await page.goto(path);
  await page.getByRole('button', {name:'Join', exact:true}).click();
  await signIn(page, signInToJoin, accounts.callbackCode, path);
  const participation = page.getByRole('region', {name:'Participation'});
  const confirm = participation.getByRole('button', {name:'Confirm join'});
  await expect(confirm).toBeVisible();
  expect(await roster()).toEqual([]);
  expect(decisionPosts).toEqual([]);
  await participation.getByRole('button', {name:'Back', exact:true}).click();
  await expect(confirm).toHaveCount(0);
  expect(await roster()).toEqual([]);
  expect(decisionPosts).toEqual([]);

  await participation.getByRole('button', {name:'Join', exact:true}).click();
  await confirm.click();
  await expect(participation.getByRole('status')).toHaveText('You’re going.');
  expect(decisionPosts).toEqual([expect.objectContaining({action:'join'})]);
  expect(await roster()).toEqual([expect.objectContaining({status:'confirmed'})]);
  const timelineResponse = page.waitForResponse(origin + base + '/viewer/timeline?targetId=' + trip.targetId);
  await participation.getByRole('link', {name:'View in Timeline'}).click();
  await expect(page).toHaveURL('/timeline?target=' + trip.targetId);
  const focusedTimeline = await timelineResponse;
  expect(focusedTimeline.status()).toBe(200);
  expect((await focusedTimeline.json()).items).toEqual([expect.objectContaining({targetId:trip.targetId,status:'confirmed'})]);
  const entry = page.getByRole('listitem').filter({has:page.getByRole('heading', {name:title, exact:true})});
  await expect(entry).toContainText('You’re going');
  await page.goBack();
  await expect(page).toHaveURL(path);
  await expect(participation.getByRole('status')).toHaveText('You’re going.');
  expect(decisionPosts).toHaveLength(1);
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
