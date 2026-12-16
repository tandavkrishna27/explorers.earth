import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { group, list, openApp, river, session, status } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const path = '/accounts/' + river.id + '/content/list/' + list.id;
const target = { accountId: river.id, id: list.id, type: 'list' };
const detail = { ...list, description: 'Shallow water and a picnic bench.', details: {}, parents: [] };
const deadline = () => new Date(Date.now() + 60_000).toISOString();

function pilot(options: { conflict?: boolean; uncertain?: boolean } = {}) {
  let title = list.title;
  let description = detail.description;
  let version = list.version;
  let archived = false;
  let undo: null | { revisionId: string; expiresAt: string } = null;
  let uncertain = options.uncertain;
  const { requests } = openApp('/content', {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': ({ type }: Record<string, unknown>) => ({
      ...group(type === 'recommendation' || archived ? [] : [{ ...list, title, version }]), restrictedCount: 0,
    }),
    '/content/detail': ({ version: expected }: Record<string, unknown>) => archived || expected !== version
      ? status(404) : { ...detail, title, description, version },
    '/content/history/status': () => ({ id: list.id, version, archived, undo, canUnpublish: !archived }),
    '/content/history/preview': ({ requestKey, change }: Record<string, unknown>) => ({
      requestKey, previewId: 'preview-1', expiresAt: deadline(), confirmation: 'CONFIRM',
      summary: 'Review ' + (change as { type: string }).type,
    }),
    '/content/history/commit': ({ requestKey, change }: Record<string, unknown>) => {
      const requested = change as { type: string; title?: string; description?: string };
      if (options.conflict) {
        version = '2';
        title = 'Owner revision';
        return status(409);
      }
      if (uncertain) {
        uncertain = false;
        return status(503);
      }
      version = String(Number(version) + 1);
      archived = requested.type === 'archive';
      undo = requested.type === 'undo' ? null : { revisionId: 'revision-1', expiresAt: deadline() };
      if (requested.type === 'edit') {
        title = requested.title ?? '';
        description = requested.description ?? '';
      }
      return { requestKey, actionId: 'action-1', state: 'applied', version, archived };
    },
  });
  return requests;
}

async function openList() {
  fireEvent.click(await screen.findByRole('link', { name: list.title }));
  return within(await screen.findByRole('region', { name: 'Content actions' }));
}

async function confirm(panel: Awaited<ReturnType<typeof openList>>) {
  fireEvent.click(panel.getByRole('button', { name: 'Preview change' }));
  const confirmation = await panel.findByLabelText('Confirmation');
  const apply = panel.getByRole('button', { name: 'Apply change' });
  expect(apply).toBeDisabled();
  fireEvent.change(confirmation, { target: { value: 'CONFIRM' } });
  fireEvent.click(apply);
}

it('previews the exact linked revision and refreshes to the applied revision after edit', async () => {
  const requests = pilot();
  const panel = await openList();
  fireEvent.click(await panel.findByRole('button', { name: 'Edit list' }));
  expect(panel.getByLabelText('Title')).toHaveValue(list.title);
  fireEvent.change(panel.getByLabelText('Title'), { target: { value: 'Lakeside picnic' } });
  fireEvent.change(panel.getByLabelText('Description'), { target: { value: '' } });
  await confirm(panel);
  expect(await panel.findByText('Content updated.')).toBeVisible();
  expect(await screen.findByRole('heading', { name: 'Lakeside picnic' })).toBeVisible();
  const preview = requests.find(r => r.route === '/content/history/preview')?.json;
  expect(preview).toEqual({
    ...target, version: '1', requestKey: expect.any(String), reason: 'correction',
    change: { type: 'edit', title: 'Lakeside picnic', description: null },
  });
  expect(requests.find(r => r.route === '/content/history/commit')?.json)
    .toEqual({ ...preview, previewId: 'preview-1', confirmation: 'CONFIRM' });
  expect(requests.filter(r => r.route === '/content/detail').map(r => r.json.version)).toEqual(['1', '2']);
  expect(requests.filter(r => r.route === '/content/history/status').map(r => r.json)).toEqual([target, target]);
});

