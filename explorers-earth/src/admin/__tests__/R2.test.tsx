import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { alex, at, group, openApp, river, session } from './fixtures';
afterEach(() => vi.unstubAllGlobals());
it('keeps six account tabs and opens the login as a separate record', async () => {
  openApp('/accounts/' + river.id);
  expect(await screen.findByText(river.bio!)).toBeVisible();
  expect([...screen.getByRole('navigation', { name: 'Account sections' }).children].map(e => e.textContent))
    .toEqual(['Overview', 'Content', 'Links & QR', 'Account', 'Messages', 'Activity']);
  expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).toHaveTextContent(/Users & accounts.*Accounts.*River Club/);
  fireEvent.click(screen.getByRole('link', { name: /Alex Rivera/ }));
  expect(await screen.findByRole('heading', { name: 'Alex Rivera' })).toBeVisible();
  expect(location.pathname).toBe('/super-admin/users/' + alex.id);
});
it('labels a single matching item and keeps restricted totals separate', async () => {
  openApp('/content');
  await screen.findByText('Swimming holes');
  expect(screen.getByText('1 result')).toBeVisible();
  expect(screen.getByText(/1 restricted/)).toBeVisible();
});
it('labels applied username changes separately from their outcome', async () => {
  const event = { ...river.activity.items[0], action: 'change_handle', event: 'decision_applied', outcome: 'change_handle' };
  openApp('/audit', { '/audit': { ...river.activity, items: [event] } });
  const title = await screen.findByText('Change username');
  expect(title.closest('summary')).toHaveTextContent('Change username · Applied');
});

it('displays sanitized audit evidence and filters server-side', async () => {
  const { requests } = openApp('/audit', { '/audit': river.activity });
  expect(await screen.findByText(/Profile saved/i)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Access history' }));
  await screen.findByText(/Profile saved/i);
  expect(requests.filter(r => r.route === '/audit').at(-1)?.json).toEqual({ filter: 'access' });
});

it('states the public scope when a global library query has no account-level restricted count', async () => {
  openApp('/content', { '/content/query': { ...group([]), restrictedCount: null } });
  await screen.findByText('0 results');
  expect(screen.queryByText(/Unknown number of/)).toBeNull();
  expect(screen.getByText(/Public content only/)).toBeVisible();
});

it('labels account-wide restricted totals independently of filters and honors inspection permissions', async () => {
  openApp('/accounts/' + river.id + '/content?type=guide', {
    '/session': { ...session, capabilities: ['records'] },
    '/content/query': { ...group([]), restrictedCount: 4 },
  });
  await screen.findByText('0 results');
  expect(screen.getByText(/4 restricted/)).toHaveTextContent(/across this account/);
  expect(screen.queryByText(/Inspect on the account/)).toBeNull();
  expect(screen.getByText(/Private inspection is unavailable/)).toBeVisible();
});

it('distinguishes incomplete coverage from a content search with no matches', async () => {
  openApp('/content', { '/content/query': { ...group([]), restrictedCount: null, coverage: 'partial' } });
  expect(await screen.findByText(/Some records are missing/)).toBeVisible();
  expect(screen.queryByText(/No matching content/)).toBeNull();
});

const ticket = {
  id: '4ea826b8-166c-41d6-a83b-2f4332e9dd08', status: 'waiting', type: 'technical', priority: 'normal',
  source: 'dashboard', subject: 'Library question', receivedAt: at, updatedAt: at, firstReviewDueAt: at,
  name: alex.name, email: alex.email, userId: alex.id, accountId: river.id, threadCount: 1, version: '1',
  messages: [{ kind: 'requester', at, body: 'My saved list is missing' }], related: [],
};
const support = {
  '/session': { ...session, capabilities: [...session.capabilities, 'support'] },
  '/inbox': { ...group([ticket]), needsReviewCount: 1 }, ['/inbox/' + ticket.id]: ticket,
};

it.each([['View account', 'River Club'], ['View user', 'Alex Rivera']])(
  'returns from %s to the same thread, draft and queue without storing private details in router state', async (link, heading) => {
    openApp('/inbox?status=waiting', support);
    fireEvent.click(await screen.findByRole('link', { name: /Library question/ }));
    fireEvent.change(await screen.findByRole('textbox', { name: /Private note/ }), { target: { value: 'Internal draft' } });
    fireEvent.click(screen.getByRole('link', { name: link }));
    await screen.findByRole('heading', { name: heading });
    const expected = '/super-admin/inbox/' + ticket.id + '?status=waiting';
    expect(screen.getByRole('link', { name: 'Back to message' })).toHaveAttribute('href', expected);
    const state = location.href + JSON.stringify(history.state);
    for (const value of [ticket.subject, ticket.email, ticket.messages[0].body, 'Internal draft']) expect(state).not.toContain(value);
    fireEvent.click(screen.getByRole('link', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('link', { name: 'Back to message' }));
    expect(await screen.findByRole('textbox', { name: /Private note/ })).toHaveValue('Internal draft');
    expect(location.pathname + location.search).toBe(expected);
    fireEvent.click(screen.getByRole('link', { name: 'Back to results' }));
    await screen.findByRole('heading', { name: 'Inbox' });
    expect(location.search).toBe('?status=waiting');
  },
);

it('drops invalid support return destinations and keeps the ordinary directory link', async () => {
  openApp('/users/' + alex.id, support);
  await screen.findByRole('heading', { name: alex.name });
  for (const message of [
    { id: '//example.invalid/redirect', status: 'waiting' },
    { id: ticket.id, status: 'open&unexpected=1' },
  ]) {
    history.pushState({ usr: { message } }, '', location.href);
    fireEvent.popState(window, { state: history.state });
    expect(screen.queryByRole('link', { name: 'Back to message' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to results' })).toHaveAttribute('href', '/super-admin/users');
  }
});
