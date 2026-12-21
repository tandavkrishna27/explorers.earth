import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { HoldFilter, HoldRow } from '../../../tunes/shared/admin/records';
import AxeBuilder from '@axe-core/playwright';
import jsQR from 'jsqr';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { access, alex, at, group, list, lookup, river, session } from '../../src/admin/__tests__/records';

const dist = fileURLToPath(new URL('../../dist/super-admin/', import.meta.url));
const screens = fileURLToPath(new URL('../../../.superpowers/sdd/2026-12-14-super-admin-v1/screens/', import.meta.url));
const origin = 'https://admin.example.invalid';
const base = origin + '/super-admin';
const api = '/api/explorers/v1/admin';
const qrUrl = origin + '/river?utm_source=qr_code_scan&utm_medium=qr_code';
const waiting = { ...river, id: 'abc01234-abcd-4abc-a123-abc012345670', name: 'East Bank', handle: 'east-bank',
  type: 'Creator', manager: null, managerState: 'unclaimed', matchedBy: 'name',
  managerEvidence: { ...river.managerEvidence, binding: 'unknown', provider: [] },
  counts: { lists: 0, guides: 3, recommendations: 5 }, bio: null };
const disconnected = { ...waiting, id: 'abc01234-abcd-4abc-a123-abc012345671', name: 'Green Trail',
  handle: 'green-trail', type: 'Personal', managerState: 'disconnected', guestVisible: false };
const verified = { ...session, capabilities: [...session.capabilities, 'operations', 'analytics'] };
const period = { start: '2026-11-01', end: '2026-11-08', priorStart: '2026-10-25', priorEnd: '2026-11-01' };
const numbers = {
  users: 43, accounts: 45, complete: 18, firstOwned: 25, publicProfiles: 182, lists: 257, guides: 41,
  views: 2147, qr: 137, clicks: 344, interactions: 277, recommendations: 842,
  daily: [289, 245, 280, 383, 310, 315, 325].map((views, i) => ({
    day: '2026-11-0' + (i+1), views, qr: i === 6 ? 17 : 20, clicks: i === 6 ? 50 : 49, interactions: i === 6 ? 37 : 40,
  })),
  sources: [{ name: 'direct', count: 2010 }, { name: 'qr_code_scan', count: 137 }], creators: [], listsRanked: [],
};
const ticket = {
  id: '0a92998a-782a-4165-8786-88b9b208d1f6', reference: '09310da7-b633-4a7b-a17c-f339c939ab83',
  name: alex.name, email: alex.email, userId: alex.id, accountId: river.id, type: 'technical', priority: 'urgent',
  status: 'new', subject: 'A missing book', source: 'dashboard', version: '1', receivedAt: at, updatedAt: at,
  nextReviewAt: null, firstReviewDueAt: at, needsReview: true, threadCount: 1,
};

const imposedAt = new Date(Date.parse(at) - 86_400_000).toISOString();
const hold = { imposedAt, version: '4', reviewDueAt: at, available: true, due: true };
const holds: HoldRow[] = [
  { ...hold, id: 'abc01234-abcd-4abc-a123-abc012345601', type: 'profile', targetId: waiting.id,
    account: { id: waiting.id, name: waiting.name, type: 'Creator', handle: waiting.handle }, category: null },
  { ...hold, id: 'abc01234-abcd-4abc-a123-abc012345602', type: 'list', targetId: list.id,
    account: list.owner, category: list.category },
  { ...hold, id: 'abc01234-abcd-4abc-a123-abc012345603', type: 'recommendation',
    targetId: 'abc01234-abcd-4abc-a123-abc012345681', account: list.owner, category: list.category,
    due: false, reviewDueAt: new Date(Date.parse(at) + 86_400_000).toISOString() },
];

function reviewPage(rows: HoldRow[], filter: HoldFilter) {
  return group(rows.filter(item =>
    (filter.status !== 'due' || item.due) && (!filter.type || item.type === filter.type) &&
    (!filter.accountId || item.account?.id === filter.accountId) && (!filter.targetId || item.targetId === filter.targetId)));
}

