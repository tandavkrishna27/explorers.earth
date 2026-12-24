import {request} from "../../Phase1/shareEntry";
import {useCallback, useMemo, useState, useEffect, useRef} from 'react';
import {Link, useNavigate, useParams, useLocation} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {toast} from 'sonner';
import PublishPill from '../../../components/controls/PublishPill';
import BottomAddButton from '../../../components/controls/BottomAddButton';
import ConfirmationModal from '../../../components/ui/ConfirmationModal';
import ShareTab from '../../shared/list/ShareTab';
import ManageTab from '../../shared/list/ManageTab';
import useAuthStore from '../../../store/store';
import type {CollectionObservation} from '../../../lib/explorersApiClient';
import {useGuidesOwner} from '../hooks/useGuidesOwner';
import {GuideRefreshRequired, GuidesClient, type GuideObservation, type GuidePlanCoverAttempt} from '../api/guidesClient';
import {mediaContentUrl} from '../api/guidesViewModel';
import GuideTripWorkspaceCover from '../GuideTripWorkspaceCover';
import PlanDetails from "./PlanDetails";
import GuideRouteDetailsEditor from "./GuideRouteDetailsEditor";
import GuideOwnerMap, {guideMapStops} from './GuideOwnerMap';
import {touchesItemData, useGuidePlan} from './useGuidePlan';
import DayStrip from './DayStrip';
import DayList, {type DayListActions} from './DayList';
import GuideNoteEditor from './GuideNoteEditor';
import SmartAddBox from './SmartAddBox';
import MyListsPanel from './MyListsPanel';
import {loadMyListItems, loadMyListNames} from './myListsLoad';
import PlanChips, {type PlanSection} from './PlanChips';
import {LinkedListsUnderItems, ManageLinkedLists} from '../../shared/list/OwnerListLinks';
import {linkedListPath} from '../../shared/list/linkRoles';
import {dayChipLabel, guideContent, itemTitle, type GuideEditorItemInput} from './dayItems';
import {guideListAdapter} from './guideListAdapter';
import {useCollectionReview} from '../../Phase1/useCollectionReview';
import {useOriginBack} from '../../../lib/navigation/useOriginBack';
import {withOrigin} from '../../../lib/navigation/originBack';
import {SampleListBanner, useSampleState} from '../../shared/samples/SampleListBanner';

type Tab = 'plan' | 'map' | 'trips' | 'share' | 'manage';
type OriginTrip = {tripId:string;title:string;startDate:string|null;endDate:string|null;sourceGuideId:string|null;cancelled:boolean;endedEarly?:boolean;archived?:boolean;completed?:boolean};
const WIDE = '(min-width: 768px)';
const coverAction = 'inline-flex min-h-11 items-center rounded-lg border border-white/35 bg-slate-950/90 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60';
/** md and up: the My lists column. Below md the panel lives in a bottom sheet instead. */
function useWide() {
 const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches;
 const [wide, setWide] = useState(query);
 useEffect(() => {
  if (typeof window.matchMedia !== 'function') return;
  const media = window.matchMedia(WIDE);
  const changed = () => setWide(media.matches);
  media.addEventListener?.('change', changed);
  return () => media.removeEventListener?.('change', changed);
 }, []);
 return wide;
}
type GuideRow = {documentId: string; Title: string; Description?: string; slug?: string; Visibility?: boolean; isSample?: boolean};

/**
 * The WP1 origin-back contract: return to where the guide was opened from (router state, then a
 * safe ?redirectBack=), else the Guides page. Rendered on the load-failure state too, so a guide
 * that cannot load is never a dead end.
 */
