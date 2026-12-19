import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { AdminApp } from '../routes';
import { session, access, lookup, river, alex, group } from './records';
export { session, access, lookup, river, alex, at, group, list } from './records';
export const status = (code: number) => new Response(null, { status: code });

export function openApp(path: string, overrides: Record<string, unknown> = {}) {
  const handlers: Record<string, unknown> = {
    '/session': session, '/activity': session, '/access': access, '/lookup': lookup,
    ['/accounts/' + river.id]: river, ['/users/' + alex.id]: alex, '/content/query': lookup.content,
    '/holds/query': group([]), ...overrides,
  };
  const requests: { route: string; init: RequestInit; json: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.startsWith('/api/explorers/v1/admin/')) throw new Error('Unexpected URL');
    const route = url.slice('/api/explorers/v1/admin'.length);
    const json = JSON.parse(String(init.body ?? '{}'));
    requests.push({ route, init, json });
    const handler = handlers[route];
    const data = typeof handler === 'function' ? await handler(json) : handler;
    if (data instanceof Response) return data;
    return data === undefined ? status(404) : Response.json(data, { headers: {
      'X-Admin-Session': session.sessionId, 'X-Admin-Generation': session.generation,
    } });
  });
  history.replaceState({}, '', '/super-admin' + path);
  return { ...render(<AdminApp />), requests };
}
