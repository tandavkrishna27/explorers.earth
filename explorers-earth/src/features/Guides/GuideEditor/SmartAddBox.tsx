import {useEffect, useId, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import type {GuideDayItemInput} from '../../../../../tunes/shared/explorersGuideContract';
import {MIN_SEARCH_CHARS, useGooglePlaceResults} from './GooglePlaceResults';
import type {GooglePick} from './googlePlaceSearch';
import {searchMyLists, type MyListHit} from './myListsSearch';
import {request} from '../../Phase1/shareEntry';
import {catalogPage} from '../../../../../tunes/shared/phase1/catalog';
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from '../components/destinationCoordinates';
import type {GuideEditorItemInput, GuideExperienceChoice} from './dayItems';
import {tripField} from '../TripWorkspacePresentation';

type ManualPlace = Extract<GuideDayItemInput,{kind:'place'}>['place'];
type AddHandler = {onAdd: (item: GuideEditorItemInput) => void; onSaveItem?: never}
 | {onAdd?: never; onSaveItem: (item: GuideEditorItemInput) => Promise<boolean>};
type Props = AddHandler & {dayName: string; onClose: () => void; chooseSource?:boolean; allowTypedExperiences?:boolean; ownerListItems?:boolean; themed?:boolean;
 initialPlace?:ManualPlace; onUpdatePlace?:(place:ManualPlace)=>Promise<boolean>;
 experienceEdit?:{current:GuideExperienceChoice;hasLinks:boolean;save:(choice:GuideExperienceChoice)=>Promise<boolean>}};
type Option = {id: string; group: 'experiences'|'lists' | 'google' | 'note'; label: React.ReactNode; item: GuideEditorItemInput};
type Source = Option['group']|'all'|'manual';
const sourceLabels:Record<Source,string>={all:'All sources',google:'Place',experiences:'Experience',lists:'My lists',manual:'Manual place',note:'Note'};

// The server overrides place.localId.
const placeItem = (p: GooglePick): GuideDayItemInput => ({kind: 'place', timeLabel: null, place: {
 localId: 'new', placeId: p.placeId, name: p.name, formattedAddress: p.formattedAddress,
 geometry: p.lat !== null && p.lng !== null ? {location: {lat: p.lat, lng: p.lng}} : null, types: p.types.slice(0, 32), tips: null, photos: [],
 priceLevel: null, priceRange: null, customBudget: null, budgetAmount: null, budgetCurrency: null, source: 'google', verified: true}});

/**
 * GD-18/25: in place at the end of a day; saved items → Google → note; stays open for the next item; Esc closes.
 * Enter adds the typed text as a note unless an option was chosen with the arrow keys (aria-activedescendant).
 */
export default function SmartAddBox({dayName,onAdd,onSaveItem,onClose,chooseSource=false,allowTypedExperiences=false,ownerListItems,themed=false,initialPlace,onUpdatePlace,experienceEdit}:Props) {
 const {t} = useTranslation();
 const [query, setQuery] = useState('');
 const [source,setSource]=useState<Source>('all');
 const [hits, setHits] = useState<MyListHit[]>([]);
 const [experiences,setExperiences]=useState<{query:string;items:GuideExperienceChoice[];failed?:boolean}>();
 const [replacement,setReplacement]=useState<GuideExperienceChoice|null>(null);
 const [savingExperience,setSavingExperience]=useState(false);
 const [savingPlace,setSavingPlace]=useState(false);
 const [savingItem,setSavingItem]=useState(false);
 const [itemError,setItemError]=useState(false);
 const itemPending=useRef(false);
 const [active, setActive] = useState(-1);
 const [manualOpen,setManualOpen]=useState(Boolean(initialPlace)),[manualName,setManualName]=useState(initialPlace?.name??''),[manualAddress,setManualAddress]=useState(initialPlace?.formattedAddress??''),[manualCoordinates,setManualCoordinates]=useState(initialPlace?.geometry?formatDestinationCoordinates(initialPlace.geometry.location):'');
 const [locationBusy,setLocationBusy]=useState(false),[manualError,setManualError]=useState('');
 const input = useRef<HTMLInputElement>(null);
 const placeNameInput=useRef<HTMLInputElement>(null);
 const listId = useId();
 const editingExperience=!!experienceEdit;
 const editingPlace=!!initialPlace;
 const saving=savingExperience||savingPlace||savingItem;
 const searchExperiences=editingExperience||(allowTypedExperiences&&(source==='all'||source==='experiences'));
 const searchPlaces=!editingExperience&&(source==='all'||source==='google');
 const searchLists=!editingExperience&&(source==='all'||source==='lists');
 const allowNote=!editingExperience&&(source==='all'||source==='note');
 const google = useGooglePlaceResults(searchPlaces?query:'');
 useEffect(()=>{(editingPlace?placeNameInput.current:input.current)?.focus();},[editingPlace]);
 useEffect(() => {
  setActive(-1);
  const q = query.trim();
  setHits([]);
  if (q.length < MIN_SEARCH_CHARS) {setExperiences(undefined);return;}
  const controller = new AbortController();
  const timer = setTimeout(() => {
   if(searchLists)void searchMyLists(q,controller.signal).then(found=>{if(!controller.signal.aborted)setHits(found);}).catch(()=>undefined);
   if(searchExperiences&&q.length<=120)void (async()=>{
    try{
     const result=catalogPage.parse(await request('experience-catalog?'+new URLSearchParams({intent:'recommend',q})));
     if(!controller.signal.aborted)setExperiences({query:q,items:result.items});
    }catch{
     if(!controller.signal.aborted)setExperiences({query:q,items:[],failed:true});
    }
   })();
  }, 200);
  return () => {clearTimeout(timer); controller.abort();};
 }, [query,searchLists,searchExperiences]);
 const added = async (item:GuideEditorItemInput) => {
  if(itemPending.current)return false;
  if(experienceEdit){
   if(item.kind==='experience')setReplacement({targetId:item.targetId,title:item.snapshot.title});
  }else if(onSaveItem){
   itemPending.current=true;
   setSavingItem(true);
   setItemError(false);
   try{
    const saved=await onSaveItem(item);
    setItemError(!saved);
    return saved;
   }catch{
    setItemError(true);
    return false;
   }finally{
    itemPending.current=false;
    setSavingItem(false);
   }
  }else onAdd?.(item);
  setQuery('');setHits([]);setActive(-1);input.current?.focus();
  return true;
 };
 const saveExperience=async()=>{
  if(!experienceEdit||!replacement||savingExperience)return;
  setSavingExperience(true);
  try {if(await experienceEdit.save(replacement))onClose();}
  finally {setSavingExperience(false);}
 };
 const saveManualPlace=async()=>{
  if(savingPlace||savingItem)return;
  const name=manualName.trim(),coordinates=parseDestinationCoordinates(manualCoordinates);
  if(!name){setManualError('Enter a place name.');return;}
  if(manualCoordinates.trim()&&!coordinates){setManualError('Enter coordinates as latitude, longitude.');return;}
  const place:ManualPlace=initialPlace?{...initialPlace,name,formattedAddress:manualAddress.trim()||null,geometry:coordinates?{location:coordinates}:null}:
   {localId:'new',placeId:crypto.randomUUID(),name,formattedAddress:manualAddress.trim()||null,geometry:coordinates?{location:coordinates}:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'manual',verified:false};
  if(initialPlace&&onUpdatePlace){
   setSavingPlace(true);
   setManualError('');
   try{
    if(await onUpdatePlace(place).catch(()=>false)){onClose();return;}
    setManualError(t('dashboard.guides.placeSaveFailed',{defaultValue:'Could not save this place. Try again.'}));
   }finally{setSavingPlace(false);}
   return;
  }
  if(!await added({kind:'place',timeLabel:null,place}))return;
  setManualOpen(false);setManualName('');setManualAddress('');setManualCoordinates('');setManualError('');
 };
 const note = query.trim();
 const catalogMatches=searchExperiences&&experiences?.query===note?experiences:undefined;
 const options: Option[] = note ? [
  ...(catalogMatches?.items??[]).filter(item=>item.targetId!==experienceEdit?.current.targetId)
   .map((item):Option=>({id:`${listId}-e-${item.targetId}`,group:'experiences',label:<><span className="min-w-0 truncate">{item.title}</span><span className="shrink-0 text-xs text-gray-400">Experience</span></>,item:{kind:'experience',timeLabel:null,targetId:item.targetId,snapshot:{title:item.title}}})),
  ...(searchLists?hits.map((hit): Option => ({id: `${listId}-l-${hit.recommendationId}`, group: 'lists',
   label: <><span className="min-w-0 truncate">{hit.title}</span><span className="shrink-0 text-xs text-gray-400">{hit.subtitle}
    {ownerListItems&&<> · {t('dashboard.guides.ownerOnly',{defaultValue:'Owner only'})}</>}</span></>,
   item: {kind: 'listItem', timeLabel: null, ref: {recommendationId: hit.recommendationId, collectionId: hit.collectionId}}})):[]),
  ...(searchPlaces?google.map((p): Option => ({id: `${listId}-g-${p.placeId}`, group: 'google',
   label: <span className="flex flex-col"><span className="text-sm">{p.name}</span>{p.formattedAddress && <span className="text-xs text-gray-400">{p.formattedAddress}</span>}</span>,
   item: placeItem(p)})):[]),
  ...(allowNote?[{id:`${listId}-note`,group:'note',label:t('dashboard.wp9.addAsNote',{defaultValue:'Add as a note: "{{text}}"',text:note}),item:{kind:'note',timeLabel:null,text:note}} satisfies Option]:[]),
 ] : [];
 const current = active >= 0 && active < options.length ? options[active] : undefined;
 const keys = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'ArrowDown' && options.length) {e.preventDefault(); setActive((i) => Math.min(i + 1, options.length - 1));}
  else if (e.key === 'ArrowUp' && options.length) {e.preventDefault(); setActive((i) => Math.max(i - 1, -1));}
  else if (e.key === 'Enter' && note) {
   e.preventDefault();
   if(current)void added(current.item);
   else if(allowNote)void added({kind:'note',timeLabel:null,text:note});
  }
 };
 const heading = (group: Option['group']) => group === 'experiences' ? t('guides.experiences',{defaultValue:'Experiences'}) : group === 'lists' ? t('dashboard.wp9.fromMyLists', {defaultValue: 'From my lists'})
  : group === 'google' ? t('dashboard.wp9.google', {defaultValue: 'Google'}) : null;
 return (
  <div className={chooseSource?"grid gap-3":"mt-3 rounded-xl border border-white/10 bg-white/5 p-3"} onKeyDown={(e)=>{if(e.key==='Escape'&&!saving&&!chooseSource)onClose();}}>
   {chooseSource&&<label className="grid gap-1 text-sm">Add
    <select aria-label="Add" className={tripField} value={source} disabled={saving} onChange={event=>{
     setSource(event.currentTarget.value as Source);setQuery('');setHits([]);setExperiences(undefined);
     setManualOpen(false);setManualError('');setItemError(false);
    }}>
     {(Object.keys(sourceLabels) as Source[]).filter(item=>item!=='experiences'||allowTypedExperiences).map(item=><option key={item} value={item}>{sourceLabels[item]}</option>)}
    </select>
   </label>}
   {experienceEdit&&<p className="mb-2 text-sm">{t('dashboard.wp9.currentExperience',{defaultValue:'Current Experience: {{title}}',title:experienceEdit.current.title})}</p>}
   {source!=='manual'&&<input ref={input} role="combobox" aria-expanded={options.length>0} aria-controls={options.length?listId:undefined} aria-activedescendant={current?.id} aria-autocomplete="list" value={query}
    aria-label={editingExperience?t('dashboard.wp9.searchExperiences',{defaultValue:'Search Experiences'}):themed?t('dashboard.guides.addItem',{defaultValue:'Add item'}):t('dashboard.wp9.addToDayLabel', {defaultValue: 'Add to {{day}}', day: dayName})}
    placeholder={editingExperience||source==='experiences'?'Search Experiences':source==='google'?'Search for a place or paste coordinates':source==='lists'?'Search my lists':source==='note'?'Write a note':t('dashboard.wp9.smartPlaceholder', {defaultValue: 'Search your lists, places, or type a note'})}
    disabled={saving}
    onChange={(e) => {setQuery(e.target.value);setItemError(false);}} onKeyDown={keys}
    className={chooseSource?tripField:"min-h-[44px] w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-white placeholder:text-gray-500"} />}
    {editingExperience&&catalogMatches&&options.length===0&&<p role="status" className="mt-2 text-sm">{catalogMatches.failed
     ?t('dashboard.wp9.experienceSearchFailed',{defaultValue:'Couldn’t search Experiences. Try another search.'})
     :t('dashboard.wp9.experienceSearchEmpty',{defaultValue:'No eligible replacement found.'})}</p>}
    {itemError&&<p role="alert" className="mt-2 text-sm text-amber-300">{t('dashboard.guides.itemSaveFailed',{defaultValue:'Could not add this item. Try again.'})}</p>}
    {searchPlaces&&!initialPlace&&(note||source==='google')&&<div className="mt-2 flex flex-wrap items-center gap-2">
    {note&&google.length===0&&<p className="text-sm text-dashboard-muted">{allowNote?'No place matches yet. Add a manual place or keep this as a note.':'No place matches yet. Add a manual place or try another search.'}</p>}
    <button type="button" className="min-h-[44px] rounded-lg border border-white/10 px-3" disabled={saving} onClick={()=>{setManualName(note);setManualAddress('');setManualCoordinates(parseDestinationCoordinates(note)?note:'');setManualError('');setManualOpen(true);}}>Add manual place</button>
   </div>}
   {(manualOpen||source==='manual')&&<section aria-label={initialPlace?'Edit place':'Manual place'} className="mt-3 grid gap-2 rounded-lg border border-dashboard-border p-3">
    <label className="grid gap-1 text-sm">Place name<input ref={placeNameInput} autoFocus disabled={savingPlace||savingItem} value={manualName} onChange={event=>setManualName(event.currentTarget.value)} className="min-h-[44px] rounded border border-white/10 bg-transparent px-3" /></label>
    <label className="grid gap-1 text-sm">Address (optional)<input disabled={savingPlace||savingItem} value={manualAddress} onChange={event=>setManualAddress(event.currentTarget.value)} className="min-h-[44px] rounded border border-white/10 bg-transparent px-3" /></label>
    <label className="grid gap-1 text-sm">Coordinates (optional)<input disabled={savingPlace||savingItem} value={manualCoordinates} onChange={event=>setManualCoordinates(event.currentTarget.value)} placeholder="Latitude, longitude" className="min-h-[44px] rounded border border-white/10 bg-transparent px-3" /></label>
    <button type="button" disabled={locationBusy||savingPlace||savingItem} onClick={async()=>{setManualError('');setLocationBusy(true);try{const point=await requestCurrentCoordinates();setManualCoordinates(formatDestinationCoordinates(point));}catch{setManualError('Could not get your location. Check browser permission or enter coordinates.');}finally{setLocationBusy(false);}}} className="min-h-[44px] justify-self-start rounded-lg border border-white/10 px-3">{locationBusy?'Getting location…':'Use my current location'}</button>
    {manualError&&<p role="alert" className="text-sm text-amber-300">{manualError}</p>}
    <div className="flex justify-end gap-2">
     <button type="button" disabled={savingPlace||savingItem} onClick={onClose} className="min-h-[44px] px-3">Cancel</button>
     <button type="button" disabled={savingPlace||savingItem||locationBusy} onClick={()=>void saveManualPlace()} className="min-h-[44px] rounded-lg border border-white/10 px-3">
      {savingPlace||savingItem?t('common.saving',{defaultValue:'Saving…'}):initialPlace?'Save place':'Add place'}
     </button>
    </div>
   </section>}
   {options.length>0 && (
    <ul id={listId} role="listbox" className="mt-2 space-y-1">
     {options.map((option, i) => {
      const title = i === 0 || options[i - 1].group !== option.group ? heading(option.group) : null;
      return [
       title && <li key={`${option.group}-h`} role="presentation" className="px-2 text-xs font-semibold text-gray-400">{title}</li>,
       <li key={option.id} id={option.id} role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} aria-disabled={savingItem||undefined} onClick={() => void added(option.item)}
        className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-white/5 ${i === active ? 'bg-white/10' : ''}`}>
        {option.label}
       </li>,
      ];
     })}
    </ul>
   )}
   {experienceEdit?<>
    {replacement&&<p className="mt-2 text-sm" role="status">{t('dashboard.wp9.selectedExperience',{defaultValue:'Selected: {{title}}',title:replacement.title})}</p>}
    {replacement&&experienceEdit.hasLinks&&<p className="mt-2 text-sm text-amber-300">{t('dashboard.wp9.replaceExperienceLinks',{defaultValue:'Replacing this Experience removes its linked costs and transport legs.'})}</p>}
    <div className="mt-2 flex justify-end gap-2">
     <button type="button" className="min-h-[44px] rounded-lg px-3" disabled={savingExperience} onClick={onClose}>{t('dashboard.wp9.cancel',{defaultValue:'Cancel'})}</button>
     <button type="button" className="min-h-[44px] rounded-lg border border-white/10 px-3" disabled={!replacement||savingExperience} onClick={()=>void saveExperience()}>{t('dashboard.wp9.saveExperience',{defaultValue:'Save Experience'})}</button>
    </div>
   </>:!editingPlace&&!manualOpen&&source!=='manual'&&<div className="mt-2 text-right"><button type="button" disabled={saving} onClick={onClose} className="min-h-[44px] rounded-lg px-3 text-sm text-dashboard-muted hover:bg-[var(--dash-search-bg)]">{onSaveItem?t('dashboard.wp9.cancel',{defaultValue:'Cancel'}):t('dashboard.wp9.done', {defaultValue: 'Done'})}</button></div>}
  </div>
 );
}
