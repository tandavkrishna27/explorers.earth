export const apiRoot = '/api/explorers/v1/admin';
export const lockKey = 'ee.admin.lock';

export type Session = {
  environment: 'test' | 'production';
  sessionId: string;
  generation: string;
  csrf: string;
  idleExpiresAt: string;
  expiresAt: string;
  verifiedAt: string;
  capabilities: string[];
};

export class AdminError extends Error {
  constructor(readonly status: number, readonly code = '', readonly retryAfter?: number) {
    super('Admin request failed');
  }
}

let active: Session | undefined;
let lifetime = new AbortController();
let expired: (() => void) | undefined;

export function forgetSession() {
  active = undefined;
  expired = undefined;
  lifetime.abort();
  lifetime = new AbortController();
}

// Capability revocation is independent of cookie rotation. Never carry loaded
// records or in-flight requests across a change to either authority.
export function authority(session: Session) {
  return JSON.stringify([session.sessionId, session.generation, session.environment,
    session.verifiedAt, [...session.capabilities].sort()]);
}

export function acceptSession(session: Session, onExpire: () => void) {
  if (active && authority(session) !== authority(active)) forgetSession();
  active = session;
  expired = onExpire;
}

export function deadline(session: Session) {
  return Math.min(Date.parse(session.idleExpiresAt), Date.parse(session.expiresAt));
}

// Public entry and reconciliation also use this transport. They never install
// a session for a pending logout, even when GET /session still succeeds.
export async function request<T>(path: string, init: RequestInit, session?: Session): Promise<T> {
  const url = new URL(apiRoot + path, location.origin);
  if (!path.startsWith('/') || url.origin !== location.origin || !url.pathname.startsWith(apiRoot + '/')) throw new AdminError(400);
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (session) {
    headers.set('X-Admin-CSRF', session.csrf);
    headers.set('X-Admin-Generation', session.generation);
    headers.set('X-Admin-Session', session.sessionId);
  }
  const abort = new AbortController();
  const sources = [init.signal, lifetime.signal];
  const cancel = () => abort.abort();
  const timeout = setTimeout(cancel, 20_000);
  for (const source of sources) {
    if (source?.aborted) cancel();
    source?.addEventListener('abort', cancel);
  }
  try {
    const response = await fetch(url.pathname + url.search, {
      ...init, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: abort.signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new AdminError(response.status, String(error?.code ?? '').toLowerCase(), Number(response.headers.get('Retry-After')) || undefined);
    }
    const id = response.headers.get('X-Admin-Session');
    const generation = response.headers.get('X-Admin-Generation');
    if (session && response.status !== 204 && (id !== session.sessionId || generation !== session.generation)) {
      throw new AdminError(401);
    }
    let data;
    if (path === '/inspections/media' || path === '/avatar') {
      if (!/^image\/(?:png|jpeg|webp|avif)$/i.test(response.headers.get('Content-Type') ?? '')) throw new AdminError(503);
      data = await response.blob();
    } else {
      data = response.status === 204 ? undefined : await response.json();
    }
    if (abort.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return data;
  } finally {
    clearTimeout(timeout);
    for (const source of sources) source?.removeEventListener('abort', cancel);
  }
}

export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const auth = active;
  const epoch = lifetime;
  if (!auth || localStorage.getItem(lockKey) || !(deadline(auth) > Date.now())) {
    expired?.();
    throw new AdminError(401);
  }
  try {
    const data = await request<T>(path, init, auth);
    if (epoch !== lifetime || localStorage.getItem(lockKey) || !active || !(deadline(active) > Date.now())) {
      throw new AdminError(401);
    }
    return data;
  } catch (error) {
    if (epoch === lifetime && error instanceof AdminError) {
      if (error.status === 401 || (error.status === 403 && error.code === 'denied')) expired?.();
      if (error.status === 403 && (error.code.startsWith('inspection_') || error.code === 'verification_required')) {
        window.dispatchEvent(new Event('admin-inspection-denied'));
      }
    }
    throw error;
  }
}

export function post<T>(path: string, body: unknown, signal?: AbortSignal) {
  return adminFetch<T>(path, { method: 'POST', body: JSON.stringify(body), signal });
}
