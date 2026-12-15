import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Quill from 'quill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n';
import { appViewModel } from '../../AppsAndTools/api/appsViewModel';
import { productViewModel } from '../../Products/api/productsViewModel';
import { personViewModel } from '../../People/api/peopleViewModel';
import AddAppPage from '../../AppsAndTools/components/dashboard/AddAppPage';
import AddProductPage from '../../Products/components/dashboard/AddProductPage';
import AddPersonPage from '../../People/components/dashboard/AddPersonPage';

// Real owner adapters, forms, Quill and combobox. Control only the read and write boundaries.
const fixture = vi.hoisted(() => ({
  content: undefined as unknown, loading: false, error: undefined as Error | undefined,
  refetch: vi.fn(), update: vi.fn(), terms: [] as { id: string; label: string }[], optionsLoading: false,
}));
vi.mock('../../AppsAndTools/hooks/useAppsOwner', () => ({ useAppsOwner: () => fixture, invalidateApps: vi.fn() }));
vi.mock('../../Products/hooks/useProductsOwner', () => ({ useProductsOwner: () => fixture, invalidateProducts: vi.fn() }));
vi.mock('../../People/hooks/usePeopleOwner', () => ({ usePeopleOwner: () => fixture, invalidatePeople: vi.fn() }));
vi.mock('../../AppsAndTools/api/query', () => ({ useAppsCommands: () => ({}) }));
vi.mock('../../Products/api/query', () => ({ useProductsCommands: () => ({}) }));
vi.mock('../../People/api/query', () => ({ usePeopleCommands: () => ({}) }));
vi.mock('../../AppsAndTools/api/appsClient', () => ({ AppsClient: { updateRecommendation: fixture.update } }));
vi.mock('../../Products/api/productsClient', () => ({ ProductsClient: { updateRecommendation: fixture.update } }));
vi.mock('../../People/api/peopleClient', () => ({ PeopleClient: {
  updateRecommendation: fixture.update,
  readSectorCatalog: async () => ({ category: 'people', state: 'UNCONFIGURED', items: [] }),
} }));
vi.mock('../../AppsAndTools/components/dashboard/AppEnrichmentPanel', () => ({
  default: ({ manualDirty }: { manualDirty: boolean }) => manualDirty ? <p>Unsaved manual changes</p> : null,
}));
vi.mock('../../../lib/curatedTaxonomy', () => ({
  useCuratedCatalog: () => ({ terms: fixture.terms, loading: fixture.optionsLoading, unconfigured: false, error: null }),
}));

const cases = [
  { category: 'apps', kind: 'app', Page: AddAppPage, model: appViewModel, field: 'Developer', label: 'Communication',
    details: { effectiveAppDetails: { appUrl: 'https://example.org/app', developer: null, logoUrl: null,
      description: null, downloadUrl: null, priceTier: null, platforms: [] }, appScreenshots: { screenshotMediaIds: [] } } },
  { category: 'products', kind: 'product', Page: AddProductPage, model: productViewModel, field: 'Brand', label: 'Audio',
    details: { effectiveProductDetails: { productUrl: 'https://example.org/product', brand: null, logoUrl: null,
      description: null, specifications: [], imageUrls: [] }, productOffer: { price: null, currencyCode: null, buyUrl: null, affiliateDisclosed: false } } },
  { category: 'people', kind: 'person', Page: AddPersonPage, model: personViewModel, field: 'Headline / Role', label: '',
    details: { effectivePersonDetails: { usernameHandle: null, headline: null, locationText: null, avatarUrl: null,
      primaryPlatform: null, socialUrls: {}, skillsTags: [], externalFollowerCountText: null } } },
] as const;
const rich = { version: 1, format: 'quill-html', html: '<p><strong>α and café</strong></p>' };
const other = { id: 'other', label: 'Other' };

