import { base, expect, test } from './fixtures';
import { recommendationEditor } from './recommendation-editor';

// IDs from the reviewed curated catalog. A matching label alone does not establish identity.
export const taxonomyCases = ([
  ['apps', 'Communication', 'bf8f1e44-b026-589f-bc02-cd17863f3f56'],
  ['products', 'Audio', 'bc4c6636-9e1e-5bd1-a1ff-4ce4493f6e0f'],
] as const).map(([category, label, id]) => {
  const variant = `${category} retains ${label} across edits`;
  const run: Parameters<typeof test>[2] = async ({ session, snapshot }) => {
    const { page, edit, field, save, read, revision, key } =
      await recommendationEditor(await session('owner'), category);
    const box = page.getByRole('combobox', { name: 'Category', exact: true });
    const selected = page.getByRole('option', { name: label, exact: true });
    const verifySaved = async (writes: number) => {
      expect(await snapshot('UAT-017', variant)).toMatchObject({ curatedTermId: id, revision: String(revision + writes) });
      expect(await read()).toMatchObject({ revision: revision + writes, curatedTerm: { term: { id, label } } });
    };

    await page.goto(edit);
    await box.fill(label);
    await selected.click();
    await expect(box).toHaveValue(label);
    expect((await save()).curatedTermId).toBe(id);
    await verifySaved(1);

    const catalog = (url: URL) => url.pathname === base + '/catalog/taxonomy' && url.searchParams.get('category') === category;
    const gate = Promise.withResolvers<void>();
    let held = false;
    await page.route(catalog, async route => {
      held = true;
      await gate.promise;
      await route.continue();
    });
    try {
      await page.goto(edit, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => held).toBe(true);
      await expect(box).toHaveValue(label);
      await expect(box).toBeDisabled();
    } finally { gate.resolve(); }
    await expect(box).toBeEnabled();
    await expect(box).toHaveValue(label);
    await page.unroute(catalog);
    await field.fill('Updated ' + key);
    expect(await save()).not.toHaveProperty('curatedTermId');
    await verifySaved(2);
    await page.goto(edit);
    await page.reload();
    await expect(field).toHaveValue('Updated ' + key);
    await expect(box).toBeEnabled();
    await expect(box).toHaveValue(label);
    await box.fill(label);
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    await expect(selected).toHaveAttribute('id', new RegExp(id + '$'));
    await box.press('Escape');
    await expect(box).toHaveValue(label);
  };
  return { variant, run };
});
