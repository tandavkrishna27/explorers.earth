import type {BrowserContext, Locator} from '@playwright/test';
import {expect} from './fixtures';
import {itinerary} from './guide-seed';

type Fixtures = {session: (role: 'owner') => Promise<BrowserContext>};

export async function navigationCase({session}: Fixtures) {
 const page = await (await session('owner')).newPage();
 await page.goto('/recommendations/books');
 const sidebar = page.locator('#dashboard-sidebar');
 const collapse = page.getByRole('button', {name: 'Close navigation menu'});
 await expect(collapse).toHaveAttribute('aria-expanded', 'true');
 await collapse.press('Enter');
 const expand = page.getByRole('button', {name: 'Open navigation menu'});
 await expect(expand).toHaveAttribute('aria-expanded', 'false');
 await expect(expand).toBeFocused();
 const links = ['Home', 'Profile', 'Recommendations', 'Analytics', 'Settings'];
 const current = sidebar.locator('[aria-current="page"]');
 await expect(current).toHaveAccessibleName('Recommendations');
 async function checkFocusOrder() {
  await sidebar.getByRole('link', {name: 'Home'}).focus();
  for (const name of links) {
   const link = sidebar.getByRole('link', {name, exact: true});
   await expect(link).toBeFocused();
   await page.keyboard.press('Tab');
  }
 }
 await checkFocusOrder();
 for (const name of links) {
  await sidebar.getByRole('link', {name, exact: true}).press('Enter');
  await expect(page).toHaveURL('/' + name.toLowerCase());
  await expect(current).toHaveAccessibleName(name);
 }
 await expand.press('Enter');
 await expect(collapse).toHaveAttribute('aria-expanded', 'true');
 await expect(current).toHaveAccessibleName('Settings');
 await checkFocusOrder();
}

export async function popupCase({session}: Fixtures) {
 const ctx = await session('owner');
 const page = await ctx.newPage();
 const guide = await itinerary(ctx);
 async function dismiss(trigger: Locator, choice: Locator) {
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(choice).toBeVisible();
  await choice.focus();
  await page.keyboard.press('Escape');
  await expect(choice).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
 }
 await page.goto('/recommendations/books');
 await dismiss(page.locator('#dashboard-sidebar').getByRole('button', {name: 'Account'}),
  page.getByRole('button', {name: 'View public profile'}));
 const visibility = page.locator('button[data-kind="category"]');
 await expect(visibility).not.toHaveAttribute('aria-disabled', 'true');
 const before = await visibility.getAttribute('data-value');
 await dismiss(visibility, page.getByRole('menuitemradio', {name: /Hidden/i}));
 await expect(visibility).toHaveAttribute('data-value', before!);
 await page.goto(guide.path);
 const day = page.getByRole('region', {name: 'Day 2'});
 await day.getByRole('button', {name: /Add to Day 2/}).click();
 const draft = day.getByRole('combobox', {name: 'Add to Day 2'});
 await draft.fill('Unsaved itinerary note');
 await dismiss(day.getByRole('button', {name: 'Day 2 options'}),
  page.getByRole('menuitem', {name: 'Duplicate day'}));
 const header = page.locator('.dashboard-header');
 await dismiss(header.locator('button[aria-expanded]').filter({hasText: 'Guides'}),
  header.getByRole('button', {name: 'Books', exact: true}));
 await expect(page).toHaveURL(guide.path);
 await expect(draft).toHaveValue('Unsaved itinerary note');
}
