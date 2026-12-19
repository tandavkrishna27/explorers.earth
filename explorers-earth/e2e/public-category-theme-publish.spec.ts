import { expect, test } from '@playwright/test';
import { categories, closeFixture, openFixture as openContainedFixture } from './setup/category-navigation';
import { seedCategoryThemeState } from './setup/public-category-themes';
import { accountPath, installCategoryThemePublishIntercept, ownerRead, publishAccount, publishPresets } from './setup/category-theme-publish';

async function openFixture(...args: Parameters<typeof openContainedFixture>) {
  const visitor = await openContainedFixture(...args);
  await visitor.context.route(url => url.origin === new URL(args[1]).origin && url.pathname === '/e2e/setup/category-theme-maps-fixture.tsx', route => route.continue());
  await visitor.context.route(url => url.origin === new URL(args[1]).origin && url.pathname === '/images/category-theme-fixture.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#203040"/></svg>' }));
  return visitor;
}

function seedPublishState(preset: Parameters<typeof seedCategoryThemeState>[0], origin: string) {
  const state = seedCategoryThemeState(preset, origin);
  state.account.Primary_Address = { address: 'Test City, Test Country' };
  state.account.Addresss = { address: '1 Fixture Lane, Test City', streetName: 'Fixture Lane', postalCode: '00001', state: 'Test State', city: 'Test City', country: 'Test Country' };
  state.account.Bio = 'Contained browser publication fixture';
  Object.assign(state.account.social_media.theme_settings, { landingTab: 'all-recommendations', recommendations: { layout: 'shelves' } });
  return state;
}

for (const [preset, colors] of Object.entries(publishPresets)) {
  test(`publish ${preset} one UI save reaches eight fresh anonymous category roots`, async ({ browser, baseURL }, info) => {
    test.setTimeout(180_000);
    const state = seedPublishState(preset === 'minimal-light' ? 'cinematic-dark' : 'minimal-light', baseURL!);
    const original = publishAccount(state);
    const owner = await openFixture(browser, baseURL!, state, { owner: true, width: 1440, height: 1000, reducedMotion: 'reduce' });
    const intercepted = await installCategoryThemePublishIntercept(owner.context, state, baseURL!, preset as keyof typeof publishPresets);
    try {
      await owner.page.goto('/profile');
      expect(owner.page.viewportSize()).toEqual({ width: 1440, height: 1000 });
      await owner.page.getByRole('tab', { name: 'Appearance', exact: true }).click();
      await expect(owner.page.getByTestId('appearance-workspace')).toBeVisible();
      const choice = owner.page.locator(`button[data-theme-preset="${preset}"]`);
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      const before = state.reads.filter(read => read.owner && read.name === ownerRead).length;
      await owner.page.getByRole('button', { name: 'Save & Publish', exact: true }).click();
      await expect(owner.page.getByText('Saved & published successfully', { exact: true })).toBeVisible();
      expect(intercepted.violations).toEqual([]);
      expect(intercepted.updates).toHaveLength(1);
      await expect.poll(() => state.reads.filter(read => read.owner && read.name === ownerRead).length).toBeGreaterThan(before);
      expect(publishAccount(state)).toEqual({
        ...original, revision: original.revision + 1,
        themeSettings: { ...original.themeSettings, preset, accentColor: colors.accent },
      });
      expect(state.writes.map(write => write.name)).toEqual(['PATCH /api/explorers/v1/account']);
      for (const category of categories) {
        const visitor = await openFixture(browser, baseURL!, state, { width: 390, height: 900, touch: true, reducedMotion: 'reduce' });
        try {
          const reads = state.reads.length;
          await visitor.page.goto(`/fixture-owner/${category.route}`);
          const shell = visitor.page.locator('[data-public-profile-chrome]');
          await expect(shell).toHaveAttribute('data-theme-preset', preset);
          await expect.poll(() => shell.evaluate(element => getComputedStyle(element).getPropertyValue('--category-page').trim())).toBe(colors.page);
          expect(await shell.evaluate(element => getComputedStyle(element).getPropertyValue('--category-text').trim())).toBe(colors.text);
          expect(visitor.page.viewportSize()).toEqual({ width: 390, height: 900 });
          expect(await visitor.page.evaluate(() => innerWidth)).toBe(390);
          expect(state.reads.slice(reads).some(read => !read.owner && read.name === 'PublicProfileData')).toBe(true);
          await info.attach(`saved-${preset}-${category.route}`, { contentType: 'application/json', body: JSON.stringify({ preset, route: category.route, page: colors.page, text: colors.text, freshAnonymous: true }) });
        } finally { await closeFixture(visitor); }
      }
    } finally {
      await info.attach('publish-intercept', { contentType: 'application/json', body: JSON.stringify(intercepted) });
      expect.soft(intercepted.violations).toEqual([]);
      await closeFixture(owner);
    }
  });
}


