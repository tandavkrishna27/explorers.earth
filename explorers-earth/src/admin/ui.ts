import { createContext, useCallback, useContext, useEffect, useState, type SetStateAction } from 'react';
import { AdminError, adminFetch } from './api';
import type { SupportHintSubscription } from "../lib/supportHints";
import { watchSupportChanges } from '../lib/watchSupportChanges';
import type { LookupGroups, LookupInput } from '../../../tunes/shared/admin/records';

export const categories = {
  places: 'Places', guides: 'Guides', movies: 'Movies & Shows', books: 'Books',
  games: 'Games', apps: 'Apps & Tools', products: 'Products', people: 'People',
};
export function useLookup(input: LookupInput | null) {
  return useRead<LookupGroups>(input ? '/lookup' : null, input, input?.query ? 220 : 0);
}

// Mounted inside the authenticated boundary. A new grant/session has new
// memory. Personal searches and cursors must never enter history.state.
export const MemoryContext = createContext<Map<string, unknown> | null>(null);

export function useMemory<T>(key: string, initial: T) {
  const parent = useContext(MemoryContext);
  const [own] = useState(() => new Map<string, unknown>());
  const memory = parent ?? own;
  const [, render] = useState(0);
  const value = memory.has(key) ? memory.get(key) as T : initial;
  const update = useCallback((next: SetStateAction<T>) => {
    memory.set(key, typeof next === 'function' ? (next as (prev: T) => T)(value) : next);
    render(count => count + 1);
  }, [key, memory, value]);
  return [value, update] as const;
}

export type Resource<T> = {
  data?: T; error?: unknown; updated?: string; retry: () => void;
};

export function useRead<T>(path: string | null, payload?: unknown, delay = 0, watch: boolean | SupportHintSubscription = false, retainOnRetry = false): Resource<T> {
  const [revision, setRevision] = useState(0);
  const body = JSON.stringify(payload);
  const source = JSON.stringify([path, body]);
  const key = JSON.stringify([source, revision]);
  const [state, setState] = useState<{ key: string; source: string; data?: T; error?: unknown; updated?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const load = () => {
      adminFetch<T>(path, { method: body === undefined ? 'GET' : 'POST', body, signal })
        .then(data => { if (!signal.aborted) setState({ key, source, data, updated: new Date().toISOString() }); })
        .catch(error => { if (!signal.aborted) setState({ key, source, error }); });
    };
    const timer = delay ? setTimeout(load, delay) : undefined;
    if (!delay) load();
    const stopWatching = watch ? watchSupportChanges(async pollSignal => {
      clearTimeout(timer);
      controller.abort();
      try {
        const data = await adminFetch<T>(path,{method:body===undefined?'GET':'POST',body,signal:pollSignal});
        if(!pollSignal.aborted)setState({key,source,data,updated:new Date().toISOString()});
      }catch(error){
        if(pollSignal.aborted)return false;
        if(error instanceof AdminError&&[401,403,404].includes(error.status))setState({key,source,error});
        throw error;
      }
      return false;
    },{current:null},error=>error instanceof AdminError?error.retryAfter??0:0, typeof watch==='function'?watch:undefined) : undefined;
    return () => { clearTimeout(timer); controller.abort(); stopWatching?.(); };
  }, [path, body, source, key, delay, watch]);
  const retry = useCallback(() => setRevision(r => r + 1), []);
  return { ...(state?.key === key || (retainOnRetry && path && state?.source === source && state.data !== undefined) ? state : {}), retry };
}

export function usePages(key: string, filter: unknown) {
  const [stored, save] = useMemory<{ filter: string; cursors: string[] }>(key, { filter: '', cursors: [] });
  const input = JSON.stringify(filter);
  const cursors = stored.filter === input ? stored.cursors : [];
  return {
    cursor: cursors[cursors.length - 1],
    page: cursors.length + 1,
    change: (cursor: string | null) => save({ filter: input, cursors: cursor ? [...cursors, cursor] : cursors.slice(0, -1) }),
    reset: () => save({ filter: '', cursors: [] }),
  };
}

export function label(raw?: string | null) {
  const name = raw?.trim().replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return name ? name[0].toUpperCase() + name.slice(1) : 'Unknown';
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
export function utc(at?: string | null) {
  return at && Number.isFinite(Date.parse(at)) ? dateFormat.format(new Date(at)) + ' UTC' : 'Unknown';
}

export function compact<T extends object>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== '' && v != null)) as T;
}

export function itemPath(item: { owner: { id: string }; type: string; id: string }) {
  return '/accounts/' + encodeURIComponent(item.owner.id) + '/content/' + item.type + '/' + encodeURIComponent(item.id);
}