async function fixture(context: BrowserContext, support = false, reviews: HoldRow[] = []) {
  let active = true;
  const unexpected: string[] = [];
  const profileHeld = reviews.some(r => r.targetId === waiting.id);
  const listHeld = reviews.some(r => r.targetId === list.id);
  const item = listHeld ? { ...list, guestVisible: false, held: true } : list;
  const replies: Record<string, unknown> = {
    '/session': support ? { ...verified, capabilities: [...verified.capabilities, 'support'] } : verified,
    '/activity': support ? { ...verified, capabilities: [...verified.capabilities, 'support'] } : verified, '/access': access,
    '/today': { asOf: at, conflicts: 1, exceptions: 0, dueHolds: reviews.filter(r => r.due).length, pendingActions: 0, support: null, decisions: [],
      issues: [{ kind: 'conflict', account: river.id, at, due: null }] },
    '/operations': { asOf: at, jobs: [], pending: 0, overdue: 0, exceptions: 0, lifecycle: [], probes: [{ name: 'ready', state: 'Healthy', at, durationMs: 25 }] },
    '/analytics': { asOf: at, activeHolds: reviews.length, current: numbers, previous: { ...numbers, accounts: 39, views: 2250, qr: 107 },
      period, filter: { range: '7' }, version: 1, retention: 'within', snapshots: [] },
    '/analytics/geo': { asOf: at, period, filter: { layer: 'views' }, total: 2147, known: 2127,
      rows: [{ name: 'IN', count: 1250 }, { name: 'CA', count: 877 }, { name: 'Unknown', count: 20 }],
      sources: numbers.sources, version: 1, retention: 'within' },
    '/inbox': { ...group([ticket]), needsReviewCount: 1 },
    ['/inbox/' + ticket.id]: { ...ticket, related: [], messages: [{ kind: 'requester', body: 'Please check the book list.', at }] },
    '/lookup': { ...lookup, accounts: group([river, waiting, disconnected]) },
    ['/accounts/' + river.id]: river, ['/users/' + alex.id]: alex,
    ['/users/' + alex.id + '/activity']: { ...alex.activity, items: [{ ...alex.activity.items[0], event: 'sign_in' }] },
    ['/accounts/' + waiting.id]: profileHeld ? { ...waiting, held: true, guestVisible: false } : waiting,
    '/public-view': { observedAt: at, guestVisible: true, url: origin + '/river', qrUrl, eligibleParents: [],
      preview: { title: river.name, description: 'Public profile' }, checks: [{ key: 'profile', result: 'passed' }] },
    '/content/query': lookup.content,
    '/content/detail': { ...item, description: 'Swimming spots', details: {}, parents: [] },
    '/audit': river.activity, '/inspections': { id: 'scope-a', purpose: listHeld ? 'moderation' : 'support', accountId: river.id,
      expiresAt: new Date(Date.now() + 120_000).toISOString() }, '/inspections/profile': { bio: 'Private biography' },
  };
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin === origin) {
      if (path.startsWith(api + '/')) {
        const key = path.slice(api.length);
        if (!active) return route.fulfill({ status: 401 });
        if (key === '/logout') { active = false; return route.fulfill({ status: 204 }); }
        if ((key === '/inbox/' + ticket.id + '/conversation-preview' && route.request().method() === 'POST') ||
            (key === '/inbox/' + ticket.id + '/chat' && route.request().method() === 'GET')) {
          return route.fulfill({ status: 404 });
        }
        if (key === '/inspections/close') return route.fulfill({ status: 204 });
        if (key === '/analytics') replies[key] = { ...(replies[key] as object), filter: route.request().postDataJSON() };
        if (key === '/analytics/traffic' || key === '/analytics/accounts/' + river.id) {
          const filter = route.request().postDataJSON();
          const qr = filter.mode === 'qr' || filter.mode === 'geo_qr';
          const groups = (filter.mode === 'geo_views' || filter.mode === 'geo_qr')
            ? [{dimension:'country',name:'IN',count:qr?137:1250}, ...(!qr ? [{dimension:'country',name:'CA',count:877},
                {dimension:'country',name:'Unknown',count:20}] : [])]
            : [{dimension:'target',name:filter.target ?? 'profile',count:qr?137:2147}];
          replies[key] = { ...numbers, filter, groups, views:qr?137:2147, known:qr?137:2127, comparable:2147,
            account:key.endsWith(river.id)?river.id:null, asOf:at, period, version:1, retention:'within',status:'available',
            accounts:[{id:river.id,handle:river.handle,count:200}] };
        }
        if (key === '/holds/query') replies[key] = reviewPage(reviews, route.request().postDataJSON());
        if (listHeld && key === '/content/query') replies[key] = route.request().postDataJSON().inspectionId === 'scope-a'
          ? { ...group([item]), restrictedCount: 0 } : { ...group([]), restrictedCount: 1 };
        if (key in replies) return route.fulfill({ json: replies[key], headers: {
          'X-Admin-Session': session.sessionId, 'X-Admin-Generation': session.generation,
        } });
      }
      if (/^\/super-admin\/assets\/[A-Za-z0-9._-]+$/.test(path)) {
        return route.fulfill({ path: join(dist, path.slice('/super-admin/'.length)) });
      }
      if (path.startsWith('/super-admin') && route.request().isNavigationRequest()) {
        return route.fulfill({ path: join(dist, 'index.html'), headers: {
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        } });
      }
    }
    unexpected.push(url.href);
    return route.abort();
  });
  return unexpected;
}

