import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openApp, session, status } from './__tests__/fixtures';

const route = '/seeding/pilot';
const prefix = '/seed-pilot/';
const production = { ...session, environment: 'production' };
const enabled = { ...production, capabilities: [...session.capabilities, 'seedPilot'] };
const profile = {
  username: 'field-and-forest',
  displayName: 'Field & Forest',
  accountType: 'business',
  bio: 'Local trips and trusted guides.',
  source: 'https://www.instagram.com/field.forest/?ignored=tracking',
  attribution: 'Field & Forest, Instagram',
};

function preview(operation: 'publish' | 'withdraw' = 'publish') {
  return {
    ...profile, previewId: 'preview-1', expiresAt: new Date(Date.now() + 300_000).toISOString(),
    operation, publicationId: operation === 'publish' ? null : 'publication-1',
  };
}

function receipt(requestKey: unknown, operation: 'publish' | 'withdraw' = 'publish') {
  return {
    requestKey, operation, username: profile.username, publicationId: 'publication-1',
    accountId: 'account-1', draftId: 'draft-1', revision: 1,
  };
}

function openPilot(overrides: Record<string, unknown> = {}) {
  return openApp(route, {
    '/session': enabled, '/activity': enabled, [prefix + 'preview']: preview(),
    ...overrides,
  });
}

async function previewPublication() {
  fireEvent.click(await screen.findByRole('button', { name: 'Preview publication' }));
  await screen.findByRole('heading', { name: 'Publication preview' });
}

