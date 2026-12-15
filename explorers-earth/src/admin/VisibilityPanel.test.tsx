import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { at, group, list, openApp, river, session, status } from './__tests__/fixtures';

const key = '4a1a49a8-6769-4aea-8cc5-61e4643828ec';
const actionId = '013dce85-0917-4ac6-a126-f4f7df16603d';
const account = '/accounts/' + river.id;
const allowed = { ...session, capabilities: [...session.capabilities, 'moderation'] };
const preview = {
  requestKey: key, previewId: '23b9071f-06cd-43a2-a5d2-ca577008415e',
  confirmation: 'river', summary: 'This affects one list and two recommendations.', expiresAt: session.idleExpiresAt,
};
const hold = {
  id: 'e1aea683-3784-412f-8af8-7c4979a69485', type: 'list', targetId: list.id, account: list.owner, category: 'places',
  available: true, imposedAt: '2026-12-01T00:00:00Z', reviewDueAt: '2026-12-08T00:00:00Z',
  due: true, version: '9', targetVersion: '63',
};
const target = { type: 'list', id: list.id, version: '63' };
const applied = { requestKey: key, target, receiptId: actionId, at, state: 'applied', outcome: 'restore' };
const base = {
  '/session': allowed, '/actions/preview': preview, '/actions/commit': applied,
  '/moderation/verify': { actionId, verified: true, guestVisible: false },
  '/public-view': { observedAt: at, guestVisible: true, eligibleParents: [], checks: [] },
};
const held = {
  ...base, '/holds/query': group([hold]), '/content/query': { ...group([]), restrictedCount: 1 },
};
const itemPath = account + '/content/list/' + list.id;