async function layout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const modal = page.getByRole('dialog');
  if (await modal.count()) {
    expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.screenshot({ path: join(screens, name + '-' + page.viewportSize()!.width + '.png'), fullPage: !await modal.count() });
}

test('Reopen after resizing', async ({ page, context }) => {
  const unexpected = await fixture(context, true);
  const resize = (width: number, height = 800) => page.setViewportSize({ width, height });
  const rail = page.locator('.rail');
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  const drawer = page.getByRole('dialog', { name: 'Super Admin' });
  const main = page.getByRole('main');
  const checkLayout = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    for (const part of [page.locator('.topbar'), rail, drawer]) {
      if (await part.isVisible()) expect(await part.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  };

  await resize(1440);
  await page.goto(base);
  await expect(rail).toBeVisible();
  expect(await rail.boundingBox()).toMatchObject({ y: 0 });
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();

  for (const width of [1440, 1040, 1039, 768]) {
    await resize(width);
    for (const expanded of [true, false]) {
      await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
      const bounds = (await rail.boundingBox())!;
      expect(bounds).toMatchObject({ x: 0, y: 0, height: 800 });
      expect((await page.locator('.topbar').boundingBox())?.x).toBe(bounds.width);
      expect((await main.boundingBox())?.x).toBe(bounds.width);
      await expect(rail.getByRole('link', { name: 'Users & accounts' })).toBeVisible();
      await expect(rail.getByText('Users & accounts')).toBeVisible({ visible: expanded });
      await expect(rail.getByRole('link', { name: /explorers.earth/ })).toBeVisible();
      await checkLayout();
      await toggle.press('Enter');
    }
  }
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  for (const width of [767, 390]) {
    await resize(width);
    await expect(rail).toBeHidden();
    await toggle.press('Enter');
    await expect(drawer).toBeVisible();
    await checkLayout();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await drawer.getByRole('link', { name: 'Users & accounts' }).click();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/accounts$/);
    await toggle.click();
    await resize(844, 390);
    await expect(drawer).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await checkLayout();
    await rail.getByRole('link', { name: 'Settings' }).focus();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await rail.getByRole('link', { name: 'Today' }).click();
    await toggle.click();
  }
  expect(unexpected).toEqual([]);
});

