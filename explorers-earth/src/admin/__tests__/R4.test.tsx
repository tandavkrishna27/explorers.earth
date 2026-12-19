import { auditHref } from '../auditTarget';
import type { AuditRow } from '../Audit';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { at, group, list, openApp, river, session } from './fixtures';
afterEach(() => vi.unstubAllGlobals());
const guest = {
  observedAt: at, guestVisible: false, url: null, qrUrl: null, eligibleParents: [],
  checks: [{ key: 'publication', result: 'blocked' }], preview: null,
};
it('never offers a QR or link for a blocked destination', async () => {
  openApp('/accounts/' + river.id + '/links', { '/public-view': guest });
  expect(await screen.findByText('Publication')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Download QR/ })).toBeNull();
});
it('shows the canonical guest address and safe projection without a public fetch', async () => {
  const { requests } = openApp('/accounts/' + river.id + '/links', { '/public-view': {
    ...guest, guestVisible: true, checks: [], url: 'https://explorers.earth/river', qrUrl: 'https://explorers.earth/river?utm_source=qr',
    preview: { title: 'Guest view', description: 'Public club page' },
  } });
  expect(await screen.findByText('Public club page')).toBeVisible();
  expect(screen.getByText('https://explorers.earth/river')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
  expect(requests.map(r => r.route)).toContain('/public-view');
});

it('opens the retained account after a rename and restores the expanded event on Back', async () => {
  const event = { ...river.activity.items[0], event: 'decision_applied', action: 'change_handle',
    target: 'account', targetId: river.id, priorState: 'former_name' };
  const { requests } = openApp('/audit?filter=actions', {
    '/audit': ({ cursor }: { cursor?: string }) => cursor ? group([event]) : { ...group([]), next: river.id },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByText('Change username'));
  document.documentElement.scrollTop = 123;
  fireEvent.click(screen.getByRole('link', { name: 'View account' }));
  expect(await screen.findByText(river.bio!)).toBeVisible();
  history.back();
  expect(await screen.findByRole('link', { name: 'View account' })).toBeVisible();
  expect(requests.filter(r => r.route === '/audit').at(-1)?.json).toEqual({ filter: 'actions', cursor: river.id });
  expect(document.documentElement.scrollTop).toBe(123);
  document.documentElement.scrollTop = 0;
});

const grants = ['records', 'audit', 'support'];
const retained: AuditRow = { ...river.activity.items[0], target: 'account', targetId: river.id };
it('Missing target never opens another record', () => {
  const removed = { ...retained, targetId: null, priorState: river.handle };
  expect(auditHref(removed, grants)).toBeNull();
  expect(auditHref({ ...removed, target: 'user' }, grants)).toBeNull();
  expect(auditHref({ ...retained, target: 'user', targetId: 'masked' }, grants)).toBeNull();
  expect(auditHref({ ...retained, targetId: 'https://example.invalid/' }, grants)).toBeNull();
  expect(auditHref(retained, ['audit'])).toBeNull();
  for (const target of ['guide', 'list', 'recommendation', 'seed_edition', 'run', 'unknown']) {
    expect(auditHref({ ...retained, target }, grants)).toBeNull();
  }
});

it('uses exact supported routes and independently checks ticket access', () => {
  const ticket = { ...retained, target: null, targetId: null, ticketId: river.id };
  expect(auditHref(ticket, grants)).toBe('/inbox/' + river.id);
  expect(auditHref(ticket, ['audit'])).toBeNull();
  expect(auditHref({ ...retained, target: 'user', targetId: 'login_1' }, grants)).toBe('/users/login_1');
  expect(auditHref({ ...retained, target: 'guide', accountId: river.id }, grants))
    .toBe('/accounts/' + river.id + '/content/guide/' + river.id);
  expect(auditHref({ ...retained, target: null, targetId: null, event: 'settings_viewed' }, grants)).toBe('/settings');
});

it('explains why item events without owner context cannot open', async () => {
  openApp('/audit', { '/audit': group([{ ...retained, target: 'guide', ticketId: river.id }]) });
  fireEvent.click(await screen.findByText('Profile saved'));
  fireEvent.click(screen.getByRole('button', { name: 'Find public guide' }));
  expect(await screen.findByText(/exact record or the required access is unavailable/)).toBeVisible();
  expect(screen.queryByRole('link', { name: /View guide|View related ticket/ })).toBeNull();
});

it('resolves a public list by exact ID and type only on request', async () => {
  const {requests} = openApp('/audit', { '/audit': group([{ ...retained, target: 'list', targetId: list.id }]) });
  fireEvent.click(await screen.findByText('Profile saved'));
  expect(requests.some(r => r.route === '/content/query')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Find public list'}));
  expect(await screen.findByRole('link',{name:'View list'}))
    .toHaveAttribute('href','/super-admin/accounts/' + river.id + '/content/list/' + list.id);
  expect(requests.find(r => r.route === '/content/query')?.json).toEqual({type:'list',itemId:list.id});
});

it.each([
  { environment: "test", addSeeding: true, retainAudit: true, visible: true },
  { environment: "test", addSeeding: false, retainAudit: true, visible: false },
  { environment: "test", addSeeding: true, retainAudit: false, visible: false },
  { environment: "production", addSeeding: true, retainAudit: true, visible: false },
])("requires a test workspace with both grants for the Seeding history link",async options=>{
  const capabilities=session.capabilities.filter(value=>options.retainAudit||value!=="audit");
  if(options.addSeeding)capabilities.push("seeding");
  const {requests}=openApp("/audit",{
    "/session":{...session,environment:options.environment,capabilities},"/audit":group([]),
  });
  if(options.retainAudit)await screen.findByRole("heading",{name:"Audit",exact:true});
  else await screen.findByText("Unavailable");
  const link=screen.queryByRole("link",{name:"View Seeding review history"});
  if(options.visible)expect(link).toHaveAttribute("href","/super-admin/seeding/review-history");
  else expect(link).toBeNull();
  expect(requests.some(request=>request.route.startsWith("/seeding/review-history"))).toBe(false);
});
