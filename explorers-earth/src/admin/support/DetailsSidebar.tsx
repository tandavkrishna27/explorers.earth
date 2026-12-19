import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PanelRightClose, type LucideIcon } from 'lucide-react';

const compact = '(max-width: 850px)';

export function useDetailsSidebar() {
  const [expanded, setExpanded] = useState(() => !window.matchMedia?.(compact)?.matches);
  useEffect(() => {
    const query = window.matchMedia?.(compact);
    if (!query) return;
    const sync = () => setExpanded(!query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return [expanded, setExpanded] as const;
}

export function DetailsSidebar({ expanded, onCollapse, onOpen, shortcuts, title, headingId, headerAction, headerContent, children }: {
  expanded: boolean;
  onCollapse: () => void;
  onOpen: (id: string) => void;
  shortcuts: { name: string; id: string; Icon: LucideIcon }[];
  title: string;
  headingId: string;
  headerAction?: ReactNode;
  headerContent?: ReactNode;
  children: ReactNode;
}) {
  const rail = useRef<HTMLElement>(null);
  const lastShortcut = useRef<string>();
  function collapse() {
    onCollapse();
    requestAnimationFrame(() => {
      const buttons = Array.from(rail.current?.querySelectorAll('button') ?? []);
      const trigger = buttons.find(button => button.getAttribute('aria-controls') === lastShortcut.current);
      (trigger ?? buttons[0])?.focus({preventScroll:true});
    });
  }

  return <aside id="support-details" className="s-inbox-details" aria-label="Conversation details"
    onKeyDown={event=>{if(expanded&&event.key==='Escape'&&!event.defaultPrevented)collapse();}}>
    <div id="support-details-content" className="s-details-panel" hidden={!expanded}>
      <header id={headingId} tabIndex={-1} className="s-details-header">
        <div className="between"><h2>{title}</h2>
          <div className="row">
            {headerAction}
            <button type="button" className="s-details-collapse" title="Collapse details" aria-label="Collapse details"
              aria-controls="support-details-content" aria-expanded={expanded} onClick={collapse}>
              <PanelRightClose size={18} aria-hidden/>
            </button>
          </div>
        </div>
        {headerContent}
      </header>
      {children}
    </div>
    <nav ref={rail} className="s-details-rail" aria-label="Details shortcuts" hidden={expanded}>
      {shortcuts.map(({name,id,Icon})=><button key={id} type="button" title={name} aria-label={name}
        aria-controls={id} aria-expanded={expanded} onClick={()=>{lastShortcut.current=id;onOpen(id);}}>
        <Icon size={18} aria-hidden/>
      </button>)}
    </nav>
  </aside>;
}
