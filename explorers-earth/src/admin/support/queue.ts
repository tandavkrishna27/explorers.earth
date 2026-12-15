import { useContext, useEffect } from 'react';
import type { QueuePage, QueueQuery, QueueStatus } from '../../../../tunes/shared/admin/inbox';
import { SessionContext } from '../session';
import { useReport } from '../metrics/useReport';

export const threadPath = (id:string, status:QueueStatus) => '/inbox/' + encodeURIComponent(id) + '?status=' + status;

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
