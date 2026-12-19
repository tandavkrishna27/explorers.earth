import { test, expect } from '@playwright/test';
import { closeFixture, fixtureState, openFixture } from './setup/category-navigation';
import { createGuidesEditorFixture } from './setup/guides-editor-fixture';
import { commandKeySchema } from '../../tunes/shared/explorersContract';

test('Flow 9: Guides List and Timeline Section E2E', async ({ browser, baseURL }) => {
  const state = fixtureState();
  state.lists.guides = [];
  const handle = await openFixture(browser, baseURL!, state, { owner: true });
  const { page, context } = handle;
  const api = createGuidesEditorFixture();
  const failedResponses: string[] = [];
  const writes: Array<Promise<{ method: string; path: string; body: any; cookie?: string; key?: string }>> = [];
  const base = '/api/explorers/v1';
  try {
    await api.install(page);
    const ownerCookie = (await context.cookies()).find(cookie => cookie.name === 'better-auth.session_token');
    expect(ownerCookie).toBeDefined();
    page.on('response', response => {
      if (response.status() >= 400) failedResponses.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    page.on('request', request => {
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin !== baseURL || !url.pathname.startsWith(`${base}/`) || method === 'GET') return;
      writes.push(request.allHeaders().then(headers => ({ method, path: url.pathname,
        body: request.postDataJSON(), cookie: headers.cookie, key: headers['idempotency-key'] })));
    });

    await page.goto('/guides');
    await expect(page).toHaveURL(/\/recommendations\/guides$/);
    await page.getByRole('button', { name: /New guide/ }).first().click();

    const dialog = page.getByRole('dialog', { name: 'New guide', exact: true });
    await dialog.getByLabel('Title', { exact: true }).fill('Weekend in London');
    await dialog.getByLabel('Destination (optional)', { exact: true }).fill('London');
    await dialog.getByLabel('Days', { exact: true }).fill('3');
    await dialog.getByRole('button', { name: 'Create guide', exact: true }).click();

    await expect.poll(() => api.guides.length).toBe(1);
    const guide = api.guides[0];
    const guidePath = `${base}/collections/${guide.id}/guide`;
    await expect(page).toHaveURL(new RegExp(`/recommendations/guides/${guide.id}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Weekend in London', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Draft/ }).first()).toBeVisible();
    const days = page.getByRole('tablist', { name: 'Days' }).getByRole('tab');
    await expect(days).toHaveText(['Day 1', 'Day 2', 'Day 3']);

    await page.getByRole('button', { name: '+ Add day', exact: true }).click();
    await expect(days).toHaveText(['Day 1', 'Day 2', 'Day 3', 'Day 4']);
    await expect.poll(() => guide.sections.length).toBe(4);
    await page.reload();
    await expect(days).toHaveText(['Day 1', 'Day 2', 'Day 3', 'Day 4']);
    await expect(page.getByRole('region', { name: 'Day 4', exact: true })).toBeVisible();

    const commands = await Promise.all(writes);
    expect(commands.map(({ method, path }) => [method, path])).toEqual([
      ['POST', `${base}/collections`], ['PUT', guidePath],
      ...Array.from({ length: 4 }, () => ['POST', `${guidePath}/days`]),
    ]);
    expect(commands[0].body).toMatchObject({
      category: 'guides', title: 'Weekend in London', slug: guide.slug, visibility: 'private', publicationState: 'draft',
    });
    expect(commands[1].body.details).toMatchObject({ guideType: 'itinerary', numberOfDays: 3, place: { name: 'London' } });
    expect(commands.slice(1).map(command => command.body.revision)).toEqual([2, 3, 4, 5, 6]);
    for (const command of commands) {
      expect(command.cookie?.split('; ')).toContain(`${ownerCookie!.name}=${ownerCookie!.value}`);
      expect(commandKeySchema.safeParse(command.key).success).toBe(true);
    }
    expect(new Set(commands.map(command => command.key)).size).toBe(commands.length);
    expect(guide.publicationState).toBe('draft');
    expect(guide.details.place.name).toBe('London');
    expect(new Set(guide.sections.map(section => section.id)).size).toBe(4);
    expect(guide.sections.every(section => section.collectionId === guide.id)).toBe(true);
    expect(failedResponses).toEqual([]);
  } finally {
    await closeFixture(handle);
  }
});

// WP9 Task 15. The trip editor end to end against a stateful in-memory Guides API
// (setup/guides-editor-fixture.ts) behind the contained canonical session and account routes.
test.describe('Trip editor (WP9)', () => {
  test('create, add, move, label, delete days, phone add and reload', async ({ browser, baseURL }) => {
    const state = fixtureState();
    const handle = await openFixture(browser, baseURL!, state, { owner: true });
    const { page } = handle;
    const api = createGuidesEditorFixture();
    await api.install(page);    const day = (n: number) => page.getByRole('region', { name: `Day ${n}`, exact: true });
    const chips = page.getByRole('tablist', { name: 'Days' }).getByRole('tab');
    const toast = (text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
    const addNote = async (dayNumber: number, text: string) => {
      await page.getByRole('button', { name: `+ Add to Day ${dayNumber}`, exact: true }).click();
      const box = page.getByRole('combobox', { name: `Add to Day ${dayNumber}` });
      await expect(box).toBeFocused();
      await box.fill(text);
      await box.press('Enter');
      await expect(day(dayNumber).getByRole('listitem').filter({ hasText: text })).toBeVisible();
      await expect(box).toBeVisible();
      await expect(box).toHaveValue('');
      await box.press('Escape');
      await expect(box).toBeHidden();
    };
    try {
      // 1. New guide popup → editor with two days, starting as a draft.
      await page.goto('/recommendations/guides?new=1');
      const dialog = page.getByRole('dialog', { name: 'New guide' });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Title').fill('E2E Goa');
      await dialog.getByLabel('Days').fill('2');
      await dialog.getByRole('button', { name: 'Create guide' }).click();
      await expect.poll(() => api.guides.length).toBe(1);
      const guideId = api.guides[0].id;
      await expect(page).toHaveURL(new RegExp(`/recommendations/guides/${guideId}$`));
      await expect(page.getByRole('heading', { level: 1, name: 'E2E Goa' })).toBeVisible();
      await expect(chips).toHaveText(['Day 1', 'Day 2']);
      await expect(page.getByRole('button', { name: /Draft/ }).first()).toBeVisible();

      // 2. The smart box adds a note and stays open for the next one; Esc closes it.
      await addNote(1, 'Ferry at 7');

      // 3. Move a second note to Day 2 from its menu, then Undo puts it back.
      await addNote(1, 'Beach sunset');
      await page.getByRole('button', { name: 'Actions for Beach sunset' }).click();
      await page.getByRole('menuitem', { name: 'Move to day…' }).click();
      await page.getByRole('menuitem', { name: 'Day 2', exact: true }).click();
      await expect(toast('Moved to Day 2')).toBeVisible();
      await expect(day(2).getByText('Beach sunset')).toBeVisible();
      await toast('Moved to Day 2').getByRole('button', { name: 'Undo' }).click();
      await expect(day(1).getByText('Beach sunset')).toBeVisible();
      await expect(day(2).getByText('Beach sunset')).toHaveCount(0);

      // 4. A time label groups the day under headings.
      const ferry = day(1).getByRole('listitem').filter({ hasText: 'Ferry at 7' });
      await ferry.getByRole('button', { name: '+ time' }).click();
      await page.getByRole('menuitemradio', { name: 'Morning' }).click();
      await expect(day(1).getByRole('heading', { level: 4, name: 'Morning' })).toBeVisible();
      await expect(day(1).getByRole('heading', { level: 4, name: 'Any time' })).toBeVisible();
      await expect(day(1).locator('h4, li span[title]')).toHaveText(['Morning', 'Ferry at 7', 'Any time', 'Beach sunset']);

      // 5. Drag the note onto the Day 2 chip.
      await page.dragAndDrop('li:has-text("Beach sunset")', '[role="tablist"][aria-label="Days"] >> role=tab[name="Day 2"]');
      await expect(day(2).getByText('Beach sunset')).toBeVisible();
      await expect(day(1).getByText('Beach sunset')).toHaveCount(0);

      // 6. Delete Day 2, Undo restores it with its item; with one day left Delete day is disabled.
      await page.getByRole('button', { name: 'Day 2 options' }).click();
      await page.getByRole('menuitem', { name: 'Delete day' }).click();
      await expect(chips).toHaveText(['Day 1']);
      await toast('Day deleted').getByRole('button', { name: 'Undo' }).click();
      await expect(chips).toHaveText(['Day 1', 'Day 2']);
      await expect(day(2).getByText('Beach sunset')).toBeVisible();
      await page.getByRole('button', { name: 'Day 2 options' }).click();
      await page.getByRole('menuitem', { name: 'Delete day' }).click();
      await expect(chips).toHaveText(['Day 1']);
      await page.getByRole('button', { name: 'Day 1 options' }).click();
      await expect(page.getByRole('menuitem', { name: 'Delete day' })).toBeDisabled();
      await page.getByRole('button', { name: 'Day 1 options' }).click();

      // 7. Phone width: the bottom button adds to the selected day.
      await page.setViewportSize({ width: 375, height: 812 });
      const bottom = page.getByTestId('bottom-add-bar').getByRole('button', { name: 'Add to Day 1', exact: true });
      await expect(bottom).toBeVisible();
      await bottom.click();
      const box = page.getByRole('combobox', { name: 'Add to Day 1' });
      await expect(box).toBeVisible();
      await box.press('Escape');

      // 8. A reload reads back the persisted order and labels.
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.reload();
      await expect(chips).toHaveText(['Day 1']);
      await expect(day(1).locator('h4, li span[title]')).toHaveText(['Morning', 'Ferry at 7']);
      expect(api.guides[0].sections).toHaveLength(1);
      expect(api.guides[0].sections[0].blocks.items).toEqual([expect.objectContaining({ kind: 'note', text: 'Ferry at 7', timeLabel: 'morning' })]);
    } finally {
      await closeFixture(handle);
    }
  });
});