function confirmPublication() {
  fireEvent.change(screen.getByRole('textbox', { name: /type field-and-forest to confirm/i }), {
    target: { value: profile.username },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: /confirm that explorers has permission/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish profile' }));
}

afterEach(() => vi.unstubAllGlobals());

describe('founder seed pilot', () => {
  it.each([production, { ...enabled, environment: 'test' }])('requires a production session with the pilot capability', async auth => {
    const { requests } = openApp(route, { '/session': auth });
    expect(await screen.findByRole('heading', { name: 'Unavailable' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Seed pilot' })).not.toBeInTheDocument();
    expect(requests.some(request => request.route.startsWith(prefix))).toBe(false);
  });

  it('previews the fixed profile and publishes only after exact confirmation and rights attestation', async () => {
    const { requests } = openPilot({
      [prefix + 'commit']: (body: { requestKey: string }) => receipt(body.requestKey),
    });
    expect(await screen.findByRole('link', { name: 'Seed pilot' })).toHaveAttribute('href', '/super-admin/seeding/pilot');
    expect(requests.some(request => request.route.startsWith(prefix))).toBe(false);
    await previewPublication();
    expect(screen.getByText('Field & Forest (@field-and-forest)')).toBeInTheDocument();
    expect(screen.getByText(profile.bio)).toBeInTheDocument();
    expect(screen.getByText(profile.attribution)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://www.instagram.com/field.forest/' })).toHaveAttribute(
      'href', 'https://www.instagram.com/field.forest/',
    );

    const input = screen.getByRole('textbox', { name: /type field-and-forest to confirm/i });
    const publish = screen.getByRole('button', { name: 'Publish profile' });
    fireEvent.change(input, { target: { value: profile.username } });
    expect(publish).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Field-and-forest' } });
    fireEvent.click(screen.getByRole('checkbox'));
    expect(publish).toBeDisabled();
    fireEvent.change(input, { target: { value: profile.username } });
    fireEvent.click(publish);
    fireEvent.click(publish);

    expect(await screen.findByRole('heading', { name: 'Profile published' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View public profile' })).toHaveAttribute('href', '/field-and-forest');
    expect(screen.getByRole('link', { name: 'View admin profile' })).toHaveAttribute('href', '/super-admin/accounts/account-1');
    const pilotRequests = requests.filter(request => request.route.startsWith(prefix));
    expect(pilotRequests.map(request => [request.route, request.init.method])).toEqual([
      [prefix + 'preview', 'POST'], [prefix + 'commit', 'POST'],
    ]);
    const requestKey = pilotRequests[0].json.requestKey;
    expect(requestKey).toMatch(/^[a-f\d-]{36}$/);
    expect(pilotRequests[0].json).toEqual({ requestKey, operation: 'publish' });
    expect(pilotRequests[1].json).toEqual({
      requestKey, previewId: 'preview-1', confirmation: profile.username, rightsConfirmed: true,
    });
  });

  it('uses a separate preview and typed username to withdraw an unclaimed publication', async () => {
    const { requests } = openPilot({
      [prefix + 'preview']: preview('withdraw'),
      [prefix + 'commit']: (body: { requestKey: string }) => receipt(body.requestKey, 'withdraw'),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Preview withdrawal' }));
    await screen.findByRole('heading', { name: 'Withdrawal preview' });
    const withdraw = screen.getByRole('button', { name: 'Withdraw publication' });
    expect(withdraw).toBeDisabled();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: /field-and-forest to confirm/i }), {
      target: { value: profile.username },
    });
    fireEvent.click(withdraw);
    expect(await screen.findByRole('heading', { name: 'Profile withdrawn' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View public profile' })).not.toBeInTheDocument();
    const requestKey = requests.find(request => request.route === prefix + 'preview')?.json.requestKey;
    expect(requests.find(request => request.route === prefix + 'preview')?.json).toEqual({ requestKey, operation: 'withdraw' });
    expect(requests.find(request => request.route === prefix + 'commit')?.json).toEqual({
      requestKey, previewId: 'preview-1', confirmation: profile.username,
    });
  });

  it('uses the original request key to recover a receipt after an unconfirmed commit', async () => {
    const { requests } = openPilot({
      [prefix + 'commit']: () => status(503),
      [prefix + 'receipt']: (body: { requestKey: string }) => receipt(body.requestKey),
    });
    await previewPublication();
    confirmPublication();
    expect(await screen.findByRole('alert')).toHaveTextContent('The outcome is unconfirmed.');
    expect(screen.queryByRole('button', { name: 'Preview publication' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check receipt' }));
    expect(await screen.findByRole('heading', { name: 'Profile published' })).toBeInTheDocument();
    const commit = requests.find(request => request.route === prefix + 'commit');
    expect(requests.filter(request => request.route === prefix + 'commit')).toHaveLength(1);
    expect(requests.find(request => request.route === prefix + 'receipt')?.json).toEqual({ requestKey: commit?.json.requestKey });
  });

  it('allows an exact commit retry only after the receipt endpoint reports absence', async () => {
    let calls = 0;
    const { requests } = openPilot({
      [prefix + 'commit']: (body: { requestKey: string }) => ++calls === 1 ? status(503) : receipt(body.requestKey),
      [prefix + 'receipt']: () => Response.json({ code: 'UNAVAILABLE' }, { status: 404 }),
    });
    await previewPublication();
    confirmPublication();
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Retry the same action' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check receipt' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry the same action' }));
    expect(await screen.findByRole('heading', { name: 'Profile published' })).toBeInTheDocument();
    const commits = requests.filter(request => request.route === prefix + 'commit');
    expect(commits).toHaveLength(2);
    expect(commits[1].json).toEqual(commits[0].json);
  });

  it('recovers fresh Google verification through admin sign-out and an exact return path', async () => {
    const { container, requests } = openPilot({
      '/logout': status(204),
      [prefix + 'preview']: () => Response.json({ code: 'VERIFICATION_REQUIRED' }, { status: 403 }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Preview publication' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fresh Google verification is required.');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out to verify with Google' }));
    const signIn = await screen.findByRole('button', { name: 'Continue with Google' });
    expect(signIn.closest('form')).toHaveAttribute('method', 'post');
    expect(signIn.closest('form')).toHaveAttribute('action', '/api/explorers/v1/admin/auth/start');
    expect(container.querySelector('input[name="returnPath"]')).toHaveValue('/super-admin/seeding/pilot');
    expect(requests.filter(request => request.route === '/logout')).toHaveLength(1);
  });

  it('keeps unexpected sources as text and disables an expired preview', async () => {
    const source = 'https://www.instagram.com.invalid/field.forest/';
    const timeout = 750;
    openPilot({ [prefix + 'preview']: () => ({ ...preview(), source, expiresAt: new Date(Date.now() + timeout).toISOString() }) });
    await previewPublication();
    expect(screen.getByText(source)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: source })).not.toBeInTheDocument();
    expect(await screen.findByText('The preview expired. Open a new preview to continue.')).toBeInTheDocument();
    await act(async () => { fireEvent.change(screen.getByRole('textbox'), { target: { value: profile.username } }); });
    expect(screen.getByRole('button', { name: 'Publish profile' })).toBeDisabled();
  });
});