function BackToOrigin() {
 const {t} = useTranslation();
 const guidesLabel = t('dashboard.wp1.back.to', {name: t('dashboard.wp1.back.categories.guides')});
 const back = useOriginBack({to: '/recommendations/guides', label: guidesLabel});
 // A state origin carries its page name; an unlabelled origin is named only when it is the Guides page itself.
 const label = back.source === 'state' && back.label ? t('dashboard.wp1.back.to', {name: back.label})
  : back.source === 'fallback' || back.to.split(/[?#]/)[0] === '/recommendations/guides' ? guidesLabel
  : t('dashboard.wp1.back.generic', {defaultValue: 'Back'});
 return (
  <button type="button" onClick={() => back.goBack()} className="mt-4 text-xs font-semibold tracking-wide text-gray-500">
   <span aria-hidden="true">‹ </span>{label}</button>
 );
}

export default function GuideEditorPage() {
 const {t} = useTranslation();
 const {guideId = ''} = useParams();
 const owner = useGuidesOwner(guideId, true, {keepWhileRefreshing: true});
 if (owner.loading && !owner.observation) return <div aria-busy="true" className="mx-auto max-w-5xl space-y-4 p-4">{[0, 1].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl bg-gray-100" />)}</div>;
 if (owner.error || !owner.observation || !owner.guide) return (
  <div className="mx-auto max-w-6xl px-4 text-dashboard"><BackToOrigin />
   <div role="alert" className="py-6">{t('dashboard.wp9.loadFailed', {defaultValue: "Couldn't load this guide."})}{' '}
    <button type="button" onClick={owner.refresh} className="underline">{t('dashboard.wp9.retry', {defaultValue: 'Retry'})}</button></div></div>);
 return <Editor key={guideId} initial={owner.observation} guide={owner.guide as unknown as GuideRow}
  list={owner.content?.lists.get(guideId)} refresh={owner.refresh} />;
}

function Editor({initial, guide, list, refresh}: {initial: GuideObservation; guide: GuideRow; list: CollectionObservation | undefined; refresh: () => void}) {
 const {t, i18n} = useTranslation();
 const navigate = useNavigate();
 const location = useLocation();
 const username = useAuthStore((state) => (state.user as {username?: string} | null)?.username);
 const plan = useGuidePlan(initial);
 const g = plan.guide;
 const themedPlan = import.meta.env.VITE_PHASE1_GUIDE_WRITER==='true'&&g.details.guideType==='collection';
 const [tab, setTab] = useState<Tab>(((location.state as {tab?: Tab} | null)?.tab) ?? 'plan');
 const [originTrips,setOriginTrips]=useState<OriginTrip[]|null>(null);
 const [originTripsFailed,setOriginTripsFailed]=useState(false);
 useEffect(()=>{
  if(tab!=='trips'||originTrips!==null||originTripsFailed)return;
  let active=true;
  void request('trips').then((result:{items?:OriginTrip[]})=>{
   if(active)setOriginTrips(Array.isArray(result.items)?result.items.filter(trip=>trip.sourceGuideId===initial.collectionId):[]);
  }).catch(()=>{if(active)setOriginTripsFailed(true);});
  return()=>{active=false;};
 },[tab,originTrips,originTripsFailed,initial.collectionId]);
 const [section, setSection] = useState<PlanSection>('itinerary');
 const params = new URLSearchParams(location.search);
 const returnDay = params.get("day");
 const returnEntry = params.get("entry");
 const [selected, setSelected] = useState(() => g.sections.find(s => s.id === returnDay)?.id ?? g.sections[0]?.id ?? "");
 useEffect(() => {
  if (!returnDay || !returnEntry) return;
  const row = document.getElementById("guide-entry-" + returnDay + "-" + returnEntry);
  row?.focus({preventScroll: true});
  row?.scrollIntoView?.({block: "center"});
 }, [returnDay, returnEntry]);
 const [adding, setAdding] = useState<string | null>(null);
 const [addingFirstTheme,setAddingFirstTheme]=useState(false);
 const firstThemeTrigger=useRef<HTMLButtonElement>(null);
 const themeItems=useRef<HTMLDivElement>(null);
 const [editingEntry,setEditingEntry]=useState<{sectionId:string;localId:string;trigger?:HTMLButtonElement|null}|null>(null);
 const [mapDay,setMapDay]=useState('');
 const mapTab=useRef<HTMLButtonElement>(null);
 const [pendingRemoval,setPendingRemoval]=useState<Parameters<DayListActions['onRemoveItem']>|null>(null);
 const [removing,setRemoving]=useState(false);
 const closeEntry=()=>{
  const entry=editingEntry;
  setEditingEntry(null);
  if(!entry)return;
  requestAnimationFrame(()=>{
   const target=entry.trigger?.isConnected?entry.trigger:document.getElementById('guide-day-'+entry.sectionId);
   target?.focus({preventScroll:true});
  });
 };
 const wide = useWide();
 const [sheet, setSheet] = useState(false);
 useEffect(() => {if (!g.sections.some((s) => s.id === selected)) setSelected(g.sections[0]?.id ?? '');}, [g.sections, selected]);
 const days = useMemo(() => g.sections.map((s) => ({id: s.id, title: s.title, items: s.blocks.items,
  ownerListItems:s.blocks.version==='guide-section-blocks/v3'})), [g.sections]);
 const index = Math.max(0, days.findIndex((d) => d.id === selected));
 const themeItemLabel = t('dashboard.guides.addItem',{defaultValue:'Add item'});
 const themeItemsLabel = t('dashboard.guides.items',{defaultValue:'Items'});
 const dayName = (i: number) => themedPlan
  ? (days[i]?.title||themeItemsLabel)
  : dayChipLabel(i, g.details.startDate, i18n.language);
 const mapLabel=useCallback((i:number)=>g.details.guideType==='collection'
  ?g.sections[i].title||t('dashboard.wp9.mapSection',{defaultValue:'Section {{count}}',count:i+1})
  :dayChipLabel(i,g.details.startDate,i18n.language),[g.sections,g.details.guideType,g.details.startDate,i18n.language,t]);
 const mapStops=useMemo(()=>guideMapStops(g.sections,mapLabel),[g.sections,mapLabel]);
 const viewInPlan=(dayId:string,localId:string)=>{
  setTab('plan');setSelected(dayId);setSection('itinerary');setSheet(false);
  requestAnimationFrame(()=>{
   const row=document.getElementById('guide-entry-'+dayId+'-'+localId);
   row?.focus({preventScroll:true});
   row?.scrollIntoView?.({block:'center'});
  });
 };
 const place = g.details.place;
 const destinations = 'isMultiCity' in place
  ? [place.starting,...place.intermediateCities,place.ending].map(stop=>stop.Place_Name.trim()).filter(Boolean).join(' → ')
  : 'name' in place ? place.name : null;
 const {stops} = guideContent(days.map(day => day.ownerListItems?day.items.filter(item=>item.kind!=='listItem'):day.items))!;
 const stopLabel = t("dashboard.wp3a.itemCount.guides", {count: stops, defaultValue: stops === 1 ? "1 stop" : "{{count}} stops"});
 const meta = [destinations, themedPlan ? t('guides.themeLabel',{defaultValue:'Theme Guide'}) : days.length === 1 ? t('dashboard.wp9.oneDay', {defaultValue: '1 day'}) : t('dashboard.wp9.dayCount', {defaultValue: '{{count}} days', count: days.length})].filter(Boolean).join(' · ');
 const isVersionedPlan = plan.observation.collectionRevision!==undefined||g.sections.some(day=>day.blocks.version==='guide-section-blocks/v3');
 const add = (sectionId: string) => (item: GuideEditorItemInput) => void plan.addItem(sectionId, item);
 const closeFirstTheme=(saved=false)=>{
  setAddingFirstTheme(false);
  requestAnimationFrame(()=>(saved?themeItems.current:firstThemeTrigger.current)?.focus({preventScroll:true}));
 };
 const saveFirstTheme=async(item:GuideEditorItemInput)=>{
  const saved=await plan.addFirstThemeItem(item);
  if(saved)closeFirstTheme(true);
  return saved;
 };
 const requestRemoval:DayListActions['onRemoveItem']=(...args)=>{
  const [sectionId,localId]=args;
  const day=g.sections.find(section=>section.id===sectionId);
  if(day?.blocks.version==='guide-section-blocks/v3'&&touchesItemData(day,localId))setPendingRemoval(args);
  else void plan.removeItem(...args);
 };
 const confirmRemoval=async()=>{
  if(!pendingRemoval||removing)return;
  setRemoving(true);
  try{
   if(await plan.removeItem(...pendingRemoval,true)){
    setPendingRemoval(null);
    requestAnimationFrame(()=>document.getElementById('guide-day-'+pendingRemoval[0])?.focus({preventScroll:true}));
   }
  }finally{setRemoving(false);}
 };
 const filled = {
  stay: g.sections.some((s) => s.blocks.stay.accommodations.length > 0), transport: g.sections.some((s) => s.blocks.transport.segments.length > 0),
  budget: g.sections.some((s) => s.blocks.budget.entries.length > 0 || !!s.blocks.budget.standalone?.length),
  tips: g.details.tipsNotes != null || g.sections.some(day => day.blocks.items.some(item => item.kind === "place" && !!item.place.tips)),
 };
 // WP11 (mocks v3): a sample guide keeps reorder but shows no Add, day/item menus, My lists or sharing.
 const sample = useSampleState(guide);
 const readOnly = sample.isSample || plan.incomplete;
 const emptyTheme = themedPlan&&!g.sections.length;
 const {replace} = plan;
 const collectionId = initial.collectionId;
 const reread = useCallback(() => GuidesClient.observeWholeGuide(collectionId).then(replace).catch(() => {/* the next plan command re-reads on 409 */}), [collectionId, replace]);
 const adapter = useMemo(() => guideListAdapter({guide, list, stopCount: stops, username, refresh, onWritten: reread}), [guide, list, stops, username, refresh, reread]);
 // Mounted only when visible (desktop column or open phone sheet), so the lists load on open.
 const panel = <MyListsPanel loadLists={loadMyListNames} loadItems={loadMyListItems} selectedDayName={dayName(index)} onAdd={add(selected)}
  ownerOnly={days[index]?.ownerListItems}
  mapLabel={t('dashboard.guides.mappedStops',{defaultValue:'Mapped stops'})}
  map={<div className="space-y-2 p-2">
   <button type="button" className="min-h-11 underline" onClick={()=>{setTab('map');setSheet(false);requestAnimationFrame(()=>mapTab.current?.focus());}}>
    {t('dashboard.guides.openMap',{defaultValue:'Open map'})}
   </button>
   {mapStops.length
    ? <ul className="space-y-1">{mapStops.map(stop=><li key={stop.dayId+":"+stop.localId}>
       <button type="button" className="min-h-[40px] text-left underline"
        onClick={()=>viewInPlan(stop.dayId,stop.localId)}>
        {stop.name} · {stop.dayTitle}
       </button>
      </li>)}</ul>
    : <p>{t("dashboard.guides.noMappedStops",{defaultValue:"Add a place with a map location to see it here."})}</p>}
  </div>} />;
 const access = useCollectionReview(collectionId);
 const [copyingGuide,setCopyingGuide]=useState(false);
 const [coverBusy,setCoverBusy]=useState(false);
 const [coverRetry,setCoverRetry]=useState<GuidePlanCoverAttempt>();
 const [failedCoverId,setFailedCoverId]=useState<string>();
 const coverId=g.coverMediaId;
 const coverInput=useRef<HTMLInputElement>(null);
 const saveCover=async(file?:File)=>{
  if(coverBusy||plan.incomplete)return;
  let prepared=file?undefined:coverRetry;
  setCoverBusy(true);
  setCoverRetry(undefined);
  try{
   if(file){
    const latest=await GuidesClient.observeWholeGuide(collectionId);
    if(latest.collectionRevision===undefined){
     replace(await GuidesClient.attachCover(GuidesClient.prepareIntent(latest),file));
     refresh();
     return;
    }
    prepared=await GuidesClient.preparePlanCover(GuidesClient.preparePlanIntent(latest),file);
   }
   if(!prepared)return;
   replace(await GuidesClient.attachPlanCover(prepared));
   refresh();
  }catch(failure){
   const status=(failure as {status?:number}|null)?.status;
   if(failure instanceof GuideRefreshRequired)void reread();
   else if(prepared&&(status===undefined||status>=500))setCoverRetry(prepared);
   toast.error(failure instanceof Error?failure.message:t("guides.coverFailed",{defaultValue:"Couldn’t update the Guide cover. Try again."}));
  }finally{
   setCoverBusy(false);
  }
 };
 const copyAttempt=useRef<{input:{sourceId:string;revision:number;legacyRevision:number};key:string}|undefined>(undefined);
 const setStatus = async (next: 'draft' | 'public'): Promise<void | false> => {
  if (!adapter.list || sample.publishDisabled || plan.incomplete) return false;
  if(import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"&&next==="public"&&g.details.guideType==="itinerary"&&
     !g.sections.some(day=>day.blocks.items.some(item=>item.kind==="place"&&item.place.geometry))){
    toast.error(t("guides.mappedStopRequired","Add at least one mapped stop before publishing this itinerary."));
    return false;
  }
  const outcome = await access.review(adapter.list, next);
  if (outcome === 'cancelled') return false;
  if (outcome !== 'legacy') { refresh(); reread(); return outcome === 'limited' ? false : undefined; }
  try {
   await adapter.setStatus(next);
   toast.success(next === 'public' ? t('dashboard.wp9.nowPublic', {defaultValue: 'Guide is now Public'}) : t('dashboard.wp9.nowDraft', {defaultValue: 'Guide is now Draft'}));
  } catch (failure) {
   toast.error(failure instanceof Error ? failure.message : t('dashboard.wp9.statusFailed', {defaultValue: "Couldn't change the status."}));
   return false;
  }
 };
 return (
  <div className="mx-auto max-w-6xl px-4 pb-28 text-dashboard">
   {access.dialog}
   <ConfirmationModal isOpen={pendingRemoval!==null} isLoading={removing} isDanger
    title={t('dashboard.wp9.removeLinkedItem',{defaultValue:'Remove {{title}}?',title:pendingRemoval?itemTitle(pendingRemoval[2].item):''})}
    message={t('dashboard.wp9.removeLinkedItemDetails',{defaultValue:'Removing this item also removes its linked costs and transport legs.'})}
    confirmText={t('dashboard.wp9.removeItem',{defaultValue:'Remove from guide'})}
    cancelText={t('dashboard.wp9.cancel',{defaultValue:'Cancel'})}
    onConfirm={()=>void confirmRemoval()} onClose={()=>setPendingRemoval(null)} />
   {plan.incomplete && <p role="status">{t("dashboard.guides.incomplete", {defaultValue:"The Guide changed while loading. Reload to continue editing."})}</p>}
   <BackToOrigin />
   {sample.isSample && <div className="mt-2"><SampleListBanner part="badge" collection={guide} listId={collectionId} /></div>}
   <div className="mt-2">
    <GuideTripWorkspaceCover title={guide.Title}
     media={coverId&&coverId!==failedCoverId?<img alt="" src={mediaContentUrl(coverId)} className="h-full w-full object-cover"
       onError={()=>setFailedCoverId(coverId)}/>:undefined}
     metadata={<>{meta}<span> · {stopLabel}</span></>}
     byline={guide.Description?.trim()?<p className="line-clamp-3 whitespace-pre-line wrap-break-word text-sm text-slate-100">{guide.Description}</p>:undefined}
     actions={<>
    {!sample.isSample&&<>
     <input ref={coverInput} type="file" accept="image/*" className="sr-only" aria-label={t("guides.coverFile",{defaultValue:"Choose Guide cover image"})}
      onChange={event=>{
       const file=event.currentTarget.files?.[0];
       event.currentTarget.value="";
       if(file)void saveCover(file);
      }}/>
     <button type="button" disabled={coverBusy||plan.incomplete} onClick={()=>coverInput.current?.click()}
      className={coverAction} aria-label={t("guides.changeCover",{defaultValue:"Change cover image"})}>
      {coverBusy?t("guides.coverSaving",{defaultValue:"Saving cover…"}):t("guides.changeCover",{defaultValue:"Change cover"})}
     </button>
     {coverRetry&&<button type="button" disabled={coverBusy||plan.incomplete} onClick={()=>void saveCover()}
      className={coverAction}>
      {t("guides.retryCover",{defaultValue:"Retry cover"})}
     </button>}
    </>}
    {!readOnly&&!sample.isSample&&<div className="[&>button]:min-h-11 [&>button]:border-white/35 [&>button]:bg-slate-950/90 [&>button]:font-medium [&>button]:text-white [&>button:hover]:bg-slate-800 [&>button:focus-visible]:outline-2 [&>button:focus-visible]:outline-offset-2 [&>button:focus-visible]:outline-white">
     <GuideRouteDetailsEditor details={g.details} saveDetails={plan.saveDetails}/>
    </div>}
    <PublishPill kind="guide" value={guide.Visibility ? 'public' : 'draft'} privateComingSoon disabled={sample.publishDisabled || plan.incomplete} disabledReason={sample.publishReason} onChange={setStatus} />
    {!wide && tab === 'plan' && !readOnly && !emptyTheme && <button type="button" onClick={() => setSheet(true)} className={coverAction+" md:hidden"}>
     {t('dashboard.wp9.myLists', {defaultValue: 'My lists'})}</button>}
    {import.meta.env.VITE_PHASE1_TRIPS==="true"&&!sample.isSample&&
     <a className={coverAction}
      href={"/recommendations/guides/trips?guide="+encodeURIComponent(collectionId)}>{t("trips.fromGuide","Create trip")}</a>}
    {import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"&&!sample.isSample&&
     <button type="button" disabled={copyingGuide} className={coverAction}
       onClick={async()=>{
        setCopyingGuide(true);
        try{
         if(copyAttempt.current?.input.sourceId!==collectionId){
          const {plan}=await request("collections/"+collectionId+"/guide/plan");
          copyAttempt.current={key:crypto.randomUUID(),input:{sourceId:collectionId,revision:plan.collectionRevision,legacyRevision:plan.legacyRevision}};
         }
         const {input,key}=copyAttempt.current;
         const {draftId}=await request("copies",input,undefined,"POST",key);
         copyAttempt.current=undefined;
         navigate("/recommendations/guides/"+draftId);
        }catch(error){
         const status=(error as {status?:number}).status;
         if(status&&status<500)copyAttempt.current=undefined;
         toast.error(t("guides.copyFailed",{defaultValue:"Couldn’t copy this Guide. Check the latest plan and try again."}));
         setCopyingGuide(false);
        }
       }}>{t("guides.copyAction",{defaultValue:"Make a copy"})}</button>}
     </>} />
   </div>
   {sample.isSample && <div className="mt-3"><SampleListBanner part="bar" collection={guide} listId={collectionId} listTitle={guide.Title}
    itemsLabel={t('dashboard.wp9.dayCount', {defaultValue: '{{count}} days', count: days.length})}
    onChanged={() => {refresh(); reread();}} onDeleted={() => navigate('/recommendations/guides')} /></div>}
   <div role="tablist" aria-label={t('dashboard.wp9.guideWorkspace',{defaultValue:'Guide workspace'})} className="mt-4 flex justify-center gap-4 border-b border-dashboard sm:gap-6">
    {(['plan','map','trips','share','manage'] as const).map((k) => (
     <button key={k} ref={k==='map'?mapTab:undefined} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
      className={`min-h-[44px] px-1 text-sm ${tab === k ? 'border-b-2 border-current font-semibold text-dashboard' : 'text-dashboard-muted'}`}>
      {t(`dashboard.wp9.tab.${k}`, {defaultValue: k === 'plan' ? 'Plan' : k === 'map' ? 'Map' : k === 'share' ? 'Share' : k === 'manage' ? 'Manage' : 'Trips'})}</button>
    ))}
   </div>
   {tab==='map'&&(plan.incomplete?
    <p className="mt-4">{t('dashboard.wp9.mapIncomplete',{defaultValue:'Reload the Guide to show all mapped stops.'})}</p>:
    <GuideOwnerMap stops={mapStops} sections={g.sections} label={mapLabel} selectedDay={mapDay} theme={g.details.guideType==='collection'} onSelectDay={setMapDay} onViewInPlan={viewInPlan} />)}
   <div hidden={tab !== 'plan'}>
    <div className="mt-4"><PlanChips filled={filled} active={section} onSelect={setSection} themed={themedPlan} /></div>
    {!themedPlan&&<DayStrip days={days} startDate={g.details.startDate} selectedId={selected} onSelect={setSelected} onAddDay={readOnly ? undefined : () => void plan.addDay()}
     onDropItem={readOnly ? undefined : (from, localId, to, fromIndex) => void plan.moveItem(from, localId, to, days.find((d) => d.id === to)?.items.length ?? 0, {fromIndex})} />}
    <div className="mt-4 flex flex-col gap-6 md:flex-row">
     <div className="min-w-0 flex-1">
      {section === 'itinerary' ? (
       <div ref={themedPlan?themeItems:undefined} tabIndex={themedPlan?-1:undefined} role={themedPlan?'group':undefined} aria-label={themedPlan?themeItemsLabel:undefined}>
       {emptyTheme&&!readOnly&&<div className="mb-4">
        <button ref={firstThemeTrigger} type="button" aria-expanded={addingFirstTheme} onClick={()=>setAddingFirstTheme(true)}
         className="min-h-11 rounded-lg border border-dashboard-border px-4 text-sm text-dashboard">{themeItemLabel}</button>
        {addingFirstTheme&&<SmartAddBox dayName={themeItemsLabel} themed ownerListItems allowTypedExperiences onSaveItem={saveFirstTheme}
         onClose={()=>closeFirstTheme()} />}
       </div>}
       <DayList themed={themedPlan} days={days} startDate={g.details.startDate} readOnly={readOnly} allowReorder
        addBox={(id) => {
         const day=g.sections.find(row=>row.id===id);
         const editing=editingEntry?.sectionId===id?day?.blocks.items.find(item=>item.localId===editingEntry.localId):undefined;
         const name=dayName(days.findIndex(day=>day.id===id));
         if(editing?.kind==='note')return <GuideNoteEditor key={editing.localId} note={editing.text}
          onSave={text=>plan.setNoteText(id,editing.localId,text)} onClose={closeEntry} />;
         if(editing?.kind==='place')return <SmartAddBox key={editing.localId} dayName={name} themed={themedPlan} onAdd={add(id)} initialPlace={editing.place}
          onUpdatePlace={place=>plan.setPlace(id,editing.localId,place)} onClose={closeEntry} />;
         if(editing?.kind==='experience')return <SmartAddBox key={editing.localId} dayName={name} themed={themedPlan} onAdd={add(id)} onClose={closeEntry}
          experienceEdit={{current:{targetId:editing.targetId,title:editing.snapshot.title},hasLinks:touchesItemData(day,editing.localId),save:choice=>plan.replaceExperience(id,editing.localId,choice)}} />;
         const versioned=day?.blocks.version==='guide-section-blocks/v3';
         return adding===id?<SmartAddBox dayName={name} themed={themedPlan} onAdd={add(id)} allowTypedExperiences={versioned} ownerListItems={versioned}
          onClose={()=>setAdding(null)} />:null;
        }}
        onOpenAdd={id=>{setEditingEntry(null);setAdding(id);}} onMoveItem={(...a) => void plan.moveItem(...a)} onSetTimeLabel={(...a) => void plan.setTimeLabel(...a)}
        onRemoveItem={requestRemoval} onEditNote={(sectionId,localId,trigger)=>{setAdding(null);setEditingEntry({sectionId,localId,trigger});}}
        onEditPlace={(sectionId,localId,trigger)=>{setAdding(null);setEditingEntry({sectionId,localId,trigger});}}
        onEditExperience={isVersionedPlan?(sectionId,localId,trigger)=>{setAdding(null);setEditingEntry({sectionId,localId,trigger});}:undefined}
        onDropNew={(sectionId, toIndex, ref) => void plan.addItem(sectionId, {kind: 'listItem', timeLabel: null, ref}, toIndex)}
        onInsertDay={(at) => void plan.addDay(at)} onDuplicateDay={(id) => void plan.duplicateDay(id)} onClearDay={(id) => void plan.clearDay(id)}
        onDeleteDay={(id) => void plan.deleteDay(id)} onMoveDay={(id, to, from) => void plan.moveDay(id, to, from)} />
       </div>
      ) : (
       <PlanDetails key={section+selected} section={section} themed={themedPlan} day={g.sections.find(day=>day.id===selected)}
        details={g.details} readOnly={readOnly} allowStandaloneExpenses={import.meta.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES==='true'} saveDay={plan.saveSectionBlocks} saveDetails={plan.saveDetails}/>
      )}
      {!readOnly && !themedPlan && <button type="button" onClick={() => void plan.addDay()} className="mt-4 hidden min-h-[44px] rounded-lg border border-dashed border-dashboard-border px-4 text-sm text-dashboard md:inline-block">
       {t('dashboard.wp9.addDay', {defaultValue: '+ Add day'})}</button>}
      {readOnly?<LinkedListsUnderItems collectionId={collectionId} originLabel={guide.Title} readOnly />:
       <ManageLinkedLists collectionId={collectionId} rolesEnabled title={t('dashboard.guides.relatedLists',{defaultValue:'Related lists'})} onChanged={reread}
        renderListTitle={({collection})=>collection.archived?collection.title:
         <Link to={linkedListPath(collection.category,collection.id)} state={withOrigin(location,guide.Title)} className="underline">{collection.title}</Link>} />}
     </div>
     {wide && !readOnly && !emptyTheme && <div className="hidden md:block">{panel}</div>}
    </div>
    {sheet && !wide && !readOnly && !emptyTheme && (
     <div role="dialog" aria-modal="true" aria-label={t('dashboard.wp9.myLists', {defaultValue: 'My lists'})} className="fixed inset-0 z-[60] flex items-end bg-black/40 md:hidden"
      onClick={(e) => {if (e.target === e.currentTarget) setSheet(false);}} onKeyDown={(e) => {if (e.key === 'Escape') setSheet(false);}}>
      <div className="max-h-[80vh] w-full overflow-y-auto rounded-t-2xl bg-slate-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
       <div className="mb-2 text-right"><button type="button" autoFocus onClick={() => setSheet(false)} className="min-h-[44px] px-3 text-sm text-gray-300">{t('dashboard.wp9.done', {defaultValue: 'Done'})}</button></div>
       {panel}
      </div>
     </div>
    )}
    <BottomAddButton label={themedPlan?themeItemLabel:t('dashboard.wp9.addToDayLabel', {defaultValue: 'Add to {{day}}', day: dayName(index)})} onClick={() => setAdding(selected)} hidden={tab !== 'plan' || adding !== null || editingEntry !== null || readOnly || emptyTheme} />
   </div>
   <div hidden={tab !== 'share'}>{sample.hideSharing
    ? <p className="pt-3 text-sm text-gray-400">{t('samples.cannotShare', {defaultValue: "Samples can't be shared. Make it yours to publish and share it."})}</p>
    : <ShareTab adapter={adapter} active={tab === 'share'} />}</div>
   <div hidden={tab !== 'manage'}><ManageTab adapter={adapter} showLinkedLists={false} /></div>
   <div role="tabpanel" aria-label={t('dashboard.wp9.tab.trips',{defaultValue:'Trips'})} hidden={tab !== 'trips'} className="mt-4">
    {originTripsFailed?<p role="alert">{t('dashboard.guides.tripsLoadFailed',{defaultValue:"Couldn't load Trips from this Guide."})}</p>
     :originTrips===null?<p role="status">{t('common.loading',{defaultValue:'Loading…'})}</p>
     :originTrips.length===0?<p>{t('dashboard.guides.noTripsFromGuide',{defaultValue:'No Trips have been created from this Guide yet.'})}</p>
     :<ul className="space-y-2">{originTrips.map(trip=><li key={trip.tripId} className="rounded-xl border border-dashboard-border p-3">
      <a className="font-medium underline" href={'/recommendations/guides/trips/'+encodeURIComponent(trip.tripId)}>{trip.title}</a>
      <p className="text-sm text-dashboard-muted">{trip.archived?t('trips.archived',{defaultValue:'Archived'}):
        trip.cancelled?t('trips.cancelled',{defaultValue:'Cancelled'}):trip.endedEarly?'Ended early':
        trip.completed?t('trips.completed',{defaultValue:'Completed'}):t('trips.planned',{defaultValue:'Planned'})}
       {trip.startDate&&trip.endDate?` · ${trip.startDate} – ${trip.endDate}`:''}</p>
     </li>)}</ul>}
   </div>
  </div>
 );
}