beforeEach(() => { vi.spyOn(crypto, 'randomUUID').mockReturnValue(key); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function start(name: string, index = 0) {
  fireEvent.click((await screen.findAllByRole('button', { name }))[index]);
  fireEvent.click(screen.getByRole('button', { name: 'Preview change' }));
  await screen.findByLabelText('Confirmation');
}
async function apply() {
  const field = screen.getByLabelText('Confirmation');
  const button = screen.getByRole('button', { name: 'Apply change' });
  fireEvent.change(field, { target: { value: 'river ' } });
  expect(button).toBeDisabled();
  fireEvent.change(field, { target: { value: 'river' } });
  fireEvent.click(button);
}

it('requires a named and confirmed profile decision, then verifies its committed guest result', async () => {
  const profile = { type: 'profile', id: river.id, version: river.version };
  const { requests } = openApp(account, { ...base, '/actions/commit': { ...applied, target: profile, outcome: 'hide' } });
  await start('Hide profile');
  expect(screen.getByText(preview.summary)).toBeVisible();
  expect(requests.find(r => r.route === '/actions/preview')?.json).toEqual({
    requestKey: key, action: 'hide', target: profile, reasonCode: 'moderation',
    change: { type: 'hide', accountId: river.id, notice: 'under_review' },
  });
  expect(requests.some(r => r.route === '/moderation/verify')).toBe(false);
  await apply();
  expect(await screen.findByText('Guest visibility verified')).toBeVisible();
  expect(requests.filter(r => r.route === '/moderation/verify').map(r => r.json)).toEqual([{ actionId }]);
  expect(requests.filter(r => r.route === account)).toHaveLength(2);
});

it.each(['list','guide','recommendation'])('previews only the exact public %s and discards on cancel', async type => {
  const item = { ...list, type, version: '17' };
  const { requests } = openApp(account + '/content/' + type + '/' + item.id, { ...base,
    '/content/query': { ...group([item]), restrictedCount: 0 },
    '/content/detail': { ...item, parents: [] },
  });
  await start('Hide ' + type);
  expect(requests.find(r => r.route === '/actions/preview')?.json).toMatchObject({
    action: 'hide', target: { type, id: item.id, version: '17' }, reasonCode: 'moderation',
    change: { accountId: river.id, type: 'hide', notice: 'under_review' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(requests.some(r => r.route === '/actions/commit')).toBe(false);
});

it('restores only the chosen restriction using separate current target and hold versions, without inspection', async () => {
  const other = { ...hold, id: '953f3f09-2dd3-414d-9994-0aa4ce4461ac', version: '12' };
  const { requests } = openApp('/content?reviews=active', { ...held, '/holds/query': group([hold, other]) });
  fireEvent.click((await screen.findAllByRole('link', { name: /List.*River Club/ }))[0]);
  await start('Restore visibility', 1);
  await apply();
  expect(await screen.findByText('Guest visibility verified')).toBeVisible();
  expect(screen.getByText(/still hidden from guests/i)).toBeVisible();
  expect(requests.find(r => r.route === '/actions/commit')?.json).toEqual({
    action: 'restore', target, reasonCode: 'moderation', requestKey: key, previewId: preview.previewId,
    confirmation: 'river', change: { type: 'restore', accountId: river.id, holdId: other.id, holdVersion: '12' },
  });
  expect(requests.some(r => r.route === '/inspections' || r.route === '/content/detail')).toBe(false);
});

it('reconciles a lost commit by key and retries only guest verification on an uncertain result', async () => {
  let verified = false;
  const { requests } = openApp(itemPath, { ...held, '/actions/commit': status(503), ['/actions/' + key]: applied,
    '/moderation/verify': () => ({ actionId, verified, guestVisible: true }),
  });
  await start('Restore visibility');
  await apply();
  const retry = await screen.findByRole('button', { name: 'Retry verification' });
  expect(screen.queryByText('Guest visibility verified')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Restore visibility' })).toBeNull();
  verified = true;
  fireEvent.click(retry);
  expect(await screen.findByText('Guest visibility verified')).toBeVisible();
  expect(requests.filter(r => r.route === '/actions/commit')).toHaveLength(1);
  expect(requests.filter(r => r.route === '/actions/' + key)).toHaveLength(1);
  expect(requests.filter(r => r.route === '/moderation/verify')).toHaveLength(2);
});

it('renews one active hold with the original key after a lost response and never changes visibility', async () => {
  const path = '/holds/' + hold.id + '/review';
  let lost = true;
  const { requests } = openApp(itemPath, { ...held, [path]: () => {
    if (lost) { lost = false; throw new Error('response lost'); }
    return { id: hold.id, version: '10', reviewDueAt: '2027-01-05T00:00:00Z' };
  } });
  fireEvent.click(await screen.findByRole('button', { name: 'Renew review' }));
  expect(requests.some(r => r.route === path)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Renew for 7 days' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry renewal' }));
  expect(await screen.findByText('Review renewed')).toBeVisible();
  const expected = { requestKey: key, version: hold.version, reasonCode: 'moderation' };
  expect(requests.filter(r => r.route === path).map(r => r.json)).toEqual([expected, expected]);
  expect(requests.some(r => r.route.startsWith('/actions/') || r.route === '/moderation/verify')).toBe(false);
});

it.each([
  ['read pilot', session, hold],
  ['production', { ...allowed, environment: 'production' }, hold],
  ['unavailable target', allowed, { ...hold, available: false, targetVersion: null }],
  ['different account', allowed, { ...hold, account: { ...hold.account, id: 'someone-else' } }],
  ['different item', allowed, { ...hold, targetId: 'different-item' }],
])('never offers restore for %s', async (_, authority, row) => {
  const { requests } = openApp(itemPath, { ...held, '/session': authority, '/holds/query': group([row]) });
  await waitFor(() => expect(requests.some(r => r.route === '/holds/query')).toBe(true));
  await screen.findByRole('heading', { name: 'Saved content unavailable' });
  expect(screen.queryByRole('button', { name: /Restore visibility|Renew review/ })).toBeNull();
  expect(requests.some(r => r.route.startsWith('/actions/'))).toBe(false);
});

it('does not generate a second guest check or stale status after leaving a verified record', async () => {
  const { requests } = openApp('/content?reviews=active', held);
  fireEvent.click(await screen.findByRole('link', { name: /List.*River Club/ }));
  await start('Restore visibility');
  await apply();
  await screen.findByText('Guest visibility verified');
  fireEvent.click(screen.getByRole('link', { name: 'Back to reviews' }));
  fireEvent.click(await screen.findByRole('link', { name: /List.*River Club/ }));
  await screen.findByRole('button', { name: 'Renew review' });
  expect(requests.filter(r => r.route === '/moderation/verify')).toHaveLength(1);
  expect(screen.queryByText('Guest visibility verified')).toBeNull();
});

const ticket = {
  id: '35235dcb-19b8-4bed-bb36-541cd6910729', status: 'in_review', type: 'complaint', priority: 'normal',
  source: 'dashboard', subject: 'A private complaint', receivedAt: at, updatedAt: at, firstReviewDueAt: at,
  name: 'A reader', email: 'reader@example.invalid', userId: 'reader', accountId: river.id, threadCount: 1,
  version: '4', messages: [], related: [],
};
const support = { ...base, '/session': { ...allowed, capabilities: [...allowed.capabilities, 'support'] },
  '/inbox': { ...group([ticket]), needsReviewCount: 1 },
};
const thread = '/inbox/' + ticket.id;

it('visibly links an open support message to the exact moderation preview and commit', async () => {
  const { requests } = openApp(thread + '?status=in_review', { ...support, [thread]: ticket,
    '/actions/commit': { ...applied, target: { type: 'profile', id: river.id, version: river.version }, outcome: 'hide' } });
  fireEvent.click(await screen.findByRole('link', { name: 'View account' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Hide profile' }));
  expect(screen.getByText(/Linked support message.*version 4/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Preview change' }));
  await screen.findByLabelText('Confirmation');
  expect(screen.getByText(/Linked support message.*version 4/i)).toBeVisible();
  await apply();
  await screen.findByText('Guest visibility verified');
  const calls = requests.filter(r => r.route === '/actions/preview' || r.route === '/actions/commit');
  expect(calls.map(r => r.json.ticket)).toEqual([{ id: ticket.id, version: 4 }, { id: ticket.id, version: 4 }]);
  expect(JSON.stringify(calls.map(r => r.json)) + JSON.stringify(history.state)).not.toContain(ticket.subject);
});

it.each([['resolved', '4'], ['new', '4.1'], ['waiting', '9007199254740992']])(
  'omits invalid support context for %s / %s', async (state, version) => {
    const { requests } = openApp(thread, { ...support, [thread]: { ...ticket, status: state, version } });
    fireEvent.click(await screen.findByRole('link', { name: 'View account' }));
    await start('Hide profile');
    expect(screen.queryByText(/Linked support message/i)).toBeNull();
    expect(requests.find(r => r.route === '/actions/preview')?.json).not.toHaveProperty('ticket');
  },
);

it('resumes an unfinished guest check after reload without repeating the change', async () => {
  const { requests } = openApp(account, { ...base, '/holds/query': { ...group([]), unverifiedActionId: actionId } });
  fireEvent.click(await screen.findByRole('button', { name: 'Retry verification' }));
  expect(await screen.findByText('Guest visibility verified')).toBeVisible();
  expect(requests.filter(r => r.route === '/moderation/verify').map(r => r.json)).toEqual([{ actionId }]);
  expect(requests.some(r => r.route === '/actions/commit')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Retry verification' })).toBeNull();
});