test('includes the Poppins license with the shipped fonts', async () => {
  expect(await readFile(join(dist, 'assets/Poppins-OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
});

for (const width of [320, 390, 768, 1040, 1430]) {
  test('keyboard and record navigation at ' + width + 'px', async ({ page, context }) => {
    const unexpected = await fixture(context);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    await expect(page.getByRole('link', { name: 'Review account' })).toBeVisible();
    await layout(page, 'today');
    if (width < 768) await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('link', { name: 'Users & accounts' }).click();
    const riverLink = page.getByRole('link', { name: /River Club/ });
    await expect(riverLink).toBeVisible();
    await layout(page, 'accounts');
    await page.keyboard.press('Control+k');
    const field = page.getByRole('searchbox', { name: 'Search workspace' });
    await expect(field).toBeFocused();
    await field.fill('river');
    await expect(page.getByRole('option', { name: /^River Club/ })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: river.name })).toBeVisible();
    await layout(page, 'record');
    const manage = page.getByRole('button', { name: 'Manage login' });
    await manage.click();
    const login = page.getByRole('dialog', { name: 'Manage login' });
    await expect(login.getByText('Google')).toBeVisible();
    await layout(page, 'login');
    await page.keyboard.press('Escape');
    await expect(manage).toBeFocused();
    await page.getByRole('button', { name: 'Review profile' }).click();
    await expect(page.getByRole('dialog').getByText('Business · Current')).toBeVisible();
    await layout(page, 'profile');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Inspect as founder' }).click();
    await page.getByLabel('Purpose').selectOption('support');
    await page.getByRole('button', { name: 'Open inspection' }).click();
    await expect(page.getByText('Private biography')).toBeVisible();
    await page.getByRole('link', { name: 'Links & QR' }).click();
    await expect(page.getByText('Private biography')).toHaveCount(0);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText('Link copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(origin + '/river');
    await page.getByRole('button', { name: 'Show QR code' }).click();
    await layout(page, 'guest');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download QR code' }).click();
    const png = await download;
    expect(png.suggestedFilename()).toBe('explorers-qr.png');
    const { data, info } = await sharp(await png.path()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(jsQR(Uint8ClampedArray.from(data), info.width, info.height)?.data).toBe(qrUrl);
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await layout(page, 'access');
    expect(unexpected).toEqual([]);
  });
}

test('preserves exact POST origin for native Google sign-in and authenticated requests', async ({ page, context }) => {
  await fixture(context);
  const origins: (string | undefined)[] = [];
  page.on('request', r => { if (r.method() === 'POST') origins.push(r.headers().origin); });
  await page.goto(base + '/accounts');
  await expect(page.getByRole('link', { name: /River Club/ })).toBeVisible();
  await page.getByRole('button', { name: 'Lock' }).click();
  await page.route(origin + api + '/auth/start', r => r.fulfill({ status: 204 }));
  const auth = page.waitForRequest(origin + api + '/auth/start');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  const request = await auth;
  expect(request.headers().origin).toBe(origin);
  expect(origins.every(value => value === origin)).toBe(true);
});

test('the map fits around the phone breakpoint and the country table survives an atlas failure', async ({ page, context }) => {
  await fixture(context);
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto(base + '/analytics/maps');
  const map = page.getByLabel('Country distribution');
  const controls = page.getByRole('group', { name: 'Map controls' });
  for (const width of [700, 701, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(map).toBeVisible();
    await expect(controls).toBeVisible();
    expect(await map.evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }

  await page.setViewportSize({ width: 390, height: 900 });
  await page.route('**/countries-110m-*.json', route => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(page.getByText('Map unavailable. Use the country table below.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Table only' })).toHaveCount(0);
  await page.getByRole('table').getByRole('button', { name: 'India' }).click();
  await expect(page.getByRole('heading', { name: 'India · 1,250 views' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test.describe('maps on a touch-enabled phone', () => {
  test.use({ viewport: { width: 390, height: 650 }, isMobile: true, hasTouch: true });

  test('one finger scrolls the page from the map and taps can zoom and select', async ({ page, context }) => {
    await fixture(context);
    await page.goto(base + '/analytics/maps');
    const map = page.getByLabel('Country distribution');
    await page.getByRole('button', { name: 'Zoom in' }).tap();
    await expect(page.getByRole('button', { name: 'Zoom out' })).toBeEnabled();
    await map.scrollIntoViewIfNeeded();

    const group = map.locator('.rsm-zoomable-group');
    const transform = await group.getAttribute('transform');
    const { x, y, width, height } = (await map.boundingBox())!;
    const startX = Math.round(x + width / 2);
    const startY = Math.round(y + height * 0.8);
    const before = await page.evaluate(() => window.scrollY);
    const input = await context.newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY }] });
    for (const distance of [12, 32, 56, 85, 115]) {
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: startX, y: startY - distance }],
      });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    }
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 25);
    await expect(group).toHaveAttribute('transform', transform!);

    await page.getByRole('button', { name: 'Reset' }).tap();
    await map.getByRole('button', { name: 'India · 1,250' }).tap();
    await expect(page.getByRole('heading', { name: 'India · 1,250 views' })).toBeVisible();
  });
});

test('map toggle is absent when the report has no country in the atlas', async ({ page, context }) => {
  await fixture(context);
  await page.route(origin + api + '/analytics/traffic', async route => {
    await route.fulfill({
      json: { asOf: at, period, filter: { mode: 'geo_views' }, status: 'available', views: 55, known: 55,
        groups: [{ dimension: 'country', name: 'SG', count: 55 }], version: 1, retention: 'within' },
      headers: { 'X-Admin-Session': session.sessionId, 'X-Admin-Generation': session.generation },
    });
  });
  const atlas = page.waitForResponse(response => /countries-110m-.*\.json$/.test(response.url()));
  await page.goto(base + '/analytics/maps');
  await atlas;
  await expect(page.getByRole('button', { name: 'Singapore' })).toBeVisible();
  await expect(page.getByText('Loading map…')).toHaveCount(0);
  await expect(page.getByLabel('Country distribution')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Table only' })).toHaveCount(0);
});

for (const width of [390, 1430]) {
  test('connected reports and support at ' + width + 'px', async ({ page, context }) => {
    const unexpected = await fixture(context, true);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + '/analytics');
    await expect(page.getByRole('heading', { name: 'Public inventory' })).toBeVisible();
    await layout(page, 'analytics');
    await page.getByLabel('Date range').selectOption('30');
    await expect(page).toHaveURL(/analytics\?.*range=30/);
    await page.getByRole('link', { name: 'Traffic details' }).click();
    await expect(page.getByRole('link', { name: 'Map views' })).toBeVisible();
    await page.getByLabel('Chart metric').selectOption('qr');
    await expect(page.getByRole('heading', { name: 'QR views by UTC day' })).toBeVisible();
    await expect(page).toHaveURL(/analytics\/traffic\?.*range=30/);
    await page.getByLabel('Date range').selectOption('7');
    await expect(page).toHaveURL(/analytics\/traffic\?.*range=7/);
    await page.getByRole('link', { name: 'Map views' }).click();
    await expect(page.getByRole('heading', { name: 'Views by country' })).toBeVisible();
    const map = page.getByLabel('Country distribution');
    const zoomOut = page.getByRole('button', { name: 'Zoom out' });
    await expect(map).toBeVisible();
    await expect(zoomOut).toBeDisabled();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(zoomOut).toBeEnabled();
    await map.getByRole('button', { name: 'India · 1,250' }).press('Enter');
    await expect(page.getByRole('heading', { name: 'India · 1,250 views' })).toBeVisible();
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(zoomOut).toBeDisabled();
    await expect(page.getByRole('heading', { name: 'India · 1,250 views' })).toHaveCount(0);
    const tableOnly = page.getByRole('button', { name: 'Table only' });
    await expect(tableOnly).toHaveAttribute('aria-pressed', 'false');
    await tableOnly.click();
    await expect(map).toHaveCount(0);
    await expect(page.getByRole('table')).toBeVisible();
    await expect(tableOnly).toHaveAttribute('aria-pressed', 'true');
    await tableOnly.click();
    await expect(map).toBeVisible();
    await page.getByRole('button', { name: 'Country', exact: true }).click();
    await page.getByRole('button', { name: 'India', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'India · 1,250 views' })).toBeVisible();
    await layout(page, 'map');
    if (width < 768) await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: 'Inbox' }).click();
    const row = page.getByRole('link', { name: /A missing book/ });
    await expect(row).toBeVisible();
    await layout(page, 'inbox');
    await row.click();
    await expect(page.getByText('Please check the book list.')).toBeVisible();
    await layout(page, 'thread');
    if (width < 768) {
      await page.getByRole('navigation', { name: 'Details shortcuts' }).getByRole('button', { name: 'Ticket actions' }).click();
    }
    const note = page.getByRole('textbox', { name: 'Private note' });
    await note.fill('Working on this');
    expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
    await note.clear();
    await page.locator('summary').filter({ hasText: /^Requester$/ }).click();
    await page.getByRole('link', { name: 'View account' }).click();
    await page.getByRole('link', { name: 'Messages', exact: true }).click();
    await expect(row).toBeVisible();
    await page.getByRole('link', { name: 'Overview' }).click();
    await page.getByRole('link', { name: /Alex Rivera/ }).click();
    await expect(page.getByRole('heading', { name: 'Sign-in history' })).toBeVisible();
    await expect(page.getByText('Sign in', { exact: true })).toBeVisible();
    await layout(page, 'login details');
    await page.getByRole('link', { name: 'Messages', exact: true }).click();
    await expect(row).toBeVisible();
    expect(unexpected).toEqual([]);
  });
}

