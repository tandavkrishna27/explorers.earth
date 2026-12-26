import {useTranslation} from 'react-i18next';
import {moveWorkspaceTabFocus} from '../../shared/workspaceTabKeys';
export type PlanSection = 'itinerary' | 'stay' | 'transport' | 'budget' | 'tips';
const ORDER: PlanSection[] = ['stay', 'transport', 'budget', 'tips'];
const NAMES: Record<PlanSection, string> = {itinerary: 'Itinerary', stay: 'Stay', transport: 'Transport', budget: 'Budget', tips: 'Tips'};
export default function PlanChips({filled, active, onSelect, themed = false}: {filled: Record<Exclude<PlanSection, 'itinerary'>, boolean>; active: PlanSection; onSelect: (s: PlanSection) => void; themed?: boolean}) {
 const {t} = useTranslation();
 const chip = (s: PlanSection, label: string) => (
  <button key={s} type="button" role="tab" tabIndex={active===s?0:-1} aria-selected={active === s} onClick={() => onSelect(s)}
   className={`min-h-11 shrink-0 rounded-lg px-2.5 text-sm whitespace-nowrap focus-visible:outline-2 ${active === s ? 'bg-blue-500/20 font-semibold text-dashboard ring-1 ring-inset ring-blue-400/60' : 'border border-dashboard text-dashboard-muted hover:bg-white/5'}`}>{label}</button>);
 return (
  <div role="tablist" onKeyDown={moveWorkspaceTabFocus} aria-label={t('dashboard.wp9.planSections', {defaultValue: 'Plan sections'})} className="flex min-w-0 gap-1 overflow-x-auto scrollbar-hide sm:gap-2">
   {chip('itinerary', themed ? t('dashboard.guides.items', {defaultValue: 'Items'}) : t('dashboard.wp9.itinerary', {defaultValue: 'Itinerary'}))}
   {ORDER.map((s) => chip(s, filled[s as Exclude<PlanSection, 'itinerary'>] ? NAMES[s] : `+ ${NAMES[s]}`))}
  </div>
 );
}
