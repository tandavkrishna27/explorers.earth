import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMemory, utc } from '../ui';
import { amount, changeLabel } from './format';

export function Pending({ source, resource }: {
  source: string; resource: {failed?: boolean; lastGood?: string; refresh: () => void};
}) {
  return <div className="m-status between" role="status">
    <div><strong>{source}</strong> · {resource.failed ? 'Unavailable' : 'Loading…'}
      {resource.lastGood && <small>Last available {utc(resource.lastGood)}</small>}</div>
    {resource.failed && <button onClick={resource.refresh}>Try again</button>}
  </div>;
}

export function Drill({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  const [position, save] = useMemory('report:position', { href: '', scroll: 0 });
  const link = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (position.href === to && link.current) {
      link.current.focus({preventScroll:true});
      document.documentElement.scrollTop = position.scroll;
    }
  }, [position, to]);
  return <Link ref={link} className={className} to={to} onClick={() => save({ href: to, scroll: window.scrollY })}>
    {children}
  </Link>;
}

export function Stat({ name, value, previous, note, to, icon }: {
  name:string; value:number | string | null; previous?:number | null; note?:string; to?:string; icon?:ReactNode;
}) {
  const digits = typeof value === 'string' ? value : amount(value);
  const content = <>
    <span className="between"><span className="row">{icon}{name}</span>{to && <ArrowUpRight aria-hidden size={16}/>}</span>
    <strong className={digits.length > 10 ? 'm-smaller' : ''}>{digits}</strong>
    {previous !== undefined && typeof value === 'number' &&
      <span className="m-change" title={previous == null ? undefined : 'Previously ' + amount(previous)}>
        {changeLabel(value, previous)}
      </span>}
    {note && <small>{note}</small>}
  </>;
  return to ? <Drill className="m-stat" to={to}>{content}</Drill> : <div className="m-stat">{content}</div>;
}

export function More({ to, children }: {to:string; children:ReactNode}) {
  return <Drill className="m-more" to={to}>{children}<ChevronRight aria-hidden size={16}/></Drill>;
}