beforeEach(() => {
  fixture.loading = false;
  fixture.error = undefined;
  fixture.terms = [];
  fixture.optionsLoading = false;
  fixture.update.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

for (const { category, kind, Page, model, field, details, label } of cases) {
  const tree = () => <StrictMode><MemoryRouter initialEntries={['/list/edit/item']}><Routes>
    <Route path={`/:listId/edit/:${kind}Id`} element={<Page />} />
    <Route path="*" element={<p>Saved</p>} />
  </Routes></MemoryRouter></StrictMode>;
  const stored = { id: 'stored', label, slug: 'old-label', unavailable: false };
  function load(note: unknown, term = stored) {
    const detail = { id: 'item', category, entity: { kind }, displayTitle: 'Test', userRating: null, mediaIds: [], note,
      ...details, ...(category !== 'people' ? { curatedTerm: { term } } : {}) };
    const row = model(detail as never, { recommendationId: 'item', collectionId: 'list', displayOrder: 0 } as never);
    fixture.content = { view: { lists: [{ documentId: 'list', [`recommended_${category}`]: [row] }] },
      details: new Map([['item', { detail }]]) };
    return row;
  }
  const save = async () => {
    const button = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(fixture.update).toHaveBeenCalledTimes(1));
    return fixture.update.mock.calls[0][1];
  };

  describe(`UAT-008 · ${category}`, () => {
    it('survives a slow read and omits untouched rich text from unrelated writes', async () => {
      fixture.loading = true;
      load(undefined);
      const view = render(tree());
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      fixture.loading = false;
      expect(load(rich).user_recommendation_note).toEqual(rich);
      view.rerender(tree());
      expect(view.container.querySelector('.ql-editor')?.innerHTML).toBe(rich.html);
      expect(screen.queryByText('Unsaved manual changes')).toBeNull();
      fireEvent.change(screen.getByLabelText(field), { target: { value: 'Unrelated' } });
      expect(await save()).not.toHaveProperty('note');
    });

    it('blocks a malformed read and lets retry restore the stored note', async () => {
      load({ html: 'unreadable' });
      const view = render(tree());
      expect(screen.getByRole('alert')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Retry loading/ })); });
      expect(fixture.refetch).toHaveBeenCalled();
      load(rich);
      view.rerender(tree());
      expect(view.container.querySelector('.ql-editor')?.innerHTML).toBe(rich.html);
      expect(fixture.update).not.toHaveBeenCalled();
    });

    it('omits legacy text reformatted by Quill during initialization', async () => {
      load('<p><b>Legacy</b></p>');
      const view = render(tree());
      expect(view.container.querySelector('.ql-editor strong')?.textContent).toBe('Legacy');
      expect(await save()).not.toHaveProperty('note');
    });

    it('keeps formatted text after a failed save and clears only by explicit action', async () => {
      load(rich);
      const view = render(tree());
      const quill = Quill.find(view.container.querySelector('.ql-container')!) as Quill;
      expect(quill.root.innerHTML).toBe(rich.html);
      await act(async () => { quill.insertText(0, 'Edited ', 'bold', true, 'user'); });
      fixture.update.mockRejectedValueOnce(new Error('Could not save'));
      const edited = quill.root.innerHTML;
      expect((await save()).note).toEqual({ ...rich, html: edited });
      await screen.findByRole('alert');
      expect(quill.root.innerHTML).toBe(edited);
      fixture.update.mockClear();
      await act(async () => { quill.setText('', 'user'); });
      expect((await save()).note).toBeNull();
    });
  });

  if (category === 'people') continue;
  describe(`UAT-017 · ${category} / ${label}`, () => {
    it('retains the selected term in the owner view for category filtering', () => {
      const row = load(null);
      const key = category === 'apps' ? 'app_category' : 'product_category';
      expect(row).toMatchObject({ [key]: { documentId: stored.id, name: label, slug: stored.slug } });
    });

    it('shows the saved label before options load and preserves the ID on an unrelated edit', async () => {
      load(null);
      fixture.optionsLoading = true;
      const view = render(tree());
      const box = screen.getByRole('combobox', { name: 'Category' });
      expect(box).toHaveValue(label);
      fixture.terms = [other, { ...stored, label: 'Updated label' }];
      fixture.optionsLoading = false;
      view.rerender(tree());
      expect(box).toHaveValue('Updated label');
      fireEvent.change(screen.getByLabelText(field), { target: { value: 'Unrelated' } });
      expect(await save()).not.toHaveProperty('curatedTermId');
    });

    it('retains a changed choice through a late options refresh', async () => {
      load(null);
      fixture.terms = [stored, other];
      const view = render(tree());
      const box = screen.getByRole('combobox', { name: 'Category' });
      expect(box).toHaveValue(label);
      fireEvent.focus(box);
      fireEvent.mouseDown(screen.getByRole('option', { name: 'Other' }));
      fixture.terms = [other, stored];
      view.rerender(tree());
      expect(box).toHaveValue('Other');
      expect((await save()).curatedTermId).toBe(other.id);
    });

    it('explains retained retired choices even when the catalog is empty', async () => {
      load(null, { ...stored, unavailable: true });
      render(tree());
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue(`${label} (no longer available)`);
      expect(await save()).not.toHaveProperty('curatedTermId');
    });
  });
}
