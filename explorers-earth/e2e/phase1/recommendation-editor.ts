import type { BrowserContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { base, command, expect } from './fixtures';

type Category = 'apps' | 'products' | 'people' | 'movies';

/** One private owner recommendation per disposable variant. Exercise every edit through the UI. */
export async function recommendationEditor(ctx: BrowserContext, category: Category) {
  const key = randomUUID().slice(0, 8);
  const title = `Test ${category} ${key}`;
  const url = `https://example.invalid/${category}/${key}`;
  const details = category === 'apps' ? { title, appUrl: url }
    : category === 'products' ? { title, productUrl: url } : { title };
  async function create(path: string, body: object) {
    const response = await command(ctx.request, 'post', path, body);
    expect(response.ok(), `POST ${path} returned ${response.status()}`).toBeTruthy();
    return response.json();
  }
  const { collection } = await create('/collections', { category, title, slug: `test-${category}-${key}` });
  const { entity } = await create('/entities/resolve', { kind: 'manual', category, details });
  const { recommendation } = await create('/recommendations', {
    category, entityId: entity.id, collectionId: collection.id, expectedCollectionRevision: collection.revision,
  });
  const list = `/recommendations/${category}/${collection.id}`;
  const edit = `${list}/edit/${recommendation.id}`;
  const path = `${base}/recommendations/${recommendation.id}`;
  const editable = `${path}/editable`;
  const page = await ctx.newPage();
  const field = category === 'movies' ? page.getByPlaceholder('e.g. Vince Gilligan')
    : page.getByLabel(category === 'apps' ? 'Developer' : category === 'products' ? 'Brand' : 'Headline / Role', { exact: true });
  const saveButton = page.getByRole('button', { name: 'Save', exact: true });
  async function save() {
    const request = page.waitForResponse(res =>
      res.request().method() === 'PATCH' && new URL(res.url()).pathname === path);
    await saveButton.click();
    const response = await request;
    expect(response.ok(), `PATCH recommendation returned ${response.status()}`).toBeTruthy();
    await expect(page).toHaveURL(url => url.pathname === list);
    return response.request().postDataJSON();
  }
  async function read() {
    const response = await ctx.request.get(editable + '?status=active');
    expect(response.ok()).toBeTruthy();
    const { recommendation: value } = await response.json();
    expect(value).toMatchObject({ id: recommendation.id, category });
    return value;
  }
  return { page, edit, list, path, editable, field, saveButton, save, read, key,
    listId: collection.id as string, revision: recommendation.revision as number };
}