it('confirms Undo for an archived item when detail no longer resolves', async () => {
  const requests = pilot();
  const panel = await openList();
  fireEvent.click(await panel.findByRole('button', { name: 'Archive list' }));
  await confirm(panel);
  expect(await panel.findByText('Content archived.')).toBeVisible();
  expect(await panel.findByText('Content is archived.')).toBeVisible();
  expect(screen.queryByRole('heading', { name: list.title })).toBeNull();
  expect(panel.queryByRole('button', { name: 'Edit list' })).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Undo last change' }));
  await confirm(panel);
  expect(await panel.findByText('Change undone.')).toBeVisible();
  expect(await screen.findByRole('heading', { name: list.title })).toBeVisible();
  expect(requests.filter(r => r.route === '/content/history/commit').map(r => r.json)).toMatchObject([
    { ...target, version: '1', change: { type: 'archive' }, confirmation: 'CONFIRM' },
    { ...target, version: '2', change: { type: 'undo', revisionId: 'revision-1' }, confirmation: 'CONFIRM' },
  ]);
});

it('closes a conflicted preview and waits for the exact current detail before offering another edit', async () => {
  const requests = pilot({ conflict: true });
  const panel = await openList();
  fireEvent.click(await panel.findByRole('button', { name: 'Archive list' }));
  await confirm(panel);
  expect(await panel.findByRole('alert')).toHaveTextContent('Review the current content before trying again.');
  expect(panel.queryByRole('button', { name: 'Apply change' })).toBeNull();
  expect(panel.queryByRole('button', { name: 'Archive list' })).toBeNull();
  fireEvent.click(await panel.findByRole('button', { name: 'Load current version' }));
  expect(await screen.findByRole('heading', { name: 'Owner revision' })).toBeVisible();
  expect(await panel.findByRole('button', { name: 'Archive list' })).toBeVisible();
  expect(requests.filter(r => r.route === '/content/history/commit')).toHaveLength(1);
});

it('retries an uncertain commit with the original preview and request key', async () => {
  const requests = pilot({ uncertain: true });
  const panel = await openList();
  fireEvent.click(await panel.findByRole('button', { name: 'Archive list' }));
  await confirm(panel);
  expect(await panel.findByRole('alert')).toHaveTextContent('The outcome is unconfirmed.');
  fireEvent.click(panel.getByRole('button', { name: 'Retry same change' }));
  expect(await panel.findByText('Content archived.')).toBeVisible();
  const commits = requests.filter(r => r.route === '/content/history/commit');
  expect(commits).toHaveLength(2);
  expect(commits[1].json).toEqual(commits[0].json);
});

it('withholds private content and expired Undo from the action form', async () => {
  const { unmount, requests } = openApp(path, {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': { ...group([]), restrictedCount: 1 },
    '/content/history/status': status(404),
  });
  expect(await screen.findByText('Content actions are unavailable for this record.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit list' })).toBeNull();
  expect(requests.some(r => r.route === '/content/detail')).toBe(false);
  unmount();
  openApp(path, {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': { ...group([]), restrictedCount: 0 },
    '/content/history/status': {
      id: list.id, version: '2', archived: true,
      undo: { revisionId: 'revision-1', expiresAt: new Date(Date.now() - 60_000).toISOString() },
    },
  });
  expect(await screen.findByText('Undo has expired.')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo last change' })).toBeNull());
});

