import {useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import DialogPanel from '../../../components/ui/DialogPanel';
import {previewTripDayOrder} from '../tripDayOrder';
import {useTranslation} from 'react-i18next';
import {useLocation, useNavigate} from 'react-router-dom';
import type {GuideDayItem, GuidePlanSection, GuideTimeLabel} from '../../../../../tunes/shared/explorersGuideContract';
import {sourceItemPath} from '../../../lib/navigation/categoryRoutes';
import TimeLabelChip from './TimeLabelChip';
import {DRAG_TYPE} from './DayStrip';
import {NEW_ITEM_DRAG_TYPE} from './MyListsPanel';
import {dayChipLabel, groupByTimeLabel, itemSourceText, itemTitle, timeLabelText, type ReadableGuideItem} from './dayItems';

export type PlanDay = {id: string; title: string; items: ReadableGuideItem[]; ownerListItems?: boolean};
type OrderChange = 'move' | 'swap';
type OrderRequest = {dayId: string; change: OrderChange; targetId?: string; opener?: HTMLButtonElement | null};
const DAY_DRAG_TYPE = 'application/x-guide-day';

type Origin = {fromIndex: number};
export type DayListActions = {
 onMoveItem: (fromSectionId: string, localId: string, toSectionId: string, toIndex: number, origin: Origin) => void;
 onSetTimeLabel: (sectionId: string, localId: string, label: GuideTimeLabel | null) => void;
 onRemoveItem: (sectionId: string, localId: string, origin: {index: number; item: GuidePlanSection['blocks']['items'][number]}) => void;
 onEditNote: (sectionId:string,localId:string,trigger:HTMLButtonElement|null)=>void;
 onEditPlace?: (sectionId:string,localId:string,trigger:HTMLButtonElement|null)=>void;
 onEditExperience?: (sectionId:string,localId:string,trigger:HTMLButtonElement|null)=>void;
 onOpenAdd: (sectionId: string) => void;
 onRenameDay?: (id:string,title:string)=>Promise<boolean>;
 onInsertDay: (at: number) => void; onDuplicateDay: (sectionId: string) => void; onClearDay: (sectionId: string) => void;
 onDeleteDay: (sectionId: string) => void; onReorderDay: (sourceId: string, targetId: string, kind: OrderChange, order: readonly string[]) => Promise<boolean>;
};
export type NewItemRef = {recommendationId: string; collectionId: string | null};
type Props = DayListActions & {days: PlanDay[]; startDate: string | null; addBox?: (sectionId: string) => React.ReactNode;
 /** WP11: a sample guide keeps reorder but shows no day/item menus or Add until it is made yours. */
 readOnly?: boolean;
 allowReorder?: boolean;
 allowDaySwap?: boolean;
 themed?: boolean;
 /** A saved item dragged in from My lists; the page maps it to addItem(sectionId, {kind:'listItem', timeLabel:null, ref}, toIndex). */
 onDropNew?: (sectionId: string, toIndex: number, ref: NewItemRef) => void};

const menuPanel = 'absolute right-0 z-30 rounded-lg border border-white/10 bg-slate-800 p-1 text-white shadow-lg';

export default function DayList({days, startDate, addBox, onDropNew, readOnly, allowReorder = true, allowDaySwap = false, themed = false, ...a}: Props) {
 const {i18n}=useTranslation();
 const [pending,setPending]=useState<(OrderRequest & {order:string[]})|null>(null);
 const [target,setTarget]=useState('');
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState(false);
 const available=allowReorder&&!readOnly&&!themed&&days.length>1;
 const order=days.map(day=>day.id);
 const changed=pending!==null&&(pending.order.length!==order.length||pending.order.some((id,index)=>id!==order[index]));
 const from=days.findIndex(day=>day.id===pending?.dayId);
 const to=days.findIndex(day=>day.id===target);
 const preview=pending&&!changed?previewTripDayOrder(days.map((day,displayOrder)=>({...day,displayOrder})),pending.dayId,to,pending.change):[];
 const requestOrder=(request:OrderRequest)=>{
  if(!available||!order.includes(request.dayId)||(request.targetId&&(!order.includes(request.targetId)||request.targetId===request.dayId)))return;
  setTarget(request.targetId??'');
  setError(false);
  setPending({...request,order});
 };
 const close=()=>{
  if(pending)requestAnimationFrame(()=>{
   const opener=pending.opener?.isConnected?pending.opener:document.getElementById('guide-day-order-'+pending.dayId);
   opener?.focus({preventScroll:true});
  });
  setPending(null);
 };
 const save=async()=>{
  if(!pending||!preview.length||saving)return;
  setSaving(true);
  try{
   if(await a.onReorderDay(pending.dayId,target,pending.change,pending.order))close();
   else setError(true);
  }catch{
   setError(true);
  }finally{setSaving(false);}
 };
 const title=pending?.change==='swap'?'Swap with another day':'Move to day';
 return <div className="space-y-6">{days.map((day,index)=><DayCard key={day.id} day={day} index={index} days={days}
  startDate={startDate} addBox={addBox} onDropNew={onDropNew} readOnly={readOnly} allowReorder={allowReorder}
  allowDaySwap={allowDaySwap} onOrder={available?requestOrder:undefined} themed={themed} {...a}/>)}
  {pending&&createPortal(<>
   <div aria-hidden="true" className="fixed inset-0 z-[150] bg-black/60"/>
   <DialogPanel ariaLabel={title} onClose={()=>{if(!saving)close();}}
    className="fixed inset-x-0 bottom-0 z-[151] mx-auto max-h-[90dvh] max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-dashboard bg-[var(--dash-sidebar-bg,#111827)] p-5 text-dashboard sm:bottom-auto sm:top-[5dvh]">
    <h2 className="text-lg font-semibold">{title}</h2>
    <label className="grid gap-2">Destination day
     <select value={target} disabled={saving||changed} onChange={event=>setTarget(event.currentTarget.value)}
      className="min-h-11 rounded-lg border border-dashboard bg-dashboard-input px-3">
      <option value="">Choose a day</option>
      {days.map((day,index)=>index!==from&&<option key={day.id} value={day.id}>
       {dayChipLabel(index,startDate,i18n.language)}{day.title?' · '+day.title:''}
      </option>)}
     </select>
    </label>
    {!!preview.length&&<ol aria-label="Proposed Guide day order" className="space-y-1">
     {preview.map(({day,toOrder})=><li key={day.id}>{day.title||dayChipLabel(day.displayOrder,startDate,i18n.language)} · {dayChipLabel(day.displayOrder,startDate,i18n.language)} → {dayChipLabel(toOrder,startDate,i18n.language)}</li>)}
    </ol>}
    {preview.some(({day})=>day.items.some(item=>item.kind==='experience'))&&<p>Linked Experiences keep their scheduled times and attendance.</p>}
    {(error||changed)&&<p role="alert">{changed?'The Guide changed. Close this review and check the latest day order.':'Could not save the order. Review it and try again.'}</p>}
    <div className="flex justify-end gap-2">
     <button type="button" disabled={saving} className="min-h-11 px-3" onClick={close}>Cancel</button>
     <button type="button" disabled={saving||!preview.length} className="min-h-11 rounded-lg bg-blue-700 px-3 text-white disabled:opacity-50" onClick={()=>void save()}>Apply day order</button>
    </div>
   </DialogPanel>
  </>,document.body)}
 </div>;
}

function DayCard({day, index, days, startDate, addBox, onDropNew, readOnly, allowReorder, allowDaySwap, onOrder, themed, ...a}: DayListActions & {day: PlanDay; index: number; days: PlanDay[]; startDate: string | null; addBox?: Props['addBox']; onDropNew?: Props['onDropNew']; readOnly?: boolean; allowReorder: boolean; allowDaySwap: boolean; onOrder?: (request:OrderRequest)=>void; themed: boolean}) {
 const {t, i18n} = useTranslation();
 const [menu, setMenu] = useState(false);
 const trigger = useRef<HTMLButtonElement>(null);
 const name = themed
  ? (day.title || (days.length === 1
    ? t('dashboard.guides.items', {defaultValue: 'Items'})
    : t('dashboard.guides.sectionNumber', {defaultValue: 'Section {{number}}', number: index + 1})))
  : dayChipLabel(index, startDate, i18n.language);
 const {headed, groups} = groupByTimeLabel(day.items);
 let position = -1;
 const dropAt = (toIndex: number) => (e: React.DragEvent) => {
  e.preventDefault(); e.stopPropagation();
  const draggedDay=e.dataTransfer.getData(DAY_DRAG_TYPE);
  if(draggedDay){
   onOrder?.({dayId:draggedDay,targetId:day.id,change:'move'});
   return;
  }
  const fresh = e.dataTransfer.getData(NEW_ITEM_DRAG_TYPE);
  if (fresh) {
   try {const ref = JSON.parse(fresh); if (typeof ref.recommendationId === 'string') onDropNew?.(day.id, toIndex, {recommendationId: ref.recommendationId, collectionId: typeof ref.collectionId === 'string' ? ref.collectionId : null});} catch {/* ignore */}
   return;
  }
  const raw = e.dataTransfer.getData(DRAG_TYPE) || e.dataTransfer.getData('text/plain');
  try {
   const src = JSON.parse(raw);
   if (!src.localId) return;
   // toIndex is "before row toIndex" of the list as shown; the server inserts after removing the item, so below it that is one less.
   const sameDay = src.sectionId === day.id && typeof src.index === 'number';
   const target = sameDay && toIndex > src.index ? toIndex - 1 : toIndex;
   if (sameDay && target === src.index) return;
   a.onMoveItem(src.sectionId, src.localId, day.id, target, {fromIndex: src.index});
  } catch {/* ignore */}
 };
 const [rename,setRename]=useState(false);
 const [savingName,setSavingName]=useState(false);
 const addEditor=readOnly?null:addBox?.(day.id);
 const item = (it: ReadableGuideItem) => {
  position += 1;
  // Headed groups are shown in time-of-day order; moves and drops still address the stored position.
  const at = headed ? day.items.indexOf(it) : position;
  return <ItemRow key={it.localId} item={it} index={at} day={day} days={days} startDate={startDate} onDrop={allowReorder ? dropAt(at) : undefined} number={headed ? undefined : at + 1} readOnly={readOnly} themed={themed} {...a} />;
 };
 return (
  <section id={`guide-day-${day.id}`} tabIndex={-1} aria-label={name} className="rounded-xl border border-white/10 bg-white/5 p-4 text-white"
   onDragOver={allowReorder ? (e) => e.preventDefault() : undefined} onDrop={allowReorder ? dropAt(day.items.length) : undefined}>
   <header className="mb-3 flex flex-wrap items-center gap-2">
    {onOrder&&<button id={'guide-day-order-'+day.id} type="button" draggable aria-label={'Reorder '+name}
     className="min-h-11 min-w-9 cursor-grab rounded focus-visible:outline"
     onClick={event=>onOrder({dayId:day.id,change:'move',opener:event.currentTarget})}
     onDragStart={event=>{event.dataTransfer.setData(DAY_DRAG_TYPE,day.id);event.dataTransfer.effectAllowed='move';}}>⠿</button>}
    <h3 className="font-semibold">{name}</h3>
    {!themed && day.title && <span className="truncate text-gray-400" title={day.title}>{day.title}</span>}
    {!readOnly && !themed && <span className="relative ml-auto" onKeyDown={event => {
     if (!menu || event.key !== "Escape") return;
     event.preventDefault();
     event.stopPropagation();
     setMenu(false);
     trigger.current?.focus();
    }}>
     <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={menu} aria-label={t('dashboard.wp9.dayOptions', {defaultValue: '{{day}} options', day: name})}
      onClick={event => {event.currentTarget.focus(); setMenu(v => !v);}} className="min-h-[44px] min-w-[44px] rounded text-gray-300 hover:bg-white/10">⋯</button>
     {menu && (
      <div role="menu" className={`${menuPanel} w-52`} onClick={() => setMenu(false)}>
       {a.onRenameDay&&<MenuItem onClick={()=>setRename(true)}>Rename day</MenuItem>}
       <MenuItem onClick={() => a.onInsertDay(index)}>{t('dashboard.wp9.insertBefore', {defaultValue: 'Insert day before'})}</MenuItem>
       <MenuItem onClick={() => a.onInsertDay(index + 1)}>{t('dashboard.wp9.insertAfter', {defaultValue: 'Insert day after'})}</MenuItem>
       {onOrder&&<>
        <MenuItem disabled={index===0} onClick={()=>onOrder({dayId:day.id,targetId:days[index-1].id,change:'move',opener:trigger.current})}>{t('dashboard.wp9.moveEarlier', {defaultValue: 'Move earlier'})}</MenuItem>
        <MenuItem disabled={index===days.length-1} onClick={()=>onOrder({dayId:day.id,targetId:days[index+1].id,change:'move',opener:trigger.current})}>{t('dashboard.wp9.moveLater', {defaultValue: 'Move later'})}</MenuItem>
        <MenuItem onClick={()=>onOrder({dayId:day.id,change:'move',opener:trigger.current})}>Move to day</MenuItem>
        {allowDaySwap&&<MenuItem onClick={()=>onOrder({dayId:day.id,change:'swap',opener:trigger.current})}>Swap with another day</MenuItem>}
       </>}
       <MenuItem onClick={() => a.onDuplicateDay(day.id)}>{t('dashboard.wp9.duplicateDay', {defaultValue: 'Duplicate day'})}</MenuItem>
       <MenuItem disabled={day.items.length === 0} onClick={() => a.onClearDay(day.id)}>{t('dashboard.wp9.clearDay', {defaultValue: 'Clear day'})}</MenuItem>
       <MenuItem disabled={days.length <= 1} onClick={() => a.onDeleteDay(day.id)}>{t('dashboard.wp9.deleteDay', {defaultValue: 'Delete day'})}</MenuItem>
      </div>
     )}
    </span>}
    {!readOnly&&!addEditor&&<button id={"guide-add-"+day.id} type="button" onClick={()=>a.onOpenAdd(day.id)} className="ml-auto min-h-11 rounded-lg bg-blue-700 px-3 text-sm text-white">
     {themed?t('dashboard.guides.addItem',{defaultValue:'Add item'}):t('dashboard.wp9.addToDay',{defaultValue:'+ Add to {{day}}',day:name})}</button>}
   </header>
   {rename&&a.onRenameDay&&<form className="mb-3 flex flex-wrap items-end gap-2" aria-label="Rename day" onSubmit={async event=>{
    event.preventDefault();const title=String(new FormData(event.currentTarget).get("title")??"").trim();
    if(!title||!a.onRenameDay)return;setSavingName(true);
    try{if(await a.onRenameDay(day.id,title)){setRename(false);requestAnimationFrame(()=>trigger.current?.focus());}}finally{setSavingName(false);}
   }}>
    <label className="grid gap-1">Day title<input name="title" autoFocus required maxLength={200} defaultValue={day.title??""} className="min-h-11 rounded border border-dashboard bg-dashboard-input px-2 text-dashboard"/></label>
    <button disabled={savingName} className="min-h-11 underline">Save title</button>
    <button type="button" disabled={savingName} className="min-h-11 underline" onClick={()=>{setRename(false);requestAnimationFrame(()=>trigger.current?.focus());}}>Cancel</button>
   </form>}
   <p className="mb-2 text-xs text-gray-300">{day.items.length} {day.items.length===1?"entry":"entries"}</p>
   {groups.map((group, g) => (
    <div key={g}>
     {group.heading && <h4 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-400">{group.heading}</h4>}
     <ol className="space-y-1">{group.items.map(item)}</ol>
    </div>
   ))}
   {addEditor}
  </section>
 );
}

function ItemRow({item, index, day, days, startDate, onDrop, number, readOnly, themed, ...a}: DayListActions & {item: ReadableGuideItem; index: number; day: PlanDay; days: PlanDay[]; startDate: string | null; onDrop?: (e: React.DragEvent) => void; number?: number; readOnly?: boolean; themed: boolean}) {
 const {t, i18n} = useTranslation();
 const trigger = useRef<HTMLButtonElement>(null);
 const [menu, setMenu] = useState<'closed' | 'main' | 'days'>('closed');
 const [held, setHeld] = useState<number | null>(null);
 const title = itemTitle(item);
 return (
  <li id={"guide-entry-" + day.id + "-" + item.localId} tabIndex={-1} draggable={!!onDrop} onDragStart={onDrop ? (e) => {const v = JSON.stringify({sectionId: day.id, localId: item.localId, index}); e.dataTransfer.setData(DRAG_TYPE, v); e.dataTransfer.setData('text/plain', v); e.dataTransfer.effectAllowed = 'move';} : undefined}
   onDragOver={onDrop ? (e) => e.preventDefault() : undefined} onDrop={onDrop}
   className={`flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-white/5 ${held !== null ? 'ring-2 ring-blue-400' : ''}`}>
   {onDrop && <button type="button" aria-label={t('dashboard.wp9.reorder', {defaultValue: 'Reorder {{title}}', title})} aria-pressed={held !== null}
    className="min-h-[44px] min-w-[32px] cursor-grab text-gray-400"
    onKeyDown={(e) => {
     if (e.key === ' ') {e.preventDefault(); if (held === null) setHeld(index); else {if (held !== index) a.onMoveItem(day.id, item.localId, day.id, held, {fromIndex: index}); setHeld(null);}}
     else if (held !== null && e.key === 'ArrowDown') {e.preventDefault(); setHeld(Math.min(held + 1, day.items.length - 1));}
     else if (held !== null && e.key === 'ArrowUp') {e.preventDefault(); setHeld(Math.max(held - 1, 0));}
     else if (e.key === 'Escape') setHeld(null);
    }}>⠿</button>}
   {number !== undefined && <span aria-hidden="true" className="w-5 shrink-0 text-right text-sm tabular-nums text-gray-400">{number}.</span>}
   <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
   {readOnly
    ? item.timeLabel !== null && <span className="text-xs text-gray-300">🕒 {timeLabelText(item.timeLabel)}</span>
    : <TimeLabelChip value={item.timeLabel} onChange={(label) => a.onSetTimeLabel(day.id, item.localId, label)} />}
   {item.kind==='listItem'&&day.ownerListItems
    ? <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 text-xs text-gray-300">{t('dashboard.guides.ownerOnly',{defaultValue:'Owner only'})}</span>
    : <span className="hidden rounded bg-white/10 px-2 py-0.5 text-xs text-gray-300 sm:inline">{itemSourceText(item)}</span>}
   {!readOnly && <span className="relative" onKeyDown={event => {
    if (menu === "closed" || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (menu === "days") setMenu("main");
    else {setMenu("closed"); trigger.current?.focus();}
   }}>
    <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={menu !== "closed"} aria-label={t('dashboard.wp9.itemActions', {defaultValue: 'Actions for {{title}}', title})}
     onClick={event => {event.currentTarget.focus(); setMenu(m => m === 'closed' ? 'main' : 'closed');}} className="min-h-[44px] min-w-[44px] rounded text-gray-300 hover:bg-white/10">⋯</button>
    {menu === 'main' && (
     <div role="menu" className={`${menuPanel} w-48`}>
      <MenuItem disabled={days.length < 2} autoFocus={days.length > 1} onClick={() => setMenu('days')}>{themed ? t('dashboard.guides.moveToSection', {defaultValue: 'Move to section…'}) : t('dashboard.wp9.moveToDay', {defaultValue: 'Move to day…'})}</MenuItem>
      {item.kind === 'note' && <MenuItem onClick={()=>{setMenu('closed');a.onEditNote(day.id,item.localId,trigger.current);}}>{t('dashboard.wp9.editNote',{defaultValue:'Edit note'})}</MenuItem>}
      {item.kind === 'place' && a.onEditPlace && <MenuItem onClick={() => {setMenu('closed');a.onEditPlace?.(day.id,item.localId,trigger.current);}}>{t('dashboard.wp9.editPlace',{defaultValue:'Edit place'})}</MenuItem>}
      {item.kind === 'experience' && a.onEditExperience && <MenuItem onClick={()=>{setMenu('closed');a.onEditExperience?.(day.id,item.localId,trigger.current);}}>{t('dashboard.wp9.editExperience',{defaultValue:'Edit Experience'})}</MenuItem>}
      {item.kind === 'listItem' && <OpenSourceItem day={day.id} entry={item.localId} source={item.ref} onDone={() => setMenu('closed')} />}
      <MenuItem onClick={() => {trigger.current?.focus();setMenu('closed');a.onRemoveItem(day.id,item.localId,{index,item});}}>{t('dashboard.wp9.removeItem', {defaultValue: 'Remove from guide'})}</MenuItem>
     </div>
    )}
    {menu === 'days' && (
     <div role="menu" className={`${menuPanel} w-48`}>
      {days.map((target, i) => target.id === day.id ? null : (
       <MenuItem autoFocus={i === (days[0].id === day.id ? 1 : 0)} key={target.id} onClick={() => {setMenu('closed'); a.onMoveItem(day.id, item.localId, target.id, target.items.length, {fromIndex: index});}}>
        {themed ? (target.title || t('dashboard.guides.sectionNumber', {defaultValue: 'Section {{number}}', number: i + 1}))
         : dayChipLabel(i, startDate, i18n.language)}
       </MenuItem>
      ))}
     </div>
    )}
   </span>}
  </li>
 );
}

type ListItemRef = Extract<GuideDayItem, {kind: 'listItem'}>['ref'];
function OpenSourceItem({source, day, entry, onDone}: {source: ListItemRef; day: string; entry: string; onDone: () => void}) {
 const {t} = useTranslation();
 const navigate = useNavigate();
 const location = useLocation();
 const target = sourceItemPath(source);
 if (!target) return null;
 const open = () => {
  onDone();
  const params = new URLSearchParams(location.search);
  params.set("day", day);
  params.set("entry", entry);
  const from = {pathname: location.pathname, search: "?" + params.toString(), label: t("dashboard.wp1.back.categories.guides", {defaultValue: "Guides"})};
  // Keep the browser Back entry and the in-app Back target identical.
  navigate(from, {replace: true, state: location.state});
  navigate(target, {state: {from}});
 };
 return <MenuItem onClick={open}>{t("dashboard.wp9.openSource", {defaultValue: "Open source item"})}</MenuItem>;
}

function MenuItem({children, onClick, disabled, autoFocus}: {autoFocus?: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean}) {
 return <button type="button" role="menuitem" autoFocus={autoFocus} disabled={disabled} onClick={onClick}
  className="block min-h-[44px] w-full rounded px-2 text-left text-sm hover:bg-white/10 disabled:opacity-40">{children}</button>;
}
