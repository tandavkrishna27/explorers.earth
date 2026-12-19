import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, CircleAlert, RefreshCw, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { AdminError, post } from './api';
import { useMemory, utc, type Resource } from './ui';

export function Modal({ title, close, children, className = '' }: {
  title: string; close: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector<HTMLElement>('input:not([type=hidden]), select, [data-initial-focus]')?.focus();
    return () => { dialog.close?.(); before?.focus(); };
  }, []);
  return <dialog ref={ref} aria-label={title} className={className}
    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }}
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="stack">
      <div className="between"><h2>{title}</h2><button className="quiet icon" aria-label="Close" onClick={close}><X /></button></div>
      {children}
    </div>
  </dialog>;
}

export function Refresh({ at, retry }: { at?: string; retry: () => void }) {
  return <div className="row">{at && <small>Updated {utc(at)}</small>}<button onClick={retry}><RefreshCw size={16} /> Refresh</button></div>;
}

export function Header({ title, resource }: { title: string; resource: Resource<unknown> }) {
  return <div className="between"><h1>{title}</h1><Refresh at={resource.updated} retry={resource.retry} /></div>;
}

export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return <section role="status" className="panel stack tight"><h2 className="row"><CircleAlert size={18} />{title}</h2>{children}</section>;
}

export function Waiting({ resource }: { resource: Resource<unknown> }) {
  const { error, retry } = resource;
  if (!error) return <div className="loading" role="status">Loading…</div>;
  const code = error instanceof AdminError ? error.status : 0;
  const reason = code === 403 ? 'Access denied' : code === 409 ? 'This record changed. Refresh before continuing.'
    : code === 422 || code === 400 ? 'Check the search or filters.'
    : code === 429 ? 'Too many requests. Please wait before retrying.'
    : code === 404 ? 'Record unavailable' : 'Unavailable';
  return <Notice title={reason}><div><button onClick={retry}>Retry</button></div></Notice>;
}

export function Coverage({ page, retry }: { page: { coverage: string }; retry: () => void }) {
  if (page.coverage === 'complete') return null;
  return <div className="between callout" role="status">
    {page.coverage === 'partial' ? 'Some records are missing from these results.' : 'Results unavailable.'}
    {page.coverage === 'unavailable' && <button onClick={retry}>Retry</button>}
  </div>;
}

export function Pages({ pages, next }: { pages: { page: number; change: (cursor: string | null) => void }; next: string | null }) {
  if (pages.page === 1 && !next) return null;
  return <div className="row pagination">
    <button disabled={pages.page === 1} onClick={() => pages.change(null)}><ChevronLeft size={17} /> Previous</button>
    <small>Page {pages.page}</small>
    <button disabled={!next} onClick={() => pages.change(next)}>Next <ChevronRight size={17} /></button>
  </div>;
}

export function Breadcrumbs({ name, path, user = false, origin }: {
  name: string; path: string; user?: boolean; origin?: string;
}) {
  const directory = user ? '/users' : '/accounts';
  return <nav className="crumbs" aria-label="Breadcrumbs">
    <Link to="/accounts">Users &amp; accounts</Link><ChevronRight aria-hidden size={14} />
    <Link to={origin?.startsWith(directory) ? origin : directory}>{user ? 'Users' : 'Accounts'}</Link>
    <ChevronRight aria-hidden size={14} /><Link to={path}>{name}</Link>
  </nav>;
}

export function Avatar({ name, profile }: { name: string; profile?: {
  id: string; avatarId?: string | null; avatarAccountId?: string | null;
} }) {
  const mediaId = profile?.avatarId;
  const accountId = profile?.avatarAccountId ?? profile?.id;
  const [photo, show] = useState<{ url: string; key: string }>();
  const key = accountId + ':' + mediaId;
  useEffect(() => {
    if (!mediaId || !accountId) return;
    const controller = new AbortController();
    let url: string | undefined;
    post<Blob>('/avatar', { accountId, mediaId }, controller.signal)
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        show({ url, key });
      })
      .catch(() => { /* Initials also cover unavailable media. */ });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, accountId, mediaId]);
  if (photo?.key === key) return <img className="avatar" alt="" src={photo.url} onError={() => show(undefined)} />;
  return <span aria-hidden className="avatar">{name.trim().split(/\s+/).slice(0, 2).map(part => part.slice(0, 1)).join('').toUpperCase() || '?'}</span>;
}

export function Select({ name, value, set, choices }: {
  name: string; value?: string | boolean; set: (value: string) => void; choices: Record<string, string>;
}) {
  return <label>{name}<select value={String(value ?? '')} onChange={event => set(event.target.value)}>
    {Object.entries(choices).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
  </select></label>;
}

export function Dates({ values, change }: {
  values: { from?: string; to?: string }; change: (v: { from?: string; to?: string }) => void;
}) {
  return <>
    <label>From (UTC)<input type="date" value={values.from ?? ''} max={values.to} onChange={e => change({ from: e.target.value })} /></label>
    <label>Before (UTC)<input type="date" value={values.to ?? ''} min={values.from} onChange={e => change({ to: e.target.value })} /></label>
  </>;
}

export function ResultLink({ to, children, memory, version, positionKey = to, className = 'result', scopedVersion = false }: {
  to: string; children: ReactNode; memory: string; version?: string; positionKey?: string; className?: string; scopedVersion?: boolean;
}) {
  const { pathname, search } = useLocation();
  const [, remember] = useMemory('origin:' + to, '');
  const [, rememberVersion] = useMemory<string | undefined>('category-revision:' + to, undefined);
  const [position, save] = useMemory(memory + ':position', { link: '', y: 0 });
  const ref = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (position.link !== positionKey || !ref.current) return;
    ref.current.focus({ preventScroll: true });
    document.documentElement.scrollTop = position.y;
  }, [position, positionKey]);
  return <Link ref={ref} to={to} state={scopedVersion ? undefined : { version }} className={className} data-selected={position.link === positionKey || undefined} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    remember(pathname + search);
    if (scopedVersion) rememberVersion(version);
    save({ link: positionKey, y: window.scrollY });
  }}>
    {children}<ChevronRight size={18} aria-hidden />
  </Link>;
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="facts">{rows.map(([key, value]) => <div key={key}>
    <dt>{key}</dt><dd>{value ?? 'Unknown'}</dd>
  </div>)}</dl>;
}