test('publish intercept rejects malformed subjects payloads origins methods and nonmutations', async ({ browser, baseURL }, info) => {
  const state = seedPublishState('minimal-light', baseURL!);
  const owner = await openFixture(browser, baseURL!, state, { owner: true });
  const intercept = await installCategoryThemePublishIntercept(owner.context, state, baseURL!, 'cinematic-dark');
  const original = structuredClone(state.account);
  const profile = publishAccount(state);
  const valid = {
    expectedRevision: profile.revision,
    themeSettings: { ...profile.themeSettings, preset: 'cinematic-dark', accentColor: '#10B981' },
    handle: profile.handle, displayName: profile.displayName, accountType: profile.accountType,
    bioPlain: profile.bioPlain, bioRich: profile.bioRich, mobileNumber: profile.mobileNumber,
    mobileNumberVisible: profile.mobileNumberVisible, primaryAddress: profile.primaryAddress,
    additionalAddresses: profile.additionalAddresses, feedItems: profile.feedItems,
    socialLinks: [
      profile.socialLinks[0],
      ...['youtube', 'whatsapp', 'website', 'facebook', 'linkedin', 'snapchat', 'tiktok', 'email', 'X', 'spotify', 'youtubeMusic', 'appleMusic'].map(platform => ({ platform, url: '', visible: false })),
    ],
  };
  const overpost = { unapproved_nested_field: { overposted: true } };
  const changed = 'profile or theme changed outside the requested publication';
  const attempts = [
    { label: 'wrong subject', url: accountPath + '?accountId=other-account', reason: 'target' },
    { label: 'wrong origin', url: 'https://music-fixture.test' + accountPath, reason: 'origin' },
    { label: 'wrong method', method: 'PUT', reason: 'method' },
    { label: 'nonmutation', method: 'GET', reason: 'method' },
    { label: 'wrong resource', url: accountPath + '?action=delete', reason: 'target' },
    { label: 'stale revision', body: { ...valid, expectedRevision: profile.revision + 1 }, reason: 'revision' },
    { label: 'handle edit', body: { ...valid, handle: 'another-handle' }, reason: changed },
    { label: 'wrong preset', body: { ...valid, themeSettings: { ...valid.themeSettings, preset: 'neon-cyber' } }, reason: changed },
    { label: 'top-level overpost', body: { ...valid, ...overpost }, reason: 'payload schema' },
    { label: 'address overpost', body: { ...valid, additionalAddresses: [{ ...profile.additionalAddresses[0], ...overpost }] }, reason: 'payload schema' },
    { label: 'social overpost', body: { ...valid, socialLinks: [{ ...valid.socialLinks[0], ...overpost }, ...valid.socialLinks.slice(1)] }, reason: 'payload schema' },
    { label: 'theme overpost', body: { ...valid, themeSettings: { ...valid.themeSettings, ...overpost } }, reason: 'payload schema' },
  ];
  try {
    await owner.page.goto('/fixture-owner');
    for (const attempt of attempts) {
      const { label, url = accountPath, method = 'PATCH', body = valid, reason } = attempt;
      const reply = await owner.page.evaluate(async ({ url, method, body }) => {
        const res = await fetch(url, {
          method, headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
          body: method === 'GET' ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      }, { url, method, body });
      expect(reply, label).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
      expect(intercept.violations.at(-1), label).toBe(reason);
      expect(intercept.updates, label).toEqual([]);
      expect(state.writes, label).toEqual([]);
      expect(state.account, label).toEqual(original);
      expect(state.canonicalAccountRevision, label).toBe(profile.revision);
    }
    expect(intercept.violations).toEqual(attempts.map(attempt => attempt.reason));
    await consumeExpectedHttpErrors(owner, 409, 'Conflict', attempts.length);

    // A signed-out browser cannot acquire owner authority by sending a bearer.
    const guest = await openFixture(browser, baseURL!, state, {});
    const guestIntercept = await installCategoryThemePublishIntercept(guest.context, state, baseURL!, 'cinematic-dark');
    try {
      await guest.page.goto('/fixture-owner');
      const reply = await guest.page.evaluate(async ({ path, body }) => {
        const res = await fetch(path, { method: 'PATCH', headers: { Authorization: 'Bearer synthetic-wrong-owner', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
      }, { path: accountPath, body: valid });
      expect(reply).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
      expect(guestIntercept.violations).toEqual(['owner session']);
      expect(guestIntercept.updates).toEqual([]);
      expect(state.writes).toEqual([]);
      expect(state.account).toEqual(original);
      expect(state.canonicalAccountRevision).toBe(profile.revision);
      await consumeExpectedHttpErrors(guest, 401, 'Unauthorized', 1);
    } finally { await closeFixture(guest); }
    await info.attach('expected-publish-violations', { contentType: 'application/json', body: JSON.stringify(intercept.violations) });
  } finally { await closeFixture(owner); }
});

async function consumeExpectedHttpErrors(handle: Awaited<ReturnType<typeof openFixture>>, status: number, label: string, count: number) {
  const expectedMessage = 'Failed to load resource: the server responded with a status of ' + status + ' (' + label + ')';
  await expect.poll(() => handle.guard.errors.filter(error => error === expectedMessage).length).toBe(count);
  handle.guard.errors.splice(0, handle.guard.errors.length, ...handle.guard.errors.filter(error => error !== expectedMessage));
}
