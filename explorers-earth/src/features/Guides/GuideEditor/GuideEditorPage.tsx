import {request} from "../../Phase1/shareEntry";
import {useCallback, useId, useMemo, useState, useEffect, useRef} from 'react';
import {GUIDE_TIME_LABELS,normalizeTimeLabel} from '../../../../../tunes/shared/explorersGuideContract';
import {Link, useNavigate, useParams, useLocation} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {toast} from 'sonner';
import PublishPill from '../../../components/controls/PublishPill';
import ShareTab from '../../shared/list/ShareTab';
import ManageTab from '../../shared/list/ManageTab';
import useAuthStore from '../../../store/store';
import {explorersApiClient,type CollectionObservation} from '../../../lib/explorersApiClient';
import {invalidateGuides,useGuidesOwner} from '../hooks/useGuidesOwner';
import {GuideRefreshRequired, GuidesClient, type GuideObservation, type GuidePlanCoverAttempt} from '../api/guidesClient';
import {mediaContentUrl} from '../api/guidesViewModel';
import GuideTripWorkspaceCover from '../GuideTripWorkspaceCover';
import {WorkspaceEditorDialog,tripAction,tripField,tripPanel,workspaceLine} from '../TripWorkspacePresentation';
import PlanDetails,{GuidePracticalDay} from "./PlanDetails";
import GuideRouteDetailsEditor,{type GuideIdentity} from "./GuideRouteDetailsEditor";
import GuideOwnerMap, {guideMapStops} from './GuideOwnerMap';
import {guideDetailsRevision,touchesItemData,useGuidePlan} from './useGuidePlan';
import DayStrip from './DayStrip';
import DayList, {type DayListActions} from './DayList';
import GuideNoteEditor from './GuideNoteEditor';
import SmartAddBox from './SmartAddBox';
import {TripCreateLink} from '../TripCreateLink';
import {moveWorkspaceTabFocus} from '../../shared/workspaceTabKeys';
import PlanChips, {type PlanSection} from './PlanChips';
import {LinkedListsUnderItems, ManageLinkedLists} from '../../shared/list/OwnerListLinks';
import {linkedListPath} from '../../shared/list/linkRoles';
import {dayChipLabel, guideContent, itemTitle, type GuideEditorItemInput} from './dayItems';
import {guideListAdapter,saveLegacyGuideIdentity} from './guideListAdapter';
import {useCollectionReview} from '../../Phase1/useCollectionReview';
import {CollectionAccess} from '../../Phase1/CollectionAccess';
import {useOriginBack} from '../../../lib/navigation/useOriginBack';
import {withOrigin} from '../../../lib/navigation/originBack';
import {publicTripDepartureRange} from '../../shared/publicJourneyCoverMetadata';
import {SampleListBanner, useSampleState} from '../../shared/samples/SampleListBanner';

