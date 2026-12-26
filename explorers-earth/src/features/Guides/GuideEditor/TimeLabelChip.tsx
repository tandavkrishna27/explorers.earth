import {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {GUIDE_TIME_LABELS, normalizeTimeLabel, type GuideTimeLabel} from '../../../../../tunes/shared/explorersGuideContract';
import {timeLabelText} from './dayItems';

type Props = {value: GuideTimeLabel | null; onChange: (value: GuideTimeLabel | null) => void; compact?: boolean};

/** GD-23: "+ time" when unset, "🕒 Morning" when set; four words, an exact time, or clear. */
export default function TimeLabelChip({value, onChange, compact}: Props) {
 const {t} = useTranslation();
 const [open, setOpen] = useState(false);
 const [draft, setDraft] = useState('');
 const [problem, setProblem] = useState<string | null>(null);
 const chip = useRef<HTMLSpanElement>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const close = useCallback((restoreFocus = true) => {
  setOpen(false);
  setProblem(null);
  setDraft('');
  if (restoreFocus) trigger.current?.focus();
 }, []);
 useEffect(() => {
  if (!open) return;
  const onKey = (e: KeyboardEvent) => {if (e.key === 'Escape') close();};
  const onPointerDown = (e: PointerEvent) => {
   if (e.target instanceof Node && !chip.current?.contains(e.target)) close(false);
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPointerDown);
  return () => {
   document.removeEventListener('keydown', onKey);
   document.removeEventListener('pointerdown', onPointerDown);
  };
 }, [close, open]);
 const pick = (next: GuideTimeLabel | null) => {onChange(next); close();};
 return (
  <span ref={chip} className="relative inline-flex">
   <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => open ? close() : setOpen(true)}
    className={compact?"min-h-8 min-w-11 rounded text-left text-xs text-dashboard-muted underline decoration-dotted underline-offset-2 focus-visible:outline-2":"min-h-[44px] rounded-full border border-dashed border-white/20 px-3 text-xs text-gray-300 hover:bg-white/10"}>
    {value === null ? t('dashboard.wp9.addTime', {defaultValue: '+ time'}) : `🕒 ${timeLabelText(value)}`}
   </button>
   {open && (
    <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 rounded-lg border border-white/10 bg-slate-800 p-2 text-white shadow-lg">
     {GUIDE_TIME_LABELS.map((label) => (
      <button key={label} type="button" role="menuitemradio" aria-checked={value === label} onClick={() => pick(label)}
       className="block min-h-[44px] w-full rounded px-2 text-left text-sm hover:bg-white/10">{timeLabelText(label)}</button>
     ))}
     <form className="mt-1" onSubmit={(e) => {
      e.preventDefault();
      const next = normalizeTimeLabel(draft);
      if (next === null) setProblem(t('dashboard.wp9.badTime', {defaultValue: 'Use a time like 9:30'}));
      else pick(next);
     }}>
      <label className="block text-xs text-gray-400">
       {t('dashboard.wp9.exactTime', {defaultValue: 'Exact time'})}
       <input value={draft} onChange={(e) => {setDraft(e.target.value); setProblem(null);}} placeholder="9:30"
        aria-invalid={problem !== null}
        className="mt-1 min-h-11 w-full rounded border border-white/10 bg-white/5 px-2 py-1 text-base text-white" />
      </label>
      {problem && <p role="alert" className="mt-1 text-xs text-red-300">{problem}</p>}
      <button type="submit" className="mt-1 min-h-11 w-full rounded bg-white/10 px-2 text-sm font-medium hover:bg-white/20">
       {t('dashboard.wp9.setTime', {defaultValue: 'Set time'})}
      </button>
     </form>
     {value !== null && (
      <button type="button" role="menuitem" onClick={() => pick(null)} className="mt-1 block min-h-[44px] w-full rounded px-2 text-left text-sm text-red-300 hover:bg-red-500/10">
       {t('dashboard.wp9.clearTime', {defaultValue: 'Clear time'})}
      </button>
     )}
    </div>
   )}
  </span>
 );
}
