import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ChartNoAxesCombined, ChevronDown, CircleUserRound, Files, Globe2, History, Inbox, LayoutDashboard,
  LockKeyhole, LogOut, Menu, Search as SearchIcon, Settings2, ShieldCheck, Sprout, UsersRound,
} from 'lucide-react';
import { Modal, Waiting } from './Common';
import { useInboxBadge } from './support/queue';
import { Search } from './Search';
import { canSeed, useAdmin } from './session';
import type { AccessDetails } from './Settings';
import { label, MemoryContext, useRead } from './ui';

const destinations = [
  ['/', 'Today', LayoutDashboard],
  ['/inbox', 'Inbox', Inbox],
  ['/accounts', 'Users & accounts', UsersRound],
  ['/content', 'Content', Files],
  ['/analytics', 'Analytics', ChartNoAxesCombined],
  ['/audit', 'Audit', History],
  ['/seeding', 'Seeding', Sprout],
  ['/settings', 'Settings', Settings2],
] as const;

function Navigation({ close, count }: { close?: () => void; count: number | null }) {
  const { pathname } = useLocation();
  const { session } = useAdmin();
  const current = pathname.startsWith('/users') ? '/accounts' : pathname.startsWith('/operations') ? '/' : '/' + pathname.split('/')[1];
  return <nav className="rail-nav" aria-label="Workspace">
    {destinations.filter(([path]) => path !== '/seeding' || canSeed(session)).map(([to, name, Icon]) => <NavLink key={to} to={to === '/inbox' ? '/inbox?status=needs_review' : to} title={name}
      className={current === to ? 'selected' : ''} aria-label={name} end={to === '/'} onClick={close}>
      <Icon size={20} /><span>{name}</span>
      {to === '/inbox' && count !== null && count > 0 && <b className="nav-count">{count}</b>}
    </NavLink>)}
  </nav>;
}

function Founder({ close }: { close: () => void }) {
  const details = useRead<AccessDetails>('/access');
  const { lock } = useAdmin();
  return <Modal title="Founder" close={close}>
    {details.data ? <strong>{details.data.email}</strong> : <Waiting resource={details} />}
    <Link className="row" to="/settings" onClick={close}><ShieldCheck size={19} />Settings · Access</Link>
    <p className="muted">Locking or signing out ends this admin session. Ordinary Explorers tabs stay signed in.</p>
    <button onClick={lock}><LockKeyhole size={17} />Lock</button>
    <button onClick={lock}><LogOut size={17} />Sign out of Super Admin</button>
  </Modal>;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { session, lock } = useAdmin();
  const [memory] = useState(() => new Map<string, unknown>());
  const [layer, setLayer] = useState<'drawer' | 'founder' | 'search'>();
  const [collapsed, collapse] = useState(false);
  const { pathname, search: query } = useLocation();
  const entry = pathname === '/' ? new URLSearchParams(query).get('entry') : null;
  const main = useRef<HTMLElement>(null);
  const close = () => setLayer(undefined);
  const count = useInboxBadge(session.capabilities.includes('support'));
  const search = session.capabilities.includes('records');

  useEffect(() => {
    // Same-tab navigation retains drafts in memory. Only leaving the
    // document loses them. Security lock and expiry always take priority.
    function confirmDiscard(event: BeforeUnloadEvent) {
      for (const [key, value] of memory) {
        const draft = key.startsWith('ticket:draft:') && value && typeof value === 'object' &&
          Object.values(value).some(field => typeof field === 'string' && field.trim());
        if (draft || (key.startsWith('ticket:attempt:') && value)) {
          event.preventDefault();
          event.returnValue = true;
          return;
        }
      }
    }
    window.addEventListener('beforeunload', confirmDiscard);
    return () => window.removeEventListener('beforeunload', confirmDiscard);
  }, [memory]);

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (search && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        setLayer('search');
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [search]);

  useEffect(() => {
    setLayer(undefined);
    if (!main.current?.contains(document.activeElement)) main.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [pathname]);

  return <MemoryContext.Provider value={memory}>
    <div className={collapsed ? 'workspace compact' : 'workspace'}>
      <a href="#workspace" className="skip">Skip to content</a>
      <header className="topbar">
        <button className="icon quiet" aria-label="Toggle navigation"
          onClick={() => window.matchMedia('(max-width: 767px)').matches ? setLayer('drawer') : collapse(v => !v)}>
          <Menu size={21} />
        </button>
        <Link className="brand" to="/" aria-label="explorers.earth / Super Admin">
          <Globe2 size={25} /><span>explorers.earth</span><span className="product">Super Admin</span>
        </Link>
        <span className={'environment ' + session.environment}>{label(session.environment)}</span>
        <div className="tools">
          {search && <button aria-label="Search" className="search-trigger" onClick={() => setLayer('search')}>
            <SearchIcon size={18} /><span>Search</span><kbd>⌘ K</kbd>
          </button>}
          <button className="quiet icon" aria-label="Lock" title="Lock" onClick={lock}><LockKeyhole size={18} /></button>
          <button className="quiet founder" aria-label="Founder menu" onClick={() => setLayer('founder')}>
            <CircleUserRound size={23} /><span>Founder</span><ChevronDown size={15} />
          </button>
        </div>
      </header>
      <aside className="rail"><Navigation count={count} />
        <div className="protection"><ShieldCheck size={17} /><span>Founder access</span></div>
      </aside>
      <main id="workspace" ref={main} tabIndex={-1}>
        {(entry === 'denied' || entry === 'unavailable') && <div className="between callout entry-alert" role="status">
          Google verification did not finish. Your existing session is still open.
          <Link className="row" to="/" replace>Dismiss</Link>
        </div>}
        {children}
      </main>
      {layer === 'drawer' && <Modal className="drawer" title="Super Admin" close={close}><Navigation count={count} close={close} /></Modal>}
      {layer === 'search' && <Search close={close} />}
      {layer === 'founder' && <Founder close={close} />}
    </div>
  </MemoryContext.Provider>;
}
