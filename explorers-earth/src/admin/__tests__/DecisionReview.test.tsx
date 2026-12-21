import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openApp, river, session, status } from './fixtures';

const account = '/accounts/' + river.id;
const key = 'cb3c8937-96e5-4000-a202-2b3d4840658a';
const target = { type: 'account', id: river.id, version: river.version };
const preview = {
  requestKey: key, previewId: '0d05549f-cf41-43c3-ab65-771ba13ae64d', confirmation: '@river',
  expiresAt: new Date(Date.now() + 300_000).toISOString(), summary: 'Review the public profile for River Club.',
};
const receipt = {
  requestKey: key, state: 'applied', receiptId: 'dc738658-56f1-40a3-ad71-bb79966dd4dc',
  target, at: session.verifiedAt, outcome: 'success',
};
const allowed = { ...session, capabilities: [...session.capabilities, 'decisions'] };
const base = { '/session': allowed, '/actions/preview': preview, '/actions/commit': receipt };
const edit = {
  requestKey: key, action: 'edit_profile', target, reasonCode: 'support',
  change: { type: 'edit_profile', displayName: 'River Sports', bio: river.bio },
};
beforeEach(() => { vi.spyOn(crypto, 'randomUUID').mockReturnValue(key); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function choose(action: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Review profile' }));
  fireEvent.click(screen.getByRole('button', { name: action }));
  return within(screen.getByRole('dialog', { name: action }));
}
async function prepare() {
  const form = await choose('Edit profile');
  fireEvent.change(form.getByLabelText('Display name'), { target: { value: 'River Sports' } });
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'support' } });
  fireEvent.click(form.getByRole('button', { name: 'Preview change' }));
}
async function apply() {
  await prepare();
  fireEvent.change(await screen.findByLabelText('Confirmation'), { target: { value: '@river' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply change' }));
}

it('previews the frozen account revision and reloads it only after exact confirmation and an applied receipt', async () => {
  let applied = false;
  const { requests } = openApp(account, { ...base, [account]: () => applied
    ? { ...river, name: 'River Sports', version: '2' } : river,
  '/actions/commit': () => { applied = true; return receipt; } });
  await prepare();
  expect(await screen.findByText(preview.summary)).toBeVisible();
  expect(requests.find(r => r.route === '/actions/preview')?.json).toEqual(edit);
  const button = screen.getByRole('button', { name: 'Apply change' });
  const field = screen.getByLabelText('Confirmation');
  for (const value of ['', '@River', ' @river', '@river ']) {
    fireEvent.change(field, { target: { value } });
    expect(button).toBeDisabled();
  }
  expect(requests.some(r => r.route === '/actions/commit')).toBe(false);
  fireEvent.change(field, { target: { value: '@river' } });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByRole('heading', { name: 'River Sports' })).toBeVisible();
  expect(requests.filter(r => r.route === '/actions/commit').map(r => r.json))
    .toEqual([{ ...edit, previewId: preview.previewId, confirmation: '@river' }]);
  expect(location.href + JSON.stringify(localStorage) + JSON.stringify(history.state)).not.toContain(key);
});

it('reconciles a lost commit reply by key without executing twice, including when status is still pending', async () => {
  let complete = false;
  const { requests } = openApp(account, { ...base, '/actions/commit': () => { throw new Error('lost'); },
    ['/actions/' + key]: () => complete ? receipt : { ...receipt, state: 'pending', receiptId: null } });
  await apply();
  const check = await screen.findByRole('button', { name: 'Check status' });
  expect(screen.queryByRole('button', { name: 'Apply change' })).toBeNull();
  expect(requests.filter(r => r.route === account)).toHaveLength(1);
  complete = true;
  fireEvent.click(check);
  await waitFor(() => expect(requests.filter(r => r.route === account)).toHaveLength(2));
  expect(requests.filter(r => r.route === '/actions/' + key).map(r => r.init.method ?? 'GET')).toEqual(['GET', 'GET']);
  expect(requests.filter(r => r.route === '/actions/commit')).toHaveLength(1);
});

it('rejects a mismatched receipt and blocks a repeat command after navigating away and back', async () => {
  const { requests } = openApp(account, { ...base,
    '/actions/commit': { ...receipt, requestKey: 'wrong' },
    ['/actions/' + key]: { ...receipt, target: { ...target, id: 'other-account' } },
  });
  await apply();
  await screen.findByRole('button', { name: 'Check status' });
  fireEvent.click(screen.getByRole('link', { name: 'Activity' }));
  fireEvent.click(screen.getByRole('link', { name: 'Overview' }));
  expect(await screen.findByRole('button', { name: 'Check status' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
  expect(requests.filter(r => r.route === '/actions/commit')).toHaveLength(1);
  expect(requests.filter(r => r.route === account)).toHaveLength(1);
});

it('rejects an expired preview before showing confirmation', async () => {
  const { requests } = openApp(account, { ...base, '/actions/preview': { ...preview, expiresAt: '2000-01-01T00:00:00Z' } });
  await prepare();
  expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);
  expect(screen.queryByLabelText('Confirmation')).toBeNull();
  expect(requests.some(r => r.route === '/actions/commit')).toBe(false);
});

it('cancels without committing and discards confirmation after editing', async () => {
  const { requests } = openApp(account, base);
  await prepare();
  fireEvent.change(await screen.findByLabelText('Confirmation'), { target: { value: '@river' } });
  fireEvent.click(screen.getByRole('button', { name: 'Edit change' }));
  expect(screen.queryByRole('button', { name: 'Apply change' })).toBeNull();
  expect(screen.getByLabelText('Display name')).toHaveValue('River Sports');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requests.filter(r => r.route.startsWith('/actions/')).map(r => r.route)).toEqual(['/actions/preview']);
});

it.each([
  ['Change account type', 'Account type', 'Personal', { type: 'change_type', accountType: 'Personal' }],
  ['Change account type', 'Account type', 'Creator', { type: 'change_type', accountType: 'Creator' }],
  ['Change username', 'Username', 'river-sports', { type: 'change_handle', handle: 'river-sports' }],
] as const)('previews %s separately and refuses unchanged values (%s %s)', async (action, label, value, change) => {
  const { requests } = openApp(account, base);
  const form = await choose(action);
  const button = form.getByRole('button', { name: 'Preview change' });
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'correction' } });
  expect(button).toBeDisabled();
  if (label === 'Account type') expect(form.getAllByRole('option').map(option => option.textContent))
    .toEqual(expect.arrayContaining(['Personal', 'Creator', 'Business']));
  fireEvent.change(form.getByLabelText(label), { target: { value } });
  fireEvent.click(button);
  await screen.findByLabelText('Confirmation');
  expect(requests.find(r => r.route === '/actions/preview')?.json)
    .toEqual({ requestKey: key, action: change.type, reasonCode: 'correction', target, change });
});

