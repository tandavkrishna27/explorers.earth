import type { Page } from '@playwright/test';
import { test, expect, base } from './fixtures';
import { listFixture } from './list-fixture';
import { taxonomyCases } from './taxonomy';
import { movieCase } from './movies';

for (const {variant, run} of taxonomyCases) test('[UAT-017] ' + variant, run);
test('[UAT-002] sequential movie edits and links', movieCase);

test('[UAT-007] Manage round trip', async ({session}) => {
  test.setTimeout(180_000);
  const ctx = await session('owner');
  const page = await ctx.newPage();
  for (const category of ['places', 'movies', 'games', 'apps', 'products', 'people', 'books', 'guides']) {
    await test.step(category, async () => {
      console.info('Manage case', category);
      const {id, path, slug, title, description} = await listFixture(ctx, category);
      const manage = page.getByText('Manage', {exact: true});
      const name = page.getByLabel(/^(List|Guide) name$/);
      const text = page.getByRole('textbox', {name: 'Description', exact: true});
      const url = page.getByLabel('List URL', {exact: true});
      await page.goto(path);
      await manage.click();
      await expect(name).toHaveValue(title);
      await expect(text).toHaveValue(description);
      await expect(url).toHaveValue(slug);
      const next = 'Edited ' + category;
      await text.fill(next);
      const saved = page.waitForResponse(r => r.url().endsWith('/collections/' + id) && r.request().method() === 'PATCH');
      await page.getByRole('button', {name: 'Save details'}).click();
      expect((await saved).ok()).toBeTruthy();
      await page.reload();
      await manage.click();
      await expect(name).toHaveValue(title);
      await expect(text).toHaveValue(next);
      await expect(url).toHaveValue(slug);
    });
  }
});

async function manual(page: Page, path: string, title: string) {
  await page.goto(path + '/add');
  await page.getByRole('button', {name: /add manually/i}).click();
  await page.getByLabel('Place name').fill(title);
}
async function savePlace(page: Page, path: string, title: string) {
  const result = page.waitForResponse(r => r.url().endsWith(base + '/recommendations') && r.request().method() === 'POST');
  await page.getByRole('button', {name: 'Save', exact: true}).click();
  const response = await result;
  expect(response.ok()).toBeTruthy();
  const created = {key: response.request().headers()['idempotency-key'], id: (await response.json()).recommendation.id};
  await expect(page).toHaveURL(url => url.pathname === path);
  await page.reload();
  await expect(page.getByText(title, {exact: true})).toHaveCount(1);
  return created;
}

test('[UAT-009] manual and catalog place save', async ({session}) => {
  const ctx = await session('owner');
  const {path} = await listFixture(ctx, 'places');
  const page = await ctx.newPage();
  await manual(page, path, 'Manual venue');
  await savePlace(page, path, 'Manual venue');
  await page.goto(path + '/add');
  await page.getByPlaceholder('Search a place or paste coordinates').fill('Fixture museum');
  await page.getByText('Fixture museum', {exact: true}).click();
  await expect(page.getByLabel('Address', {exact: true})).toHaveValue('8 Museum Road');
  // The SDK supplies the catalog details. Today the owner saves an independent Place.
  // Drop the HTTP response only after the database has committed the creation.
  let original: {key: string; id: string} | undefined;
  await page.route(url => url.pathname === base + '/recommendations', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    original = {key: route.request().headers()['idempotency-key'], id: (await response.json()).recommendation.id};
    await route.abort('failed');
  }, {times: 1});
  await page.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(page.getByText(/Couldn't confirm the save/)).toBeVisible();
  await expect(page.getByLabel('Place name')).toHaveValue('Fixture museum');
  expect(original?.key).toBeTruthy();
  const retry = await savePlace(page, path, 'Fixture museum');
  expect(retry).toEqual(original);
  await expect(page.getByText('Manual venue', {exact: true})).toHaveCount(1);
});

test('[UAT-010] correct invalid place fields', async ({session}) => {
  const ctx = await session('owner');
  const {path} = await listFixture(ctx, 'places');
  const page = await ctx.newPage();
  await manual(page, path, 'Corrected venue');
  const saves: string[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().endsWith(base + '/recommendations')) saves.push(r.url());
  });
  await page.getByLabel('Longitude').fill('2');
  for (const [field, invalid, valid] of [
    [/Latitude/, '91', '0'], [/Longitude/, '181', '31'], [/website/, 'bad url', 'https://example.org'],
  ] as const) {
    const input = page.getByLabel(field);
    await input.fill(invalid);
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Place name')).toHaveValue('Corrected venue');
    await input.fill(valid);
  }
  expect(saves).toHaveLength(0);
  await savePlace(page, path, 'Corrected venue');
  expect(saves).toHaveLength(1);

  await page.getByText('Corrected venue', {exact: true}).click();
  await expect(page.getByLabel(/website/)).toHaveValue('https://example.org');
  await page.getByLabel(/website/).fill('invalid');
  await page.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(page.getByLabel(/website/)).toBeFocused();
  await page.reload();
  await expect(page.getByLabel(/website/)).toHaveValue('https://example.org');
  await expect(page.getByLabel('Latitude')).toHaveValue('0');
  await page.getByLabel('Longitude').fill('32');
  const before=page.url();
  const save=page.getByRole('button',{name:'Save',exact:true});
  const cancel=page.waitForEvent('dialog');
  const pending=save.click();
  const prompt=await cancel;
  expect(prompt.message()).toContain('Other lists keep the original location');
  await prompt.dismiss();
  await pending;
  await expect(page).toHaveURL(before);
  await expect(page.getByLabel('Longitude')).toHaveValue('32');
  page.once('dialog',dialog=>dialog.accept());
  const replaced=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/replacement'));
  await page.getByRole('button', {name: 'Save', exact: true}).click();
  expect((await replaced).status()).toBe(201);
  await expect(page).toHaveURL(url => url.pathname === path);
  await page.getByText('Corrected venue', {exact: true}).click();
  await expect(page.getByLabel('Longitude')).toHaveValue('32');
  await expect(page.getByLabel(/website/)).toHaveValue('https://example.org');
});
