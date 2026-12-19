import { uuid } from 'zod/mini';
import type { AuditRow } from './Audit';
import { itemPath } from './ui';

const stableId = uuid();
const valid = (id: unknown): id is string => stableId.safeParse(id).success;

export function auditHref(event: AuditRow, grants: readonly string[]): string | null {
  const { target, targetId: id, ticketId } = event;
  if (!grants.includes('audit')) return null;
  if (target === 'ticket' || (target == null && ticketId != null)) {
    if (id != null && ticketId != null && id !== ticketId) return null;
    const ticket = ticketId ?? id;
    return grants.includes('support') && valid(ticket) ? '/inbox/' + ticket : null;
  }
  if (target == null && id == null && event.event === 'settings_viewed') return '/settings';
  if (!grants.includes('records')) return null;
  if (target === 'user') {
    // Auth user IDs are opaque. User read events deliberately omit this value.
    return typeof id === 'string' && /^[A-Za-z0-9._~-]{1,256}$/.test(id)
      && !/^(?:\.{1,2}|masked|redacted|deleted|removed)$/i.test(id) ? '/users/' + id : null;
  }
  if (!valid(id)) return null;
  if (target === 'account' || target === 'profile') return '/accounts/' + id;
  if (target === 'content') return '/accounts/' + id + '/content';
  if ((target === 'list' || target === 'guide' || target === 'recommendation') && valid(event.accountId)) {
    return itemPath({ owner: { id: event.accountId }, type: target, id });
  }
  return null;
}
