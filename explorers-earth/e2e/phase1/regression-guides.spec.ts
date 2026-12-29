import {test, expect, command, base} from './fixtures';
import {itinerary, nairobi, visit} from './guide-seed';

test('[UAT-004] hub and editor counts', async ({session}) => {
 const ctx = await session('owner');
 const page = await ctx.newPage();
 await page.setViewportSize({width:768,height:900});
 const guide = await itinerary(ctx);
 const check = async (stops: string) => {
  await page.goto(guide.path);
  await page.reload();
  await expect(page.getByRole('heading', {name: 'Two days'})).toBeVisible();
  await expect(page.getByText(stops, {exact: false}).first()).toBeVisible();
  await page.getByRole('button', {name: /Back to Guides/i}).click();
  const card=page.getByTestId('list-card').filter({hasText:'Two days'});
  await expect(card).toContainText(stops);
  const name=card.getByRole('link',{name:'Two days',exact:true});
  await expect(name).toBeVisible();
  expect((await name.boundingBox())?.width).toBeGreaterThan(24);
  const menu=card.getByRole('button',{name:'More actions for Two days',exact:true});
  await expect(menu).toBeVisible();
  const bounds=(await card.boundingBox())!;
  const menuBounds=(await menu.boundingBox())!;
  expect(menuBounds.y-bounds.y).toBeLessThan(24);
  expect(bounds.x+bounds.width-menuBounds.x-menuBounds.width).toBeLessThan(24);
  await expect(page.getByRole('region',{name:'Topics'})).toHaveCount(0);
 };
 await check('0 stops');
 await guide.add(1, {kind: 'note', text: 'Departure'});
 await check('0 stops');
 await guide.add(1, visit('Meridian', 0));
 await check('1 stop');
 await guide.add(2, visit('East', 115.2));
 await check('2 stops');
});

test('[UAT-005] recommendation title', async ({session, snapshot}) => {
 const ctx = await session('owner');
 const {collectionId, recommendationId} = await nairobi(ctx);
 const guide = await itinerary(ctx);
 const page = await ctx.newPage();
 await page.goto(guide.path);
 await page.getByRole('tab', {name: 'Day 2'}).click();
 const day = page.getByRole('region', {name: 'Day 2'});
 await day.getByRole('button', {name: '+ Add to Day 2', exact: true}).click();
 const add = page.getByRole('dialog', {name: 'Add to Day 2', exact: true});
 await add.getByRole('combobox', {name: 'Add', exact: true}).selectOption('lists');
 await add.getByRole('combobox', {name: 'Add to Day 2', exact: true}).fill('Chosen venue');
 await add.getByRole('option', {name: /Chosen venue.*Places/i}).click();
 await expect(add).toHaveCount(0);
 await expect(day).toContainText('Chosen venue');
 await page.reload();
 await expect(day).toContainText('Chosen venue');
 const sections = (await snapshot('UAT-005', 'recommendation title')).sections;
 expect(sections.find(s => s.collection_id === guide.id && s.display_order === 1)?.blocks.items)
  .toMatchObject([{ref: {collectionId, recommendationId}, snapshot: {title: 'Chosen venue'}}]);
});

test('[UAT-014] exact source and back', async ({session}) => {
 const ctx = await session('owner');
 const ref = await nairobi(ctx);
 const guide = await itinerary(ctx);
 await guide.add(2, {kind: 'listItem', ref});
 const page = await ctx.newPage();
 await page.goto(guide.path);
 const day = page.getByRole('tab', {name: 'Day 2'});
 const ready = async () => {
  await expect(day).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button',{name:'Actions for Chosen venue'})).toBeVisible();
 };
 const open = async () => {
  await page.getByRole('button', {name: 'Actions for Chosen venue'}).click();
  await page.getByRole('menuitem', {name: 'Open source item'}).click();
  await expect(page).toHaveURL('/recommendations/places/' + ref.collectionId + '?item=' + ref.recommendationId);
 };
 await day.click();
 await ready();
 await open();
 await expect(page.locator('body')).toContainText('Chosen venue');
 await expect(page.locator('[aria-current="true"]')).toContainText('Chosen venue');
 await page.goBack();
 await ready();
 await open();
 await expect(page.locator('[aria-current="true"]')).toContainText('Chosen venue');
 await page.getByRole('button', {name: /Back to Guides/i}).click();
 await ready();
 const path = '/recommendations/' + ref.recommendationId;
 const read = await ctx.request.get(base + path + '/editable');
 expect(read.ok()).toBeTruthy();
 const {recommendation} = await read.json();
 expect((await command(ctx.request, 'delete', path, {expectedRevision: recommendation.revision})).ok()).toBeTruthy();
 await open();
 await expect(page.getByRole('status').filter({hasText: 'Source item unavailable'})).toBeVisible();
 await expect(page.getByText('Chosen venue')).toHaveCount(0);
 await page.goBack();
 await ready();
});
