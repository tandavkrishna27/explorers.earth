import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { InspectionScope } from '../../../tunes/shared/admin/records';
import { post } from './api';

const inspectionKey = 'ee.admin.inspection.changed';
export async function release(scope: InspectionScope) {
  // The server also bounds access by grant, session and verification expiry.
  await post('/inspections/close', { inspectionId: scope.id }).catch(() => undefined);
}

export function useInspection(accountId: string, allowed: boolean) {
  const [scope, set] = useState<InspectionScope>();
  const ref = useRef<InspectionScope>();
  const end = useCallback(() => {
    const current = ref.current;
    ref.current = undefined;
    set(undefined);
    if (current) void release(current);
  }, []);
  const activate = (next: InspectionScope) => {
    if (!allowed || next.accountId !== accountId || document.hidden || !(Date.parse(next.expiresAt) > Date.now())) {
      void release(next);
      return;
    }
    localStorage.setItem(inspectionKey, crypto.randomUUID());
    ref.current = next;
    set(next);
  };

  useLayoutEffect(() => {
    if (!allowed || scope?.accountId !== accountId) end();
  }, [accountId, allowed, scope, end]);
  useEffect(() => {
    if (!scope) return;
    const timer = setTimeout(end, Math.max(0, Date.parse(scope.expiresAt) - Date.now()));
    const hidden = () => { if (document.hidden) end(); };
    const peer = (event: StorageEvent) => { if (event.key === inspectionKey) end(); };
    window.addEventListener('storage', peer);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('admin-inspection-denied', end);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', peer);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('admin-inspection-denied', end);
    };
  }, [scope, end]);
  useLayoutEffect(() => () => {
    if (ref.current) void release(ref.current);
    ref.current = undefined;
  }, []);
  return { scope: allowed && scope?.accountId === accountId ? scope : undefined, activate, end };
}