it.each([
  ['production', { '/session': { ...allowed, environment: 'production' } }],
  ['read pilot', { '/session': session }],
  ['unclaimed', { [account]: { ...river, managerState: 'unclaimed', manager: null } }],
  ['restricted', { [account]: { ...river, guestVisible: false, bio: null } }],
  ['suspended', { [account]: { ...river, status: 'suspended' } }],
  ['on hold', { [account]: { ...river, held: true } }],
])('keeps profile changes off for %s', async (_, overrides) => {
  const { requests } = openApp(account, { ...base, ...overrides });
  fireEvent.click(await screen.findByRole('button', { name: 'Review profile' }));
  expect(screen.queryByRole('button', { name: /Edit profile|Change account type|Verify account|Change username/ })).toBeNull();
  expect(requests.some(r => r.route.startsWith('/actions/'))).toBe(false);
});

it.each([
  ['Verify account', 'Creator', false, 'verify'],
  ['Revoke verification', 'Business', true, 'revoke_verification'],
] as const)('separates %s from public profile edits', async (name, type, verified, action) => {
  const { requests } = openApp(account, { ...base, [account]: { ...river, verified, type } });
  const form = await choose(name);
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'verification' } });
  fireEvent.click(form.getByRole('button', { name: 'Preview change' }));
  await screen.findByLabelText('Confirmation');
  expect(requests.find(r => r.route === '/actions/preview')?.json)
    .toEqual({ requestKey: key, action, target, reasonCode: 'verification', change: { type: action } });
});

it('does not offer verification to Personal accounts or a username change during cooldown', async () => {
  openApp(account, { ...base, [account]: { ...river, type: 'Personal', handleChangeAllowedAt: session.expiresAt } });
  fireEvent.click(await screen.findByRole('button', { name: 'Review profile' }));
  expect(screen.getByRole('button', { name: 'Edit profile' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Verify account|Change username/ })).toBeNull();
});

it('keeps private inspection and profile changes separate', async () => {
  openApp(account, { ...base, '/inspections': { accountId: river.id, id: 'scope', purpose: 'support', expiresAt: session.idleExpiresAt },
    '/inspections/profile': {}, '/inspections/close': status(204) });
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect as founder' }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'support' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open inspection' }));
  await screen.findByText('Saved profile · Private inspection');
  fireEvent.click(screen.getByRole('button', { name: 'Review profile' }));
  expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
});