it.each(['list', 'guide'] as const)('confirms unpublish and republish of the same %s', async type => {
  const row = { ...list, type };
  const item = { ...target, type };
  let version = '1';
  let published = true;
  const { requests } = openApp(path.replace('/list/', '/' + type + '/'), {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': ({ parentId }: Record<string, unknown>) => ({
      ...group(published && !parentId ? [{ ...row, version }] : []), restrictedCount: 0,
    }),
    '/content/detail': ({ version: expected }: Record<string, unknown>) => published && expected === version
      ? { ...detail, type, version } : status(404),
    '/content/history/status': () => ({ id: row.id, version, archived: false, undo: null, canPublish: !published, canUnpublish: published }),
    '/content/history/preview': ({ requestKey, change }: Record<string, unknown>) => ({
      requestKey, previewId: 'preview-publication', expiresAt: deadline(), confirmation: 'CONFIRM',
      summary: 'Review ' + (change as { type: string }).type,
    }),
    '/content/history/commit': ({ requestKey, change }: Record<string, unknown>) => {
      published = (change as { type: string }).type === 'publish';
      version = published ? '3' : '2';
      return { requestKey, actionId: 'action-publication', state: 'applied', version, archived: false };
    },
  });
  const panel = within(await screen.findByRole('region', { name: 'Content actions' }));
  const unpublish = await panel.findByRole('button', { name: 'Unpublish ' + type });
  expect(panel.queryByRole('button', { name: 'Publish ' + type })).toBeNull();
  fireEvent.click(unpublish);
  fireEvent.click(panel.getByRole('button', { name: 'Preview change' }));
  const confirmation = await panel.findByLabelText('Confirmation');
  const apply = panel.getByRole('button', { name: 'Apply change' });
  fireEvent.change(confirmation, { target: { value: 'confirm' } });
  expect(apply).toBeDisabled();
  expect(requests.filter(r => r.route === '/content/history/commit')).toHaveLength(0);
  fireEvent.change(confirmation, { target: { value: 'CONFIRM' } });
  fireEvent.click(apply);

  expect(await panel.findByText('Content unpublished.')).toBeVisible();
  const republish = await panel.findByRole('button', { name: 'Publish ' + type });
  expect(screen.queryByRole('heading', { name: row.title })).toBeNull();
  expect(panel.queryByRole('button', { name: 'Unpublish ' + type })).toBeNull();
  fireEvent.click(republish);
  await confirm(panel);

  expect(await panel.findByText('Content published.')).toBeVisible();
  expect(await screen.findByRole('heading', { name: row.title })).toBeVisible();
  expect(await panel.findByRole('button', { name: 'Unpublish ' + type })).toBeVisible();
  const previews = requests.filter(r => r.route === '/content/history/preview').map(r => r.json);
  expect(previews).toMatchObject([
    { ...item, version: '1', change: { type: 'unpublish' }, reason: 'correction' },
    { ...item, version: '2', change: { type: 'publish' }, reason: 'correction' },
  ]);
  expect(requests.filter(r => r.route === '/content/history/commit').map(r => r.json)).toEqual(
    previews.map(preview => ({ ...preview, previewId: 'preview-publication', confirmation: 'CONFIRM' })),
  );
  expect(requests.filter(r => r.route === '/content/detail').map(r => r.json.version)).toEqual(['1', '2', '3']);
  expect(requests.filter(r => r.route === '/content/history/status').map(r => r.json)).toEqual([item, item, item]);
});

it.each([
  { publication: 'published', guestVisible: false, matches: true, canUnpublish: true },
  { publication: 'published', guestVisible: true, matches: false, canUnpublish: true },
  { publication: 'draft', guestVisible: true, matches: true, canUnpublish: true },
  { publication: 'published', guestVisible: true, matches: true, canUnpublish: false },
  { publication: 'published', guestVisible: true, matches: true, canUnpublish: undefined },
])('withholds publication changes when status or public detail blocks them (%j)', async ({ publication, guestVisible, matches, canUnpublish }) => {
  const { requests } = openApp(path, {
    '/session': { ...session, capabilities: [...session.capabilities, 'contentUndo'] },
    '/content/query': { ...group([list]), restrictedCount: 0 },
    '/content/detail': { ...detail, publication, guestVisible },
    '/content/history/status': { id: list.id, version: matches ? '1' : '2', archived: false, undo: null, canPublish: false, canUnpublish },
  });
  const panel = within(await screen.findByRole('region', { name: 'Content actions' }));
  expect(await screen.findByRole('heading', { name: list.title })).toBeVisible();
  expect(await panel.findByText('No change is available to undo.')).toBeVisible();
  expect(panel.queryByRole('button', { name: 'Publish list' })).toBeNull();
  expect(panel.queryByRole('button', { name: 'Unpublish list' })).toBeNull();
  expect(requests.some(r => /history\/(preview|commit)$/.test(r.route))).toBe(false);
});

it('withholds publication actions without the content undo capability', async () => {
  const { requests } = openApp(path, {
    '/content/query': { ...group([list]), restrictedCount: 0 },
    '/content/detail': detail,
  });
  expect(await screen.findByRole('heading', { name: list.title })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Content actions' })).toBeNull();
  expect(requests.some(r => r.route.startsWith('/content/history/'))).toBe(false);
});


it('requires current public detail before retrying a conflicted unpublish', async () => {
  const requests = pilot({ conflict: true });
  const panel = await openList();
  fireEvent.click(await panel.findByRole('button', { name: 'Unpublish list' }));
  await confirm(panel);
  expect(await panel.findByRole('alert')).toHaveTextContent('Review the current content before trying again.');
  expect(panel.queryByRole('button', { name: 'Apply change' })).toBeNull();
  expect(panel.queryByRole('button', { name: 'Unpublish list' })).toBeNull();
  fireEvent.click(await panel.findByRole('button', { name: 'Load current version' }));
  expect(await screen.findByRole('heading', { name: 'Owner revision' })).toBeVisible();
  expect(await panel.findByRole('button', { name: 'Unpublish list' })).toBeVisible();
  expect(requests.filter(r => r.route === '/content/history/commit')).toHaveLength(1);
});
