import { reviewDestination } from "../../../tunes/shared/admin/seedWorkspace";
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Globe2, LockKeyhole } from 'lucide-react';
import { acceptSession, AdminError, apiRoot, authority, deadline, forgetSession, lockKey, post, request, type Session } from './api';
import { seedPilotPath, SessionContext } from './session';

type Screen = 'checking' | 'locked' | 'denied' | 'unavailable' | 'signed-out';
const safePath = /^\/super-admin\/(?:(?:accounts|users|inbox|audit)(?:\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})?|content|analytics|operations|settings)$/;

function Entry({ screen, retry }: { screen: Screen; retry: () => void }) {
  if (screen === 'checking') return null;
  const unavailable = screen === 'unavailable' || screen === 'locked';
  const denied = screen === 'denied';
  const path = location.pathname.replace(/\/$/, '');
  const returnPath = reviewDestination(path + location.search) ? path + location.search
    : (safePath.test(path) || path === '/super-admin' + seedPilotPath) ? path : '/super-admin';
  return <main className="entry">
    <section className="entry-card stack">
      <div className="brand"><Globe2 size={25} />explorers.earth</div>
      <div className="stack tight">
        <div className="eyebrow"><LockKeyhole size={14} /> Founder access</div>
        <h1>{screen === 'locked' ? 'Workspace locked' : denied || unavailable ? 'Access unavailable' : 'Super Admin'}</h1>
        <p className="muted">{screen === 'locked' ? 'We could not confirm sign-out. Retry to finish ending this session.'
          : unavailable ? 'We could not check your session. Please try again.'
          : denied ? 'This Google account could not be verified for Super Admin.'
          : 'Continue with the approved Google account. Your Explorers sign-in stays separate.'}</p>
      </div>
      {unavailable ? <button className="primary" onClick={retry}>Retry</button> :
        <form method="post" action={apiRoot + '/auth/start'}>
          <input type="hidden" name="returnPath" value={returnPath} />
          <button className="primary" type="submit">{denied ? 'Try another account' : 'Continue with Google'}</button>
        </form>}
      <a className="row" href="/"><ArrowLeft size={16} />Return to Explorers</a>
    </section>
  </main>;
}

export function Access({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>();
  const [screen, setScreen] = useState<Screen>('checking');
  const [hidden, setHidden] = useState(false);
  const action = useRef(0);
  const lastActivity = useRef(0);
  const pendingLock = useRef<string | null>(null);
  const end = useCallback((next: Screen) => {
    action.current++;
    forgetSession();
    setSession(undefined);
    setScreen(next);
  }, []);

  const check = useCallback(async (logout = false, known?: Session) => {
    const serial = ++action.current;
    let pending = pendingLock.current;
    setHidden(true);
    try {
      if (logout && !pending) pending = crypto.randomUUID();
      try {
        const marker = localStorage.getItem(lockKey);
        if (marker) pending = marker;
        else if (pending) localStorage.setItem(lockKey, pending);
      } catch (error) {
        // Storage failure must never interrupt logout or let a focus check
        // restore a session while the server has yet to confirm sign-out.
        if (!pending) throw error;
      }
      pendingLock.current = pending;
      if (pending) {
        forgetSession();
        setSession(undefined);
        setScreen('checking');
      }
      let next: Session | undefined;
      try {
        next = known ?? await request<Session>('/session', {});
        if (action.current !== serial) return;
        if (pending) {
          await request('/logout', { method: 'POST', body: '{}' }, next);
          next = undefined;
        }
      } catch (error) {
        if (!(error instanceof AdminError && error.status === 401)) throw error;
        // A session may expire between the check and the logout response.
        next = undefined;
      }
      if (action.current !== serial) return;
      if (pending && localStorage.getItem(lockKey) === pending) localStorage.removeItem(lockKey);
      if (localStorage.getItem(lockKey)) return end('locked');
      pendingLock.current = null;
      if (!next) {
        const entry = new URLSearchParams(location.search).get('entry');
        return end(entry === 'denied' || entry === 'unavailable' ? entry : 'signed-out');
      }
      if (!next.sessionId || !next.generation || !next.csrf || !['test', 'production'].includes(next.environment)
          || !Array.isArray(next.capabilities) || !(deadline(next) > Date.now())) return end('unavailable');
      acceptSession(next, () => end('signed-out'));
      setSession(next);
      setHidden(false);
    } catch (error) {
      if (action.current === serial) end(pending || logout ? 'locked' : error instanceof AdminError && error.status === 403 ? 'denied' : 'unavailable');
    }
  }, [end]);

  useEffect(() => {
    const invalidate = () => { action.current++; forgetSession(); };
    const resume = () => { if (!document.hidden) void check(); };
    const visibility = () => document.hidden ? setHidden(true) : resume();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    const forget = () => end('checking');
    const storage = (event: StorageEvent) => {
      if (event.key === lockKey || event.key === null) { forget(); void check(); }
    };
    window.addEventListener('storage', storage);
    window.addEventListener('focus', resume);
    window.addEventListener('pagehide', forget);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    void check();
    return () => {
      invalidate();
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', forget);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [check, end]);

  useEffect(() => {
    if (!session) return;
    const timeout = setTimeout(() => end('signed-out'), Math.max(0, deadline(session) - Date.now()));
    const activity = async (event: Event) => {
      if (!event.isTrusted || document.hidden || Date.now() - lastActivity.current < 30_000) return;
      lastActivity.current = Date.now();
      const serial = action.current;
      try {
        const updated = await post<Session>('/activity', {});
        if (serial !== action.current) return;
        if (updated.sessionId !== session.sessionId || updated.generation !== session.generation
            || !(deadline(updated) > Date.now())) return end('signed-out');
        acceptSession(updated, () => end('signed-out'));
        setSession(updated);
      } catch {
        if (serial === action.current) void check();
      }
    };
    document.addEventListener('pointerdown', activity);
    document.addEventListener('keydown', activity);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener('pointerdown', activity);
      document.removeEventListener('keydown', activity);
    };
  }, [check, end, session]);

  if (!session) return <Entry screen={screen} retry={() => {
    history.replaceState({}, '', location.pathname);
    void check();
  }} />;
  return <SessionContext.Provider key={authority(session)}
    value={{ session, lock: () => { void check(true, session); } }}>
    <div hidden={hidden}>{children}</div>
  </SessionContext.Provider>;
}