type Tab = 'plan' | 'map' | 'trips' | 'share' | 'manage';
type OriginTrip = {tripId:string;title:string;startDate:string|null;endDate:string|null;sourceGuideId:string|null;cancelled:boolean;endedEarly?:boolean;archived?:boolean;completed?:boolean};
const coverAction = 'inline-flex min-h-11 items-center rounded-lg border border-white/35 bg-slate-950/90 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60';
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
 const [savedIdentity,setSavedIdentity]=useState<GuideIdentity|null>(null);
 useEffect(()=>setSavedIdentity(null),[guide.Title,guide.Description]);
 const identity=savedIdentity??{title:guide.Title,description:guide.Description??null};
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
 const [savingAdd,setSavingAdd]=useState(false);
 const [addingFirstTheme,setAddingFirstTheme]=useState(false);
 const firstThemeTrigger=useRef<HTMLButtonElement>(null);
 const themeItems=useRef<HTMLDivElement>(null);
 const [placeTimeDraft,setPlaceTimeDraft]=useState('');
 const placeTimeOptions=useId();
 const placeTime=normalizeTimeLabel(placeTimeDraft);
 const [editingEntry,setEditingEntry]=useState<{sectionId:string;localId:string;trigger?:HTMLButtonElement|null}|null>(null);
 const [savingEntry,setSavingEntry]=useState(false);
 const saveEntry=async(action:()=>Promise<boolean>)=>{
  setSavingEntry(true);
  try{return await action();}
  finally{setSavingEntry(false);}
 };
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
 const [mapVisited,setMapVisited]=useState(tab==='map');
 useEffect(() => {if (!g.sections.some((s) => s.id === selected)) setSelected(g.sections[0]?.id ?? '');}, [g.sections, selected]);
 const days = useMemo(() => g.sections.map((s) => ({id: s.id, title: s.title, items: s.blocks.items,
  stayCheckouts:s.blocks.stay.checkoutDays?.map(checkout=>checkout.sectionId),
  ownerListItems:s.blocks.version==='guide-section-blocks/v3'})), [g.sections]);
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
  setTab('plan');setSelected(dayId);setSection('itinerary');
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
 const meta = [destinations, themedPlan ? t('dashboard.wp7.guideType.Collection',{defaultValue:'Collection'}) : days.length === 1 ? t('dashboard.wp9.oneDay', {defaultValue: '1 day'}) : t('dashboard.wp9.dayCount', {defaultValue: '{{count}} days', count: days.length})].filter(Boolean).join(' · ');
 const isVersionedPlan = plan.observation.collectionRevision!==undefined||g.sections.some(day=>day.blocks.version==='guide-section-blocks/v3');
 const add = (sectionId: string) => (item: GuideEditorItemInput) => void plan.addItem(sectionId, item);
 const closeAdd=(id:string)=>{
  setAdding(null);
  requestAnimationFrame(()=>document.getElementById('guide-add-'+id)?.focus({preventScroll:true}));
 };
 const saveNewEntry=async(id:string,item:GuideEditorItemInput)=>{
  setSavingAdd(true);
  try{
   const saved=await plan.addItem(id,item);
   if(saved)closeAdd(id);
   return saved;
  }finally{setSavingAdd(false);}
 };
 const closeFirstTheme=(saved=false)=>{
  if(savingAdd&&!saved)return;
  setAddingFirstTheme(false);
  requestAnimationFrame(()=>(saved?themeItems.current:firstThemeTrigger.current)?.focus({preventScroll:true}));
 };
 const saveFirstTheme=async(item:GuideEditorItemInput)=>{
  setSavingAdd(true);
  try{
   const saved=await plan.addFirstThemeItem(item);
   if(saved)closeFirstTheme(true);
   return saved;
  }finally{setSavingAdd(false);}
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
 const adapter = useMemo(() => guideListAdapter({guide:savedIdentity?{...guide,Title:savedIdentity.title,Description:savedIdentity.description??undefined}:guide,
  list, stopCount: stops, username, refresh, onWritten: reread}), [guide, savedIdentity, list, stops, username, refresh, reread]);
 const saveGuideDetails=async(details:typeof g.details,next:GuideIdentity)=>{
  const changedDetails=JSON.stringify(details)!==JSON.stringify(g.details);
  const changedIdentity=next.title!==identity.title||(next.description??"")!==(identity.description??"");
  if(!changedDetails&&!changedIdentity)return true;
  if(isVersionedPlan){
   const expectedVersion=guideDetailsRevision(plan.observation);
   if(changedIdentity){
    const {detail:current}=await explorersApiClient.getMyEditableCollection(collectionId);
    if(current.title!==identity.title||(current.description??"")!==(identity.description??"")){
     setSavedIdentity({title:current.title,description:current.description??null});
     void reread();
     throw new Error("The Guide name or description changed. Close and reopen Guide details to review the latest version.");
    }
   }
   if(!await plan.saveDetails(details,{identity:changedIdentity?next:undefined,expectedVersion})){
    refresh();
    return false;
   }
  }else{
   if(changedDetails&&!await plan.saveDetails(details,{}))return false;
   if(changedIdentity){
    try{await saveLegacyGuideIdentity(collectionId,identity,next);}
    catch(error){
     if(!changedDetails)throw error;
     throw new Error("The route and planning fields were saved. "+(error instanceof Error?error.message:"The name or description could not be saved.")+" Your edits are still here.");
    }
    void reread();
   }
  }
  if(changedIdentity)setSavedIdentity(next);
  invalidateGuides();
  refresh();
  return true;
 };
 const access = useCollectionReview(collectionId);
 const [visibilityEpoch,setVisibilityEpoch]=useState(0);
 const reloadAudience=()=>setVisibilityEpoch(value=>value+1);
 const [copyingGuide,setCopyingGuide]=useState(false);
 const [coverOpen,setCoverOpen]=useState(false);
 const [coverChoice,setCoverChoice]=useState<File|'default'>();
 const [coverPreview,setCoverPreview]=useState<string>();
 const [coverError,setCoverError]=useState('');
 const [coverBusy,setCoverBusy]=useState(false);
 const [coverRetry,setCoverRetry]=useState<GuidePlanCoverAttempt>();
 const [failedCoverId,setFailedCoverId]=useState<string>();
 const coverId=g.coverMediaId;
 const coverInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  setCoverPreview(undefined);
  if(!coverChoice||coverChoice==='default'||typeof URL.createObjectURL!=='function')return;
  const url=URL.createObjectURL(coverChoice);
  setCoverPreview(url);
  return ()=>URL.revokeObjectURL(url);
 },[coverChoice]);
 const dismissCover=()=>{
  if(coverBusy)return;
  if(coverRetry)void reread();
  setCoverOpen(false);setCoverChoice(undefined);setCoverError('');setCoverRetry(undefined);
 };
 const saveCover=async()=>{
  if(coverBusy||plan.incomplete||(!coverChoice&&!coverRetry))return;
  let prepared=coverRetry;
  setCoverBusy(true);
  setCoverError('');
  setCoverRetry(undefined);
  try{
   if(!prepared&&coverChoice){
    const latest=await GuidesClient.observeWholeGuide(collectionId);
    if(latest.collectionRevision===undefined){
     replace(await GuidesClient.attachCover(GuidesClient.prepareIntent(latest),coverChoice==='default'?null:coverChoice));
     refresh();
     setCoverOpen(false);setCoverChoice(undefined);
     return;
    }
    const intent=GuidesClient.preparePlanIntent(latest);
    prepared=coverChoice==='default'?{intent,mediaId:null}:await GuidesClient.preparePlanCover(intent,coverChoice);
   }
   if(!prepared)return;
   replace(await GuidesClient.attachPlanCover(prepared));
   refresh();
   setCoverOpen(false);setCoverChoice(undefined);
  }catch(failure){
   const status=(failure as {status?:number}|null)?.status;
   if(failure instanceof GuideRefreshRequired)void reread();
   else if(prepared&&(status===undefined||status>=500))setCoverRetry(prepared);
   setCoverError(failure instanceof Error?failure.message:t("guides.coverFailed",{defaultValue:"Couldn’t update the Guide cover. Try again."}));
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
  if (outcome !== 'legacy') { reloadAudience(); refresh(); reread(); return outcome === 'limited' ? false : undefined; }
  try {
   await adapter.setStatus(next);
   reloadAudience();
   toast.success(next === 'public' ? t('dashboard.wp9.nowPublic', {defaultValue: 'Guide is now Public'}) : t('dashboard.wp9.nowDraft', {defaultValue: 'Guide is now Draft'}));
  } catch (failure) {
   toast.error(failure instanceof Error ? failure.message : t('dashboard.wp9.statusFailed', {defaultValue: "Couldn't change the status."}));
   return false;
  }
 };
 const publishControl=(value:'public'|'draft')=><PublishPill kind="guide" value={value} privateComingSoon
  disabled={sample.publishDisabled || plan.incomplete} disabledReason={sample.publishReason} onChange={setStatus} />;
 return (
  <div className="mx-auto max-w-6xl px-4 pb-28 text-dashboard">
   {access.dialog}
   {pendingRemoval&&<WorkspaceEditorDialog busy={removing} onClose={()=>setPendingRemoval(null)}
    title={t('dashboard.wp9.removeLinkedItem',{defaultValue:'Remove {{title}}?',title:itemTitle(pendingRemoval[2].item)})}>
    <p>{t('dashboard.wp9.removeLinkedItemDetails',{defaultValue:'Removing this item also removes its linked costs and transport legs.'})}</p>
    <div className="flex justify-end gap-2">
     <button type="button" className={tripAction} disabled={removing} onClick={()=>setPendingRemoval(null)}>Cancel</button>
     <button type="button" className={tripAction+" bg-red-800"} disabled={removing} onClick={()=>void confirmRemoval()}>
      {t('dashboard.wp9.removeItem',{defaultValue:'Remove from guide'})}
     </button>
    </div>
   </WorkspaceEditorDialog>}
   {plan.incomplete && <p role="status">{t("dashboard.guides.incomplete", {defaultValue:"The Guide changed while loading. Reload to continue editing."})}</p>}
   <BackToOrigin />
   {sample.isSample && <div className="mt-2"><SampleListBanner part="badge" collection={guide} listId={collectionId} /></div>}
   <div className="mt-2">
    <GuideTripWorkspaceCover title={identity.title}
     media={coverId&&coverId!==failedCoverId?<img alt="" src={mediaContentUrl(coverId)} className="h-full w-full object-cover"
       onError={()=>setFailedCoverId(coverId)}/>:undefined}
     metadata={<>{meta}<span> · {stopLabel}</span></>}
     byline={<>
      {identity.description?.trim()&&<p className="line-clamp-3 whitespace-pre-line wrap-break-word text-sm text-slate-100">{identity.description}</p>}
      <div className="flex flex-wrap gap-2 pt-2">
    {import.meta.env.VITE_PHASE1_TRIPS==="true"&&!sample.isSample&&
     <TripCreateLink className={coverAction} origin={{kind:'guide',guideId:collectionId,tab,trigger:'guide-cover'}}>
      {t("trips.fromGuide","Create trip")}
     </TripCreateLink>}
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
      </div>
     </>}
     actions={<>
    {!sample.isSample&&<>
     <button type="button" disabled={coverBusy||plan.incomplete} onClick={event=>{event.currentTarget.focus({preventScroll:true});setCoverOpen(true);}}
      className={coverAction} aria-label={t("guides.changeCover",{defaultValue:"Change cover image"})}>
      {coverBusy?t("guides.coverSaving",{defaultValue:"Saving cover…"}):t("guides.cover",{defaultValue:"Cover"})}
     </button>
     {coverOpen&&<WorkspaceEditorDialog title="Guide cover" busy={coverBusy} onClose={dismissCover}>
      <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" tabIndex={-1}
       aria-label={t("guides.coverFile",{defaultValue:"Choose Guide cover image"})} disabled={coverBusy}
       onChange={event=>{
        const file=event.currentTarget.files?.[0];
        event.currentTarget.value="";
        if(file){setCoverChoice(file);setCoverRetry(undefined);setCoverError('');}
       }}/>
      {coverChoice!=='default'&&(coverPreview||(coverId&&coverId!==failedCoverId))
       ?<img alt={coverChoice?"Selected Guide cover preview":"Current Guide cover"} className="aspect-[3/1] w-full rounded-xl object-cover"
          src={coverPreview??mediaContentUrl(coverId!)}/>
       :<div className="grid aspect-[3/1] place-items-center rounded-xl bg-dashboard-card">Default Guide cover</div>}
      {coverChoice&&coverChoice!=='default'&&<p className="break-all text-sm">{coverChoice.name}</p>}
      {coverError&&<p role="alert">{coverError}</p>}
      <div className="flex flex-wrap justify-end gap-2">
       <button type="button" className={tripAction} disabled={coverBusy} onClick={()=>coverInput.current?.click()}>Choose image</button>
       {coverId&&<button type="button" className={tripAction} disabled={coverBusy||coverChoice==='default'} onClick={()=>{
        setCoverChoice('default');setCoverRetry(undefined);setCoverError('');
       }}>Use default cover</button>}
       <button type="button" className={tripAction} disabled={coverBusy} onClick={dismissCover}>Cancel</button>
       <button type="button" className={tripAction+" bg-blue-800"} disabled={coverBusy||(!coverChoice&&!coverRetry)}
        onClick={()=>void saveCover()}>{coverRetry?"Retry":"Save cover"}</button>
      </div>
     </WorkspaceEditorDialog>}
    </>}
    {!readOnly&&<GuideRouteDetailsEditor details={g.details} identity={identity} saveDetails={saveGuideDetails} buttonClass={coverAction}
      version={isVersionedPlan?guideDetailsRevision(plan.observation):undefined}/>}
    {adapter.list&&!sample.isSample?<CollectionAccess key={visibilityEpoch} list={adapter.list} summaryOnly>{current=>
     current.published&&(current.audience==='link'||current.audience==='invited')
     ?<button type="button" className={coverAction} onClick={()=>setTab('share')}>{current.audience==='link'?'Link only':'Invited only'}</button>
     :publishControl(current.published&&current.audience==='public'?'public':'draft')}</CollectionAccess>
     :publishControl(guide.Visibility?'public':'draft')}
     </>} />
   </div>
   {sample.isSample && <div className="mt-3"><SampleListBanner part="bar" collection={guide} listId={collectionId} listTitle={guide.Title}
    itemsLabel={t('dashboard.wp9.dayCount', {defaultValue: '{{count}} days', count: days.length})}
    onChanged={() => {refresh(); reread();}} onDeleted={() => navigate('/recommendations/guides')} /></div>}
   <div role="tablist" aria-label={t('dashboard.wp9.guideWorkspace',{defaultValue:'Guide workspace'})} className={"mt-4 flex flex-wrap gap-x-2 border-b sm:gap-x-5 "+workspaceLine} onKeyDown={moveWorkspaceTabFocus}>
    {(['plan','map','trips','share','manage'] as const).map((k) => (
     <button key={k} ref={k==='map'?mapTab:undefined} type="button" role="tab" aria-selected={tab === k} tabIndex={tab===k?0:-1} onClick={() => {if(k==='map')setMapVisited(true);setTab(k);}}
      className={`min-h-11 shrink-0 border-b-2 px-2 text-sm focus-visible:outline-2 ${tab === k ? 'border-blue-400 font-semibold text-dashboard' : 'border-transparent text-dashboard-muted'}`}>
      {t(`dashboard.wp9.tab.${k}`, {defaultValue: k === 'plan' ? 'Plan' : k === 'map' ? 'Map' : k === 'share' ? 'Share' : k === 'manage' ? 'Manage' : 'Trips'})}</button>
    ))}
   </div>
   {(tab==='map'||mapVisited)&&<div hidden={tab!=='map'}>{plan.incomplete?
    <p className="mt-4">{t('dashboard.wp9.mapIncomplete',{defaultValue:'Reload the Guide to show all mapped stops.'})}</p>:
    <GuideOwnerMap stops={mapStops} sections={g.sections} label={mapLabel} selectedDay={mapDay} theme={g.details.guideType==='collection'} onSelectDay={setMapDay} onViewInPlan={viewInPlan} onBackToPlan={()=>setTab('plan')} />}</div>}
   <div hidden={tab !== 'plan'}>
    <div className="mt-4"><PlanChips filled={filled} active={section} onSelect={setSection} themed={themedPlan} /></div>
    <div className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {section === 'itinerary' ? (
       <div ref={themedPlan?themeItems:undefined} tabIndex={themedPlan?-1:undefined} role={themedPlan?'group':undefined} aria-label={themedPlan?themeItemsLabel:undefined}>
       {!themedPlan&&<div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Itinerary</h2>
        {!readOnly&&<button type="button" className="min-h-11 rounded-lg bg-blue-700 px-4 text-white" onClick={()=>void plan.addDay()}>+ Add day</button>}</div>}
       {!themedPlan&&days.length>1&&<div className="mb-3"><DayStrip days={days} startDate={g.details.startDate} selectedId={selected} onSelect={setSelected}
        onDropItem={readOnly ? undefined : (from, localId, to, fromIndex) => void plan.moveItem(from, localId, to, days.find((d) => d.id === to)?.items.length ?? 0, {fromIndex})} /></div>}
       {emptyTheme&&!readOnly&&<div className="mb-4">
        <button ref={firstThemeTrigger} type="button" aria-haspopup="dialog" aria-expanded={addingFirstTheme} onClick={()=>setAddingFirstTheme(true)}
         className="min-h-11 rounded-lg border border-dashboard-border px-4 text-sm text-dashboard">{themeItemLabel}</button>
        {addingFirstTheme&&<WorkspaceEditorDialog title={themeItemLabel} onClose={()=>closeFirstTheme()} busy={savingAdd}>
         <SmartAddBox dayName={themeItemsLabel} themed chooseSource ownerListItems allowTypedExperiences onSaveItem={saveFirstTheme}
          onClose={()=>closeFirstTheme()} />
        </WorkspaceEditorDialog>}
       </div>}
       <DayList themed={themedPlan} days={days} startDate={g.details.startDate} readOnly={readOnly} allowReorder
        addBox={(id) => {
         const day=g.sections.find(row=>row.id===id);
         const editing=editingEntry?.sectionId===id?day?.blocks.items.find(item=>item.localId===editingEntry.localId):undefined;
         const name=dayName(days.findIndex(day=>day.id===id));
         if(editing?.kind==='note')return <WorkspaceEditorDialog title="Edit note" onClose={closeEntry} busy={savingEntry}>
          <GuideNoteEditor key={editing.localId} note={editing.text}
           onSave={text=>saveEntry(()=>plan.setNoteText(id,editing.localId,text))} onClose={closeEntry}/>
         </WorkspaceEditorDialog>;
         if(editing?.kind==='place'){
          const invalidTime=!themedPlan&&!!placeTimeDraft.trim()&&placeTime===null;
          return <WorkspaceEditorDialog title="Edit place" onClose={closeEntry} busy={savingEntry}>
           <SmartAddBox key={editing.localId} dayName={name} themed={themedPlan} onAdd={add(id)} initialPlace={editing.place}
            placeFieldsInvalid={invalidTime}
            placeFields={!themedPlan&&<label className="grid gap-1 text-sm">Time (optional)
             <input className={tripField} list={placeTimeOptions} value={placeTimeDraft} maxLength={20} aria-invalid={invalidTime||undefined}
              placeholder="Morning or 9:30" disabled={savingEntry} onChange={event=>setPlaceTimeDraft(event.currentTarget.value)}/>
             <datalist id={placeTimeOptions}>{GUIDE_TIME_LABELS.map(label=><option key={label} value={label}/>)}</datalist>
             {invalidTime&&<span className="text-dashboard-danger">Use a time like 9:30 or choose a time of day.</span>}
            </label>}
            onUpdatePlace={place=>saveEntry(()=>plan.setPlace(id,editing.localId,place,themedPlan?undefined:placeTime))}
            onClose={closeEntry}/>
          </WorkspaceEditorDialog>;
         }
         if(editing?.kind==='experience')return <WorkspaceEditorDialog title="Edit Experience" onClose={closeEntry} busy={savingEntry}>
          <SmartAddBox key={editing.localId} dayName={name} themed={themedPlan} onAdd={add(id)} onClose={closeEntry}
           experienceEdit={{current:{targetId:editing.targetId,title:editing.snapshot.title},hasLinks:touchesItemData(day,editing.localId),save:choice=>saveEntry(()=>plan.replaceExperience(id,editing.localId,choice))}}/>
         </WorkspaceEditorDialog>;
         const versioned=day?.blocks.version==='guide-section-blocks/v3';
         if(adding!==id||tab!=='plan')return null;
         const close=()=>{if(!savingAdd)closeAdd(id);};
         return <WorkspaceEditorDialog title={themedPlan?'Add item':'Add to '+name} onClose={close} busy={savingAdd}>
          <SmartAddBox dayName={name} themed={themedPlan} onSaveItem={item=>saveNewEntry(id,item)}
           chooseSource allowTypedExperiences={versioned} ownerListItems={versioned} onClose={close} />
         </WorkspaceEditorDialog>;
        }}
        onOpenAdd={id=>{setEditingEntry(null);setAdding(id);}} onMoveItem={(...a) => void plan.moveItem(...a)} onSetTimeLabel={(...a) => void plan.setTimeLabel(...a)}
        onRemoveItem={requestRemoval} onEditNote={(sectionId,localId,trigger)=>{setAdding(null);setEditingEntry({sectionId,localId,trigger});}}
        onEditPlace={(sectionId,localId,trigger)=>{
         const item=g.sections.find(row=>row.id===sectionId)?.blocks.items.find(row=>row.localId===localId);
         setPlaceTimeDraft(item?.timeLabel??'');
         setAdding(null);
         setEditingEntry({sectionId,localId,trigger});
        }}
        onEditExperience={isVersionedPlan?(sectionId,localId,trigger)=>{setAdding(null);setEditingEntry({sectionId,localId,trigger});}:undefined}
        onDropNew={(sectionId, toIndex, ref) => void plan.addItem(sectionId, {kind: 'listItem', timeLabel: null, ref}, toIndex)}
        onRenameDay={plan.renameDay} onInsertDay={(at) => void plan.addDay(at)} onDuplicateDay={(id) => void plan.duplicateDay(id)} onClearDay={plan.clearDay}
        onDeleteDay={plan.deleteDay} onReorderDay={plan.reorderDays} />
       </div>
      ) : (
       <>
       <PlanDetails key={section} section={section} presentation="overview" themed={themedPlan}
        details={g.details} readOnly={readOnly} saveDay={plan.saveSectionBlocks} saveDetails={plan.saveDetails}/>
       {g.sections.map((day,index)=><GuidePracticalDay key={section+day.id} section={section} day={day}
        heading={dayName(index)} readOnly={readOnly} allowDayTips
        stayDays={section==="stay"&&!themedPlan?days.map((candidate,i)=>({id:candidate.id,label:dayName(i)})):undefined}
        allowStandaloneExpenses={import.meta.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES==='true'} saveDay={plan.saveSectionBlocks}/>)}
       </>
      )}
      {section==='itinerary'&&(readOnly?<LinkedListsUnderItems collectionId={collectionId} originLabel={identity.title} readOnly />:
       <ManageLinkedLists collectionId={collectionId} rolesEnabled title={t('dashboard.guides.relatedLists',{defaultValue:'Related lists'})} onChanged={reread}
        renderListTitle={({collection})=>collection.archived?collection.title:
         <Link to={linkedListPath(collection.category,collection.id)} state={withOrigin(location,identity.title)} className="underline">{collection.title}</Link>} />)}
    </div>
   </div>
   <div className="mt-4" hidden={tab !== 'share'}>{sample.hideSharing
    ? <p className="pt-3 text-sm text-gray-400">{t('samples.cannotShare', {defaultValue: "Samples can't be shared. Make it yours to publish and share it."})}</p>
    : <ShareTab adapter={adapter} active={tab === 'share'} guide onVisibilityRefresh={reloadAudience} />}</div>
   <div className="mt-4" hidden={tab !== 'manage'}><ManageTab adapter={adapter} showLinkedLists={false} guideLifecycle /></div>
   {tab==='trips'&&<div role="tabpanel" aria-label={t('dashboard.wp9.tab.trips',{defaultValue:'Trips'})} className={"mt-4 grid gap-3 p-4 sm:p-5 "+tripPanel}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold sm:text-xl">Trips from this Guide</h2>
     {!sample.isSample&&import.meta.env.VITE_PHASE1_TRIPS==="true"&&<TripCreateLink className="inline-flex min-h-11 items-center rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white focus-visible:outline-2"
      origin={{kind:'guide',guideId:collectionId,tab,trigger:'guide-trips'}}>Create Trip</TripCreateLink>}</div>
    {originTripsFailed?<p role="alert">{t('dashboard.guides.tripsLoadFailed',{defaultValue:"Couldn't load Trips from this Guide."})}</p>
     :originTrips===null?<p role="status">{t('common.loading',{defaultValue:'Loading…'})}</p>
     :originTrips.length===0?<p>{t('dashboard.guides.noTripsFromGuide',{defaultValue:'No Trips have been created from this Guide yet.'})}</p>
     :<ul>{originTrips.map(trip=><li key={trip.tripId} className={"border-t py-2 "+workspaceLine}>
      <Link className="flex min-h-11 items-center justify-between gap-3 rounded-lg py-1 focus-visible:outline-2"
       aria-label={trip.title} to={'/recommendations/guides/trips/'+encodeURIComponent(trip.tripId)}>
       <div className="min-w-0">
        <p className="break-words font-semibold">{trip.title}</p>
        <p className="break-words text-sm text-dashboard-muted">{trip.archived?t('trips.archived',{defaultValue:'Archived'}):
        trip.cancelled?t('trips.cancelled',{defaultValue:'Cancelled'}):trip.endedEarly?'Ended early':
        trip.completed?t('trips.completed',{defaultValue:'Completed'}):t('trips.planned',{defaultValue:'Planned'})}
        {trip.startDate&&trip.endDate?` · ${publicTripDepartureRange(trip.startDate,trip.endDate,i18n.language)}`:''}</p>
       </div>
       <span aria-hidden="true" className={tripAction}>Open</span>
      </Link>
     </li>)}</ul>}
   </div>}
  </div>
 );
}
