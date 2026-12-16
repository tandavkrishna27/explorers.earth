import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Category, ContentFilter } from '../../../../tunes/shared/admin/records';
import { at, group, list, lookup, openApp, river, status } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const detail = { ...list, description: 'Shallow water and a picnic bench.', details: {}, parents: [] };

it('lists all categories and identifies the units behind each count', async () => {
  const labels: Record<Category, string> = {
    places: 'Places', guides: 'Guides', movies: 'Movies & Shows', books: 'Books',
    games: 'Games', apps: 'Apps & Tools', products: 'Products', people: 'People',
  };
  const items = Object.keys(labels).map((category, index) => ({
    ...list, id: String(index), category: category as Category, title: 'Item ' + index,
    type: index === 1 ? 'guide' : index === 2 ? 'recommendation' : 'list',
    size: index === 1 ? 1 : 2,
  }));
  openApp('/content', { '/content/query': { ...group(items), restrictedCount: null } });
  await screen.findByRole('link', { name: 'Item 0' });
  const table = screen.getByRole('table', { name: 'Content results' });
  for (const category of Object.values(labels)) expect(within(table).getByRole('cell', { name: category })).toBeVisible();
  for (const unit of ['1 section', '2 collections', '2 recommendations']) expect(within(table).getAllByText(unit)[0]).toBeVisible();
  expect(within(table).getAllByText(river.name)[0]).toBeVisible();
  expect(within(table).getAllByText('Published')[0]).toBeVisible();
  expect(within(table).getAllByText('Public')[0]).toBeVisible();
});

it('resets pagination when a header changes sort and sends its indicated direction', async () => {
  const { requests } = openApp('/content', {
    '/content/query': ({ cursor }: ContentFilter) => ({
      ...group([list]), total: 26, restrictedCount: null, next: cursor ? null : 'next',
    }),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2')).toBeVisible();
  const titleSort = screen.getByRole('button', { name: 'Title' });
  titleSort.focus();
  fireEvent.click(titleSort);
  expect(screen.getByRole('columnheader', { name: 'Title' })).toHaveAttribute('aria-sort', 'ascending');
  expect(titleSort).toHaveFocus();
  expect(requests.filter(r => r.route === '/content/query').at(-1)?.json).toEqual({ sort: 'title', direction: 'asc' });
  expect(await screen.findByText('Page 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Title' }));
  expect(await screen.findByRole('columnheader', { name: 'Title' })).toHaveAttribute('aria-sort', 'descending');
  expect(requests.filter(r => r.route === '/content/query').at(-1)?.json).toEqual({ sort: 'title', direction: 'desc' });
});

it('opens the selected revision and restores filter, page, scroll and selection after detail', async () => {
  const { requests } = openApp('/content', {
    '/content/query': ({ cursor }: ContentFilter) => ({
      ...group(cursor ? [list] : [{ ...list, title: 'Lake' }]), total: 26, restrictedCount: null, next: cursor ? null : 'next',
    }),
    '/content/detail': detail,
    '/public-view': {
      guestVisible: true, preview: null, url: null, qrUrl: null, observedAt: at, eligibleParents: [], checks: [],
    },
  });
  fireEvent.click(await screen.findByText('Filters', { selector: 'summary' }));
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'places' } });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search content' }), { target: { value: 'water' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  const selected = await screen.findByRole('link', { name: list.title });
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(240);
  fireEvent.click(selected);
  const description = await screen.findByText(detail.description);
  const preview = await screen.findByRole('heading', { name: 'Guest preview' });
  expect(description.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(requests.find(r => r.route === '/content/detail')?.json).toEqual({
    id: list.id, type: list.type, version: list.version, accountId: river.id,
  });
  fireEvent.click(screen.getByRole('link', { name: 'Back to content' }));
  const restored = await screen.findByRole('link', { name: list.title });
  await waitFor(() => expect(restored).toHaveFocus());
  expect(restored).toHaveAttribute('data-selected');
  expect(document.documentElement.scrollTop).toBe(240);
  expect(screen.getByLabelText('Category')).toBeVisible();
  expect(screen.getByLabelText('Category')).toHaveValue('places');
  expect(screen.getByRole('searchbox', { name: 'Search content' })).toHaveValue('water');
  expect(screen.getByText('Page 2')).toBeVisible();
});

it('shows a private denial without opening another record or requesting a guest preview', async () => {
  const { requests } = openApp('/content', { '/content/detail': status(403) });
  fireEvent.click(await screen.findByRole('link', { name: list.title }));
  expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: list.title })).toBeNull();
  expect(requests.filter(r => r.route === '/content/query')).toHaveLength(1);
  expect(requests.some(r => r.route === '/public-view')).toBe(false);
});

it('opens a linked recommendation by its exact revision', async () => {
  const recommendation = { ...detail, type: 'recommendation', title: 'Shaded bank', id: 'abc01234-abcd-4abc-a123-abc012345681', version: '4' };
  const { requests } = openApp('/content', {
    '/content/query': ({ parentId, cursor }: ContentFilter) => parentId
      ? { ...lookup.content, items: cursor ? [recommendation] : [], next: cursor ? null : '25' }
      : lookup.content,
    '/content/detail': ({ type }: ContentFilter) => type === 'list' ? detail : recommendation,
  });
  fireEvent.click(await screen.findByRole('link', { name: list.title }));
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByRole('link', { name: recommendation.title }));
  expect(await screen.findByRole('heading', { name: recommendation.title })).toBeVisible();
  expect(requests.filter(r => r.route === '/content/detail').at(-1)?.json).toEqual({
    accountId: river.id, id: recommendation.id, type: 'recommendation', version: recommendation.version,
  });
  fireEvent.click(screen.getByRole('link', { name: 'Back to content' }));
  expect(await screen.findByRole('heading', { name: list.title })).toBeVisible();
  expect(await screen.findByRole('link', { name: recommendation.title })).toBeVisible();
});

it('resolves a direct link by exact ID and withholds content for a mismatched revision', async () => {
  const { requests } = openApp('/accounts/' + river.id + '/content/list/' + list.id, {
    '/content/detail': { ...detail, version: '2' },
  });
  expect(await screen.findByRole('heading', { name: 'Record unavailable' })).toBeVisible();
  expect(screen.queryByText(detail.description)).toBeNull();
  expect(requests.find(r => r.route === '/content/query')?.json).toEqual({
    accountId: river.id, itemId: list.id, type: 'list',
  });
});
