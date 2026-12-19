import type { AccountRecord, ContentRow, UserRecord } from '../../../../tunes/shared/admin/records';

const now = Date.now();
export const at = new Date(now).toISOString();
export const session = {
  environment: 'test', sessionId: 'session-a', generation: 'g1', csrf: 'csrf-a',
  verifiedAt: at, idleExpiresAt: new Date(now + 900_000).toISOString(),
  expiresAt: new Date(now + 28_800_000).toISOString(),
  capabilities: ['records', 'audit', 'privateInspection'],
};
export const access = {
  email: 'founder@example.invalid', approvedAt: at, lastSignInAt: at,
  sessions: [
    { id: 'other', current: false, browser: 'Safari', device: 'Phone', startedAt: at, lastActivityAt: at, expiresAt: session.expiresAt },
    { id: 'current', current: true, browser: 'Edge', device: 'Desktop', startedAt: at, lastActivityAt: at, expiresAt: session.expiresAt },
  ],
  history: [{ event: 'sign_in', at, outcome: 'allowed' }],
};
export const group = <T,>(items: T[]) => ({ items, total: items.length, next: null, asOf: at, coverage: 'complete' as const });
const account = { id: 'abc01234-abcd-4abc-a123-abc012345678', name: 'River Club', type: 'Business' as const, handle: 'river' };
const user = { id: 'abc01234-abcd-4abc-a123-abc012345679', name: 'Alex Rivera', email: 'alex@example.invalid', verified: true };
const activity = { ...group([{ id: 'event1', source: 'history' as const, actor: 'User', event: 'profile_saved', outcome: 'success', at, reason: null }]), coverageStart: null };
export const river: AccountRecord = {
  ...account, version: '1', manager: user, managerState: 'connected', formerManagers: [],
  managerEvidence: { binding: 'matched', suspended: false, deactivated: false, provider: ['Google'], formerEndedAt: {} },
  handleChangeAllowedAt: null,
  guestVisible: true, verified: false, status: 'active', onboarding: 'complete', held: false,
  createdAt: at, updatedAt: at, matchedBy: 'prior_handle', bio: 'Paddling club', locale: 'en',
  categories: [{ category: 'places', isPublic: true }], counts: { lists: 1, guides: 0, recommendations: 2 }, activity,
};
export const alex: UserRecord = {
  ...user, accounts: [account], formerAccounts: [], blocked: false, providers: ['Google'],
  createdAt: at, matchedBy: 'email', activeSessions: 2, lastActivity: at, activity,
};
export const list: ContentRow = {
  id: 'abc01234-abcd-4abc-a123-abc012345680', type: 'list', version: '1', category: 'places', title: 'Swimming holes',
  owner: account, guestVisible: true, publication: 'published', sample: false, held: false, archived: false, size: 2, createdAt: at, updatedAt: at,
};
export const lookup = { accounts: group([river]), users: group([alex]), content: { ...group([list]), restrictedCount: 1 } };
