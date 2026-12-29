import type { Locator } from '@playwright/test';
import {test, expect, command} from './fixtures';
import {itinerary, visit} from './guide-seed';
import {listFixture} from './list-fixture';
import {navigationCase, popupCase} from './navigation';

test('[UAT-015] navigation names', navigationCase);
test('[UAT-016] popup dismissal', popupCase);

test('[UAT-018] dialog keyboard loop', async ({session}) => {
  const page = await (await session('owner')).newPage();
  await page.goto('/recommendations/places');
  const opener = page.getByRole('button', {name: /New list/i}).first();
  for (const validate of [false, true]) {
    await opener.click();
    const dialog = page.getByRole('dialog');
    const first = dialog.getByRole('button').first();
    const submit = dialog.getByRole('button', {name: 'Create list'});
    await submit.focus();
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(submit).toBeFocused();
    if (validate) {
      await page.keyboard.press('Enter');
      await expect(dialog.getByRole('alert').first()).toBeVisible();
      await expect(dialog.locator('input:not([type=hidden])').first()).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

test('[UAT-006] share and policy copy', async ({session}) => {
  const ctx = await session('owner');
  const guide = await itinerary(ctx);
  await guide.add(1, visit('Meridian', 0));
  const page = await ctx.newPage();
  await page.goto(guide.path);
  await page.reload();
  await page.getByRole('tab', {name: 'Share'}).click();
  const card = page.getByTestId('list-qr-card');
  await expect(page.getByRole('button', {name: 'Publish Guide', exact: true})).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', {name: 'Visibility: Draft', exact: true}).click();
  await page.getByRole('menuitemradio', {name: /Public/}).click();
  const visibility = page.getByRole('dialog', {name: 'Review visibility', exact: true});
  await visibility.getByRole('button', {name: 'Publish', exact: true}).click();
  await expect(card.locator('svg')).toBeVisible();
  await expect(card.locator('p')).toHaveText('Follow my travel guide');
  const guest = await (await session('guest')).newPage();
  const url = await page.getByRole('textbox', {name: 'Guide link', exact: true}).inputValue();
  await expect(page.getByRole('link', {name: 'Open link', exact: true})).toHaveAttribute('href', url);
  await guest.goto(url);
  await expect(guest.getByRole('heading', {name: 'Two days', exact: true})).toBeVisible();
  for (const route of ['/privacy', '/terms', '/cookies']) {
    await guest.goto(route);
    await guest.reload();
    await expect(guest.locator('body')).toContainText(/explorers\.earth/i);
    await expect.poll(async () => (await guest.locator('body').innerText()).length).toBeGreaterThan(600);
    const placeholders = (await guest.locator('body').innerText()).match(/\[your [^\]]+\]/gi);
    expect.soft(placeholders, route + ' must use reviewed policy copy').toBeNull();
  }
});

// Measure the actual foreground against the first opaque surface in its ancestry.
async function contrast(locator: Locator) {
  await expect(locator).toBeVisible();
  return locator.evaluate(el => {
    function rgb(value: string) {
      return (value.match(/[\d.]+/g) ?? []).map(Number);
    }
    function light([r,g,b]: number[]) {
      const linear = (n: number) => n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4;
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    }
    const fg = light(rgb(getComputedStyle(el).color));
    for (let node: Element | null = el; node; node = node.parentElement) {
      const color = rgb(getComputedStyle(node).backgroundColor);
      if (color.length === 3 || color[3] === 1) {
        const bg = light(color);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      }
    }
    throw new Error('No opaque surface');
  });
}

test('[UAT-003] list title contrast', async ({session}) => {
  const ctx = await session('owner');
  const page = await ctx.newPage();
  for (const category of ['products', 'movies', 'books', 'games']) {
    const list = await listFixture(ctx, category);
    const title = 'A long title to check readability at narrow widths in ' + category;
    const details = category === 'products' ? {title, productUrl: 'https://example.org/catalog'} : {title};
    const resolved = await command(ctx.request, 'post', '/entities/resolve', {category, kind: 'manual', details});
    expect(resolved.ok(), category).toBeTruthy();
    const {entity} = await resolved.json();
    const response = await command(ctx.request, 'post', '/recommendations', {
      category, entityId: entity.id, collectionId: list.id, expectedCollectionRevision: list.revision
    });
    expect(response.status()).toBe(201);
    await page.goto(list.path);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => localStorage.setItem('dashboard-theme', value), theme);
      await page.reload();
      await expect(page.getByRole('heading', {name: list.title})).toBeVisible();
      expect(await page.locator('html').evaluate(e => e.classList.contains('dashboard-theme-dark'))).toBe(theme === 'dark');
      for (const width of [390, 1360]) {
        await page.setViewportSize({width, height: 844});
        const heading = page.getByRole('heading', {name: list.title});
        const item = page.getByText(title, {exact: true});
        const menu = page.getByRole('button', {name: 'More actions for ' + title});
        await menu.focus();
        await page.keyboard.press('Enter');
        const edit = page.getByRole('menuitem', {name: 'Edit'});
        const label = [category, theme, width].join(' ');
        for (const [name, target] of Object.entries({heading, item, edit})) {
          expect.soft(await contrast(target), label + ' ' + name).toBeGreaterThanOrEqual(4.5);
        }
        await menu.click();
      }
    }
  }
});
