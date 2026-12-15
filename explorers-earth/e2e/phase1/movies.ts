import type { Page } from '@playwright/test';
import { base, command, expect, test } from './fixtures';
import { recommendationEditor } from './recommendation-editor';

export const movieCase: Parameters<typeof test>[2] = async ({ session, snapshot }) => {
  const ctx = await session('owner');
  const { page, path, edit, list, listId, field, save, read, revision } = await recommendationEditor(ctx, 'movies');
  const variant = 'sequential movie edits and links';
  const openDetails = async (tab: Page) => {
    await tab.getByText('Edit details', { exact: true }).click();
    return tab.getByPlaceholder('e.g. Vince Gilligan');
  };
  const editor = page.locator('.bio-editor .ql-editor');
  await page.goto(edit);
  await openDetails(page);
  await field.fill('Director one');
  await editor.pressSequentially('A first impression.');
  expect((await save()).expectedRevision).toBe(revision);

  await page.goto(edit);
  await expect(await openDetails(page)).toHaveValue('Director one');
  await expect(editor).toHaveText('A first impression.');
  await field.fill('Director two');
  // Lose the response only after the actual write commits, then replay that exact intent.
  let lostKey: string | undefined;
  await page.route(url => url.pathname === path, async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    lostKey = route.request().headers()['idempotency-key'];
    await route.abort('failed');
  }, { times: 1 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unable to save content', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('Director two');
  expect(lostKey).toBeTruthy();
  const retried = page.waitForRequest(request => new URL(request.url()).pathname === path && request.method() === 'PATCH');
  expect((await save()).expectedRevision).toBe(revision + 1);
  await page.getByRole('button', { name: 'Keep Draft', exact: true }).click();
  expect((await retried).headers()['idempotency-key']).toBe(lostKey);
  expect(await read()).toMatchObject({ revision: revision + 2, effectiveMovieDetails: { director: 'Director two' } });
  expect(await snapshot('UAT-002', variant)).toMatchObject({ revision: String(revision + 2), savedHtml: '<p>A first impression.</p>' });

  const targets: { id: string; title: string }[] = [];
  for (const category of ['places', 'places', 'guides', 'guides']) {
    const title = `Target ${category} ${targets.length}`;
    const result = await command(ctx.request, 'post', '/collections', { category, title, slug: `target-${category}-${targets.length}` });
    expect(result.ok()).toBeTruthy();
    targets.push((await result.json()).collection);
  }
  const manage = page.getByRole('tab', { name: 'Manage', exact: true });
  await manage.click();
  const panel = page.getByRole('tabpanel', { name: 'Manage' });
  for (const target of targets) {
    await panel.getByRole('button', { name: 'Attach', exact: true }).click();
    const response = page.waitForResponse(res => res.request().method() === 'POST'
      && new URL(res.url()).pathname === `${base}/collections/${listId}/links`);
    await page.getByRole('option', { name: target.title, exact: true }).click();
    expect((await response).status()).toBe(201);
    await expect(panel.getByRole('button', { name: 'Detach ' + target.title, exact: true })).toBeVisible();
  }
  await page.reload();
  await manage.click();
  await expect(panel.getByRole('button', { name: /^Detach / })).toHaveCount(4);
  for (const target of targets) {
    await expect(panel.getByRole('button', { name: 'Detach ' + target.title, exact: true })).toHaveCount(1);
  }
  const persisted = await ctx.request.get(`${base}/collections/${listId}/editable?status=active`);
  expect(persisted.ok()).toBeTruthy();
  const actual = (await persisted.json()).collection.linkedLists.map((link: { collection: { id: string } }) => link.collection.id);
  expect(actual.sort()).toEqual(targets.map(target => target.id).sort());

  await page.goto(edit);
  await expect(await openDetails(page)).toHaveValue('Director two');
  const second = await ctx.newPage();
  await second.goto(edit);
  const pending = await openDetails(second);
  await pending.fill('Draft in second tab');
  await field.fill('Saved in first tab');
  await save();
  const rejected = second.waitForResponse(res => new URL(res.url()).pathname === path && res.request().method() === 'PATCH');
  await second.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await rejected).status()).toBe(409);
  await expect(pending).toHaveValue('Draft in second tab');
  const compare = second.getByRole('link', { name: /Compare latest version/ });
  await expect(compare).toBeVisible();
  const opened = ctx.waitForEvent('page');
  await compare.click();
  const latest = await opened;
  const updated = await openDetails(latest);
  await expect(updated).toHaveValue('Saved in first tab');
  const draft = await pending.inputValue();
  await expect(second.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(0);
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(second).toHaveURL(url => url.pathname === list);
  await updated.fill(draft);
  await latest.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(latest).toHaveURL(url => url.pathname === list);
  await latest.goto(edit);
  await expect(await openDetails(latest)).toHaveValue(draft);
  expect(await read()).toMatchObject({ revision: revision + 4, effectiveMovieDetails: { director: draft } });
  expect(await snapshot('UAT-002', variant)).toMatchObject({ revision: String(revision + 4), savedHtml: '<p>A first impression.</p>' });
};
