import type { BrowserContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { command, expect } from './fixtures';

export async function listFixture(ctx: BrowserContext, category: string) {
  const title = 'My list of ' + category;
  const slug = 'fixture-' + randomUUID();
  const description = 'Original description';
  const response = await command(ctx.request, 'post', '/collections', {category, title, slug, description});
  expect(response.status()).toBe(201);
  const {collection} = await response.json();
  return {title, description, slug, id: collection.id, revision: collection.revision, path: '/recommendations/' + category + '/' + collection.id};
}