for (const width of [390, 1430]) {
  test('compares an unclaimed profile with the existing managed profile at ' + width + 'px', async ({ page, context }) => {
    const unexpected = await fixture(context);
    const posts: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + '/accounts/' + waiting.id);
    await page.getByRole('button', { name: 'Manage login' }).click();
    await page.getByRole('searchbox', { name: 'Find an existing login' }).fill('alex');
    await page.getByRole('button', { name: 'Compare profiles' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare profiles' });
    await expect(dialog.getByText('@river')).toBeVisible();
    await expect(dialog.getByText('@east-bank')).toBeVisible();
    await expect(dialog.getByText(alex.email)).toHaveCount(0);
    await expect(dialog.getByText(/unchanged/)).toBeVisible();
    await layout(page, 'compare');
    await dialog.getByRole('button', { name: 'Back to login search' }).click();
    await expect(page.getByRole('searchbox')).toHaveValue('alex');
    expect(posts.filter(route => route !== api + '/activity' && route !== api + '/lookup' && route !== api + '/holds/query')).toEqual([]);
    expect(unexpected).toEqual([]);
  });

  test('diagnostics, content, audit filters and session review at ' + width + 'px', async ({ page, context }) => {
    const unexpected = await fixture(context);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + '/operations');
    await expect(page.getByRole('heading', { name: 'Service checks' })).toBeVisible();
    await layout(page, 'operations');
    const navigate = async (name: string) => {
      if (width < 768) await page.getByRole('button', { name: 'Toggle navigation' }).click();
      await page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name, exact: true }).click();
    };
    await navigate('Content');
    const item = page.getByRole('link', { name: /Swimming holes/ });
    await expect(item).toBeVisible();
    await layout(page, 'content');
    await item.click();
    await expect(page.getByText('Swimming spots')).toBeVisible();
    await page.getByRole('link', { name: 'Back to content' }).click();
    await expect(item).toBeFocused();
    await navigate('Audit');
    await page.getByText('Filter events').click();
    await page.getByLabel('Target', { exact: true }).fill('private-reference');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    expect(page.url()).not.toContain('private-reference');
    await expect(page.getByText('Profile saved')).toBeVisible();
    await layout(page, 'audit');
    await navigate('Settings');
    await expect(page.getByText(access.email)).toBeVisible();
    await layout(page, 'settings');
    await page.getByRole('link', { name: 'Sessions' }).click();
    await expect(page.getByText('This session')).toBeVisible();
    await layout(page, 'sessions');
    await page.getByRole('button', { name: 'End session', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('Safari · Phone')).toBeVisible();
    expect(unexpected).toEqual([]);
  });
}

