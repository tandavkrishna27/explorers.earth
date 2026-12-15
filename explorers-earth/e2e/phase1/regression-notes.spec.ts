import { expect, test } from './fixtures';
import { recommendationEditor } from './recommendation-editor';

for (const category of ['apps', 'products', 'people'] as const) {
  const variant = category + ' keeps formatted My Thoughts until the owner clears it';
  test('[UAT-008] ' + variant, async ({ session, snapshot }) => {
    const { page, edit, editable, field, saveButton, save, read, key, revision } =
      await recommendationEditor(await session('owner'), category);
    const text = `I chose this ${category} entry for ${key}.`;
    const html = `<p><strong>${text}</strong></p>`;
    const rich = { version: 1, format: 'quill-html', html };
    const editor = page.locator('.bio-editor .ql-editor');
    const verifySaved = async (writes: number, cleared = false) => {
      expect(await snapshot('UAT-008', variant)).toMatchObject({
        savedHtml: cleared ? null : html, revision: String(revision + writes),
      });
      expect(await read()).toMatchObject({ revision: revision + writes, note: cleared ? null : rich });
    };
    const verifyVisible = async () => {
      await expect(editor).toHaveText(text);
      await expect(editor.locator('strong')).toHaveText(text);
    };

    await page.goto(edit);
    await expect(editor).toHaveText('');
    if (category === 'people') {
      const sectors = page.getByLabel('Sector', { exact: true });
      await expect(page.getByText('Loading sectors…')).toHaveCount(0);
      if (await sectors.locator('option').count() > 1) await sectors.selectOption({ index: 1 });
    }
    await editor.click();
    await editor.press('Control+b');
    await editor.pressSequentially(text);
    await verifyVisible();
    expect((await save()).note).toEqual(rich);
    await verifySaved(1);

    // Hold the real read, fail it once, and release the unmodified API on Retry.
    let held = false;
    const gate = Promise.withResolvers<void>();
    const detailRequest = (url: URL) => url.pathname === editable;
    await page.route(detailRequest, async route => {
      held = true;
      await gate.promise;
      await route.abort('failed');
    });
    try {
      await page.goto(edit, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => held).toBe(true);
      await expect(editor).toHaveCount(0);
      await expect(saveButton).toHaveCount(0);
    } finally { gate.resolve(); }
    const retry = page.getByRole('button', { name: /^Retry loading (app|product|person)$/ });
    await expect(retry).toBeVisible();
    await expect(saveButton).toHaveCount(0);
    await verifySaved(1);
    await page.unroute(detailRequest);
    await retry.click();
    await verifyVisible();
    await page.reload();
    await verifyVisible();
    await field.fill('Unrelated ' + key);
    expect(await save()).not.toHaveProperty('note');
    await verifySaved(2);
    await page.goto(edit);
    await expect(field).toHaveValue('Unrelated ' + key);
    await verifyVisible();
    await editor.click();
    await editor.press('Control+a');
    await editor.press('Backspace');
    await expect(editor).toHaveText('');
    expect((await save()).note).toBeNull();
    await verifySaved(3, true);
    await page.goto(edit);
    await expect(editor).toHaveText('');
    await expect(field).toHaveValue('Unrelated ' + key);
  });
}