it('refuses reserved usernames before requesting a preview', async () => {
  const { requests } = openApp(account, base);
  const form = await choose('Change username');
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'correction' } });
  fireEvent.change(form.getByLabelText('Username'), { target: { value: 'super-admin' } });
  expect(form.getByRole('button', { name: 'Preview change' })).toBeDisabled();
  expect(requests.some(r => r.route.startsWith('/actions/'))).toBe(false);
});

it('explains how to renew founder verification when the preview requires a fresh session', async () => {
  const { requests } = openApp(account, { ...base,
    '/actions/preview': Response.json({ code: 'verification_required' }, { status: 403 }),
  });
  await prepare();
  expect(await screen.findByRole('alert')).toHaveTextContent(/sign in.*Google/i);
  expect(requests.some(r => r.route === '/actions/commit')).toBe(false);
});

it('reloads the original profile when a stale commit is confirmed as unapplied by the matching receipt', async () => {
  const { requests } = openApp(account, { ...base,
    '/actions/commit': Response.json({ code: 'stale_record' }, { status: 409 }),
    ['/actions/' + key]: { ...receipt, state: 'previewed', receiptId: null },
  });
  await apply();
  await waitFor(() => expect(requests.filter(r => r.route === '/actions/' + key)).toHaveLength(1));
  await waitFor(() => expect(requests.filter(r => r.route === account)).toHaveLength(2), { timeout: 600 });
  expect(screen.getByText(/account changed/i)).toBeVisible();
  expect(screen.queryByText('Change applied.')).toBeNull();
  expect(requests.filter(r => r.route === '/actions/commit')).toHaveLength(1);
});

it('uses the same key for a lost preview reply and never stores the private explanation in browser history', async () => {
  let lost = true;
  vi.mocked(crypto.randomUUID).mockReturnValueOnce(key).mockReturnValue('91eb5189-357a-414e-90ba-5ab27709624f');
  const { requests } = openApp(account, { ...base, '/actions/preview': () => {
    if (lost) { lost = false; throw new Error('connection interrupted'); }
    return preview;
  } });
  const form = await choose('Edit profile');
  fireEvent.change(form.getByLabelText('Display name'), { target: { value: 'River Sports' } });
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'support' } });
  fireEvent.change(form.getByLabelText('Explanation (optional)'), { target: { value: '  Support follow-up  ' } });
  fireEvent.click(form.getByRole('button', { name: 'Preview change' }));
  await screen.findByRole('alert');
  fireEvent.click(form.getByRole('button', { name: 'Preview change' }));
  await screen.findByLabelText('Confirmation');
  const expected = { ...edit, explanation: 'Support follow-up' };
  expect(requests.filter(r => r.route === '/actions/preview').map(r => r.json)).toEqual([expected, expected]);
  expect(location.href + JSON.stringify(history.state) + JSON.stringify(localStorage)).not.toContain('Support follow-up');
});

it('allows review of another username when a matching receipt confirms the conflicted choice was never applied', async () => {
  const { requests } = openApp(account, { ...base,
    '/actions/commit': Response.json({ code: 'conflict' }, { status: 409 }),
    ['/actions/' + key]: { ...receipt, state: 'previewed', receiptId: null },
  });
  const form = await choose('Change username');
  fireEvent.change(form.getByLabelText('Reason'), { target: { value: 'correction' } });
  fireEvent.change(form.getByLabelText('Username'), { target: { value: 'river-sports' } });
  fireEvent.click(form.getByRole('button', { name: 'Preview change' }));
  fireEvent.change(await screen.findByLabelText('Confirmation'), { target: { value: '@river' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply change' }));
  await waitFor(() => expect(requests.filter(r => r.route === '/actions/' + key)).toHaveLength(1));
  expect(await screen.findByText(/could not be applied/i, {}, { timeout: 600 })).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Review profile' })).toBeVisible();
  expect(requests.filter(r => r.route === '/actions/commit')).toHaveLength(1);
});

it('offers only the audited profile correction on a production session with the capability', async () => {
  const { requests } = openApp(account, {
    '/session': { ...session, environment: 'production', capabilities: [...session.capabilities, 'profileCorrections'] },
    '/profile-corrections/preview': preview,
    '/profile-corrections/commit': receipt,
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Review profile' }));
  for (const name of ['Change account type', 'Change username', 'Verify account']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await apply();
  await waitFor(() => expect(requests.filter(r => r.route === '/profile-corrections/commit')).toHaveLength(1));
  expect(requests.find(r => r.route === '/profile-corrections/preview')?.json).toEqual(edit);
  expect(requests.some(r => r.route.startsWith('/actions/'))).toBe(false);
});
