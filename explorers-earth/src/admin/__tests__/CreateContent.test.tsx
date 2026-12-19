import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { group, openApp, river, session, status } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('confirms the exact private draft and retries an unconfirmed creation with the same request', async () => {
  const deadline = new Date(Date.now() + 60_000).toISOString();
  let firstCommit = true;
  const { requests } = openApp('/accounts/' + river.id + '/content?category=guides', {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': { ...group([]), restrictedCount: 0 },
    '/content/history/preview': ({ requestKey }: Record<string, unknown>) => ({
      requestKey, previewId: 'preview-1', expiresAt: deadline, confirmation: river.handle,
      summary: 'Create an empty private guide draft for this account.',
    }),
    '/content/history/commit': ({ id, requestKey }: Record<string, unknown>) => {
      if (firstCommit) {
        firstCommit = false;
        return status(503);
      }
      return { id, requestKey, publication: 'draft', archived: false, state: 'applied' };
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Create list or guide' }));
  const panel = within(screen.getByRole('region', { name: 'Create list or guide' }));
  expect(panel.getByLabelText('Category')).toHaveValue('guides');
  fireEvent.change(panel.getByLabelText('Title'), { target: { value: 'Weekend itinerary' } });
  fireEvent.change(panel.getByLabelText('URL slug'), { target: { value: 'weekend-itinerary' } });
  fireEvent.click(panel.getByRole('button', { name: 'Preview private draft' }));
  const approve = await panel.findByRole('button', { name: 'Create private draft' });
  expect(approve).toBeDisabled();
  fireEvent.change(panel.getByLabelText('Confirmation'), { target: { value: river.handle } });
  fireEvent.click(approve);
  fireEvent.click(await panel.findByRole('button', { name: 'Retry same creation' }));
  expect(await panel.findByText('Private guide draft created.')).toBeVisible();

  const preview = requests.find(request => request.route === '/content/history/preview')?.json;
  expect(preview).toMatchObject({ accountId: river.id, version: river.version, type: 'guide',
    change: { type: 'create', category: 'guides', title: 'Weekend itinerary', slug: 'weekend-itinerary', description: null } });
  const commit = { ...preview, previewId: 'preview-1', confirmation: river.handle };
  expect(requests.filter(request => request.route === '/content/history/commit').map(request => request.json))
    .toEqual([commit, commit]);
  expect(panel.getByRole('link', { name: 'Open draft actions' }))
    .toHaveAttribute('href', expect.stringContaining('/content/guide/' + preview?.id));
});
