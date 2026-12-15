import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '../api';

type State<T> = {key: string; data?: T; lastGood?: string; failed?: boolean};

// Separate requests keep the queue usable if reporting or diagnostics stalls.
// Never display a late response under new filters or expose stale record links.
export function useReport<T extends {asOf:string}>(path: string | null, input?: object, poll = false) {
  const body = JSON.stringify(input);
  const key = JSON.stringify([path, body]);
  const [state, set] = useState<State<T>>();
  const [revision, retry] = useState(0);
  const refresh = useCallback(() => retry(value => value + 1), []);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const signal = abort.signal;
    adminFetch<T>(path, { signal, method: body ? 'POST' : 'GET', body })
      .then(data => { if (!signal.aborted) set({ key, data, lastGood: data.asOf }); })
      .catch(() => {
        if (!signal.aborted) set(old => ({ key, failed: true, lastGood: old?.key === key ? old.lastGood : undefined }));
      });
    return () => abort.abort();
  }, [path, key, body, revision]);
  useEffect(() => {
    if (!poll) return;
    const visible = () => {
      if (!document.hidden && !document.activeElement?.closest('[data-live-queue]')) refresh();
    };
    const timer = setInterval(visible, 60_000);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [poll, refresh]);
  const current = state?.key === key ? state : undefined;
  return { ...current, refresh };
}
