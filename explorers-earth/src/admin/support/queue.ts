import { useContext, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import type { QueuePage, QueueQuery, QueueStatus } from '../../../../tunes/shared/admin/inbox';
import { SessionContext } from '../session';
import { useReport } from '../metrics/useReport';

export const threadPath = (id:string, status:QueueStatus) => '/inbox/' + encodeURIComponent(id) + '?status=' + status;

const statuses: QueueStatus[] = ['all', 'open', 'needs_review', 'new', 'in_review', 'waiting', 'resolved', 'appeals'];
export const queueStatus = (value: unknown) => statuses.find(status => status === value);

// History can be restored or modified independently of the workspace.
// Rebuild only a known ticket URL and carry no contact or message details.
export function useMessageOrigin(accountId?: string) {
  const session = useContext(SessionContext)?.session;
  const enabled = session?.capabilities.includes('support');
  const message = useLocation().state?.message;
  const status = queueStatus(message?.status);
  const id: unknown = message?.id;
  if (!enabled || !status || typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return;
  const version: unknown = message.version;
  const ticket = session?.environment === 'test' && session.capabilities.includes('moderation') &&
    accountId && accountId === message.accountId && typeof version === 'number' && Number.isSafeInteger(version) && version > 0
    ? { id, version } : undefined;
  return { path: threadPath(id, status), ticket,
    state: { message: { id, status, ...(ticket ? { accountId, version: ticket.version } : {}) } } };
}

export function useQueue(enabled:boolean, query:QueueQuery) {
  const read = useReport<QueuePage>(enabled ? '/inbox' : null, query, enabled);
  const refresh = read.refresh;
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('ee:inbox-updated',refresh);
    return () => window.removeEventListener('ee:inbox-updated',refresh);
  }, [enabled,refresh]);
  return read;
}

export function useInboxBadge(enabled:boolean):number|null {
  const read = useQueue(enabled,{status:'needs_review'});
  return read.data?.needsReviewCount ?? null;
}

export function useTodayInbox() {
  const active = useContext(SessionContext)?.session.capabilities.includes('support') ?? false;
  const read = useQueue(active,{status:'needs_review'});
  return active ? read : null;
}