for (const width of [320, 1430]) {
  test('reviews due restrictions from Today without opening private content at ' + width + 'px', async ({ page, context }) => {
    const unexpected = await fixture(context, false, holds);
    const posts: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST') posts.push(new URL(request.url()).pathname.slice(api.length));
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    const due = page.getByRole('link', { name: /Due restrictions/ });
    await expect(due).toContainText('2');
    await due.click();
    await expect(page).toHaveURL(base + '/content?reviews=due');
    const profile = page.getByRole('link', { name: /Profile.*East Bank/ });
    const nested = page.getByRole('link', { name: /List.*River Club/ });
    await expect(profile).toBeVisible();
    await expect(nested).toBeVisible();
    await expect(page.getByRole('link', { name: /Recommendation.*River Club/ })).toHaveCount(0);
    await expect(page.getByText(list.title)).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(holds[0].id);
    await layout(page, 'reviews-due');
    const axe = new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']);
    expect((await axe.analyze()).violations).toEqual([]);
    await profile.click();
    await expect(page).toHaveURL(base + '/accounts/' + waiting.id);
    await expect(page.getByRole('heading', { name: 'Restrictions', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'View account restrictions' }).click();
    await expect(profile).toBeVisible();
    await expect(nested).toHaveCount(0);
    await page.goBack();
    await page.getByRole('link', { name: 'Back to reviews' }).click();
    await expect(profile).toBeFocused();

    const type = page.getByLabel('Restriction type');
    await type.selectOption('list');
    await expect(profile).toHaveCount(0);
    await nested.click();
    await expect(page).toHaveURL(base + '/accounts/' + river.id + '/content/list/' + list.id);
    await expect(page.getByRole('heading', { name: 'Restriction details' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inspect as founder' })).toBeVisible();
    await expect(page.getByText(list.title)).toHaveCount(0);
    await layout(page, 'review-list');
    await page.getByRole('link', { name: 'Back to reviews' }).click();
    await expect(nested).toBeFocused();
    await expect(type).toHaveValue('list');
    expect(posts.filter(path => !['/holds/query', '/content/query', '/activity'].includes(path))).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}

test('only an explicit inspection reveals a held list and closing it removes saved details', async ({ page, context }) => {
  const unexpected = await fixture(context, false, holds);
  await page.goto(base + '/content?reviews=due');
  await page.getByRole('link', { name: /List.*River Club/ }).click();
  await expect(page.getByRole('heading', { name: 'Restriction details' })).toBeVisible();
  await page.getByRole('button', { name: 'Inspect as founder' }).click();
  const open = page.getByRole('button', { name: 'Open inspection' });
  await expect(open).toBeDisabled();
  await page.getByLabel('Purpose').selectOption('moderation');
  const detail = page.waitForRequest(origin + api + '/content/detail');
  await open.click();
  await expect(page.getByText('Swimming spots')).toBeVisible();
  expect((await detail).postDataJSON()).toEqual({ accountId: river.id, type: 'list', id: list.id, version: list.version, inspectionId: 'scope-a' });
  const close = page.waitForRequest(origin + api + '/inspections/close');
  await page.getByRole('button', { name: 'End inspection' }).click();
  expect((await close).postDataJSON().inspectionId).toBe('scope-a');
  await expect(page.getByRole('heading', { name: 'Restriction details' })).toBeVisible();
  await expect(page.getByText('Swimming spots')).toHaveCount(0);
  await expect(page.getByText(list.title)).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('Analytics opens all active restrictions and a failed refresh never shows stale results', async ({ page, context }) => {
  const unexpected = await fixture(context, false, holds);
  await page.goto(base + '/analytics/inbox');
  const active = page.getByRole('link', { name: /Active restrictions/ });
  await expect(active).toContainText('3');
  await active.click();
  await expect(page).toHaveURL(base + '/content?reviews=active');
  const upcoming = page.getByRole('link', { name: /Recommendation.*River Club/ });
  await expect(upcoming).toBeVisible();
  await page.getByRole('link', { name: 'Due for review', exact: true }).click();
  await expect(page.getByRole('link', { name: /Profile.*East Bank/ })).toBeVisible();
  await expect(upcoming).toHaveCount(0);
  await page.getByLabel('Restriction type').selectOption('guide');
  await expect(page.getByText('No restrictions due for review.')).toBeVisible();
  await page.getByLabel('Restriction type').selectOption('');
  await page.getByRole('link', { name: 'All active', exact: true }).click();
  await expect(upcoming).toBeVisible();
  await page.route(origin + api + '/holds/query', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await expect(upcoming).toHaveCount(0);
  await retry.click();
  await expect(upcoming).toBeVisible();
  expect(unexpected).toEqual([]);
});

test('another tab cannot recover a locked record on Back or reload', async ({ page, context }) => {
  const unexpected = await fixture(context);
  await page.goto(base + '/settings');
  await expect(page.getByText(access.email)).toBeVisible();
  const peer = await context.newPage();
  await peer.goto(base + '/accounts/' + river.id);
  await expect(peer.getByText(river.bio!)).toBeVisible();
  await peer.getByRole('link', { name: 'Links & QR' }).click();
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(peer.getByText('Continue with Google')).toBeVisible();
  await peer.goBack();
  await peer.reload();
  await expect(peer.getByText('Continue with Google')).toBeVisible();
  await expect(peer.getByText(river.bio!)).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test.describe('compact workspace at double pixel density', () => {
  test.use({ viewport: { width: 320, height: 360 }, deviceScaleFactor: 2 });
  test('login and profile reviews remain keyboard accessible in a short viewport', async ({ page, context }) => {
    const unexpected = await fixture(context);
    await page.goto(base + '/accounts/' + river.id);
    const trigger = page.getByRole('button', { name: 'Manage login' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Google')).toBeVisible();
    const check = async () => {
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await dialog.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      expect(results.violations).toEqual([]);
    };
    await check();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('searchbox')).toBeFocused();
    await page.keyboard.type('alex');
    await expect(dialog.getByText('Current manager', { exact: true })).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    const profile = page.getByRole('button', { name: 'Review profile' });
    await profile.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByText('Internal verification')).toBeVisible();
    await check();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('link', { name: 'Review links & QR' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(profile).toBeFocused();
    expect(unexpected).toEqual([]);
  });
});

test('directory and keyboard search have accessible names and focus', async ({ page, context }) => {
  const unexpected = await fixture(context);
  await page.goto(base + '/accounts');
  await expect(page.getByRole('link', { name: /River Club/ })).toBeVisible();
  const builder = () => new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']);
  expect((await builder().analyze()).violations).toEqual([]);
  const trigger = page.getByRole('button', { name: 'Search', exact: true });
  await trigger.click();
  await page.getByRole('searchbox', { name: 'Search workspace' }).fill('river');
  await expect(page.getByRole('option', { name: /^River Club/ })).toBeVisible();
  expect((await builder().analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  expect(unexpected).toEqual([]);
});

test('applies a founder profile correction from a phone viewport', async ({ page, context }) => {
  const unexpected = await fixture(context);
  const profile = '/accounts/' + river.id;
  const headers = { 'X-Admin-Session': session.sessionId, 'X-Admin-Generation': session.generation };
  const founder = { ...verified, environment: 'production', capabilities: [...verified.capabilities, 'profileCorrections'] };
  const proposed = { displayName: 'River Sports', bio: 'Riverside walks every week.' };
  let saved = false;
  let submitted = 0;
  await context.route(origin + api + '/session', route => route.fulfill({ json: founder, headers }));
  await context.route(origin + api + '/activity', route => route.fulfill({ json: founder, headers }));
  await context.route(origin + api + profile, route => route.fulfill({
    json: saved ? { ...river, name: proposed.displayName, bio: proposed.bio, version: '2' } : river, headers,
  }));
  await context.route(origin + api + '/profile-corrections/preview', route => {
    const request = route.request().postDataJSON();
    expect(request.change).toEqual({ type: 'edit_profile', ...proposed });
    return route.fulfill({ headers, json: { requestKey: request.requestKey, previewId: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 300_000).toISOString(), summary: 'Update the public profile.', confirmation: river.handle } });
  });
  await context.route(origin + api + '/profile-corrections/commit', route => {
    const request = route.request().postDataJSON();
    expect(request.confirmation).toBe(river.handle);
    submitted++;
    saved = true;
    return route.fulfill({ headers, json: { requestKey: request.requestKey, target: request.target,
      state: 'applied', receiptId: crypto.randomUUID(), at, outcome: 'edit_profile' } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + profile);
  await page.getByRole('button', { name: 'Review profile' }).click();
  await expect(page.getByRole('button', { name: 'Change username' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit profile' }).click();
  const form = page.getByRole('dialog', { name: 'Edit profile' });
  await form.getByLabel('Display name').fill(proposed.displayName);
  await form.getByLabel('Bio').fill(proposed.bio);
  await form.getByLabel('Reason').selectOption('correction');
  await form.getByRole('button', { name: 'Preview change' }).click();
  await expect(form.getByText('Update the public profile.')).toBeVisible();
  const apply = form.getByRole('button', { name: 'Apply change' });
  await form.getByLabel('Confirmation').fill('wrong-user');
  await expect(apply).toBeDisabled();
  await form.getByLabel('Confirmation').fill(river.handle!);
  await apply.click();
  await expect(page.getByRole('heading', { name: proposed.displayName })).toBeVisible();
  expect(submitted).toBe(1);
  expect(unexpected).toEqual([]);
});
