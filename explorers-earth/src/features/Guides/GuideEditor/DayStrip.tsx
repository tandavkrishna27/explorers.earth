import {useTranslation} from 'react-i18next';
import {dayChipLabel} from './dayItems';
import {moveWorkspaceTabFocus} from '../../shared/workspaceTabKeys';

export type StripDay = {id: string; items: readonly unknown[]};
type Props = {days: StripDay[]; startDate: string | null; selectedId: string; onSelect: (id: string) => void; /** Omitted for a sample guide (WP11): no "+ Day" chip. */ onAddDay?: () => void;
 onDropItem?: (fromSectionId: string, localId: string, toSectionId: string, fromIndex: number) => void};
export const DRAG_TYPE = 'application/x-guide-item';

/** Tap selects and jumps. Dropping an item on a chip appends it to that day. */
export default function DayStrip({days, startDate, selectedId, onSelect, onAddDay, onDropItem}: Props) {
 const {t, i18n} = useTranslation();
 return (
  <div className="flex min-w-0 items-center gap-2">
   <div className="flex min-w-0 grow gap-1 overflow-x-auto scrollbar-hide" role="tablist" onKeyDown={moveWorkspaceTabFocus} aria-label={t('dashboard.wp9.days', {defaultValue: 'Days'})}>
   {days.map((day, index) => (
    <button key={day.id} type="button" role="tab" tabIndex={day.id===selectedId?0:-1} aria-selected={day.id === selectedId}
     onClick={() => {onSelect(day.id); document.getElementById(`guide-day-${day.id}`)?.scrollIntoView({behavior: 'smooth', block: 'start'});}}
     onDragOver={(e) => e.preventDefault()}
     onDrop={(e) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData(DRAG_TYPE) || e.dataTransfer.getData('text/plain');
      try {const {sectionId, localId, index: fromIndex} = JSON.parse(raw); if (sectionId && localId) onDropItem?.(sectionId, localId, day.id, fromIndex);} catch {/* not a guide item */}
     }}
     className={`min-h-11 shrink-0 whitespace-nowrap rounded-lg border px-3 text-sm focus-visible:outline-2 ${day.id === selectedId ? 'border-blue-400/70 bg-blue-500/15 font-semibold text-dashboard' : 'border-dashboard-border text-dashboard-muted hover:bg-[var(--dash-search-bg)]'}`}>
     {dayChipLabel(index, startDate, i18n.language)}
    </button>
   ))}
   </div>
   {onAddDay && <button type="button" onClick={onAddDay} className="min-h-[44px] shrink-0 rounded-full border border-dashed border-white/20 px-4 text-sm text-gray-300 hover:bg-white/10">
    {t('dashboard.wp9.addDayChip', {defaultValue: '+ Day'})}
   </button>}
  </div>
 );
}
