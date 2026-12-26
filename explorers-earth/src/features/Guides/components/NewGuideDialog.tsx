import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useNavigate, useLocation} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import DialogPanel from '../../../components/ui/DialogPanel';
import {createTripGuide} from '../api/guideCreation';
import {useGooglePlaceResults} from '../GuideEditor/GooglePlaceResults';
import type {GooglePick} from '../GuideEditor/googlePlaceSearch';
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from './destinationCoordinates';
import GuideRouteStops,{type GuideRouteStop} from './GuideRouteStops';

type Props = {open: boolean; onOpenChange: (open: boolean) => void; defaultTitle?: string};
/** The form unmounts while closed, so every open starts from empty fields and the current defaultTitle. */
export default function NewGuideDialog({open, ...rest}: Props) {
 return open ? <NewGuideForm {...rest} /> : null;
}

function NewGuideForm({onOpenChange, defaultTitle = ''}: Omit<Props, 'open'>) {
 const {t} = useTranslation();
 const navigate = useNavigate();
 const location = useLocation();
 const [title, setTitle] = useState(defaultTitle);
 const [destination, setDestination] = useState('');
 const [selectedDestination,setSelectedDestination]=useState<GooglePick|null>(null);
 const [routeMode,setRouteMode]=useState(false);
 const [routeStops,setRouteStops]=useState<GuideRouteStop[]>([{name:'',address:null,placeId:null,lat:null,lng:null},{name:'',address:null,placeId:null,lat:null,lng:null}]);
 const [locating,setLocating]=useState(false),[locationError,setLocationError]=useState('');
 const [days, setDays] = useState('2');
 const [tagDraft, setTagDraft] = useState('');
 const [tags, setTags] = useState<string[]>([]);
 const [saving, setSaving] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
 const [theme,setTheme]=useState(false);
 const placeResults=useGooglePlaceResults(selectedDestination||parseDestinationCoordinates(destination)?"":destination);
 const writerEnabled=import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true";
 const dayCount = Number(days);
 const valid = title.trim().length > 0 && title.trim().length <= 200 && (theme||(Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= 60)) &&
  (theme||(!routeMode ? destination.trim().length > 0 : routeStops.length>=2&&routeStops.length<=20&&routeStops.every(stop=>stop.name.trim().length>0)));
 const submit = async () => {
  setSaving(true); setError(null);
  try {
   const place = destination.trim();
   const coordinates=selectedDestination?null:parseDestinationCoordinates(place);
   const payload={title:title.trim(),days:dayCount,theme,startDate:null,tags,route:!theme&&routeMode?routeStops:undefined,
    destination:(theme||!routeMode)&&place?{name:selectedDestination?.name??place,address:selectedDestination?.formattedAddress??null,
     placeId:selectedDestination?.placeId??null,lat:selectedDestination?.lat??coordinates?.lat??null,lng:selectedDestination?.lng??coordinates?.lng??null}:null};
   const fingerprint=JSON.stringify(payload);
   if(attempt.current?.fingerprint!==fingerprint) attempt.current={fingerprint,key:crypto.randomUUID()};
   const {collectionId}=await createTripGuide(payload,undefined,attempt.current.key);
   onOpenChange(false);
   navigate(`/recommendations/guides/${collectionId}`, {state: {from: location}});
  } catch {
   setError(t('dashboard.wp9.createFailed', {defaultValue: "Couldn't create the guide. Try again."}));
  } finally {setSaving(false);}
 };
 // Portalled to <body>: a transformed page ancestor would otherwise pin this "fixed" overlay off-centre.
 return createPortal(
  <div className="dashboard-theme fixed inset-0 z-[60] flex items-end justify-center bg-dashboard-overlay md:items-center">
   <DialogPanel onClose={()=>{if(!saving)onOpenChange(false);}}
    className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-dashboard bg-dashboard-modal p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-dashboard md:rounded-2xl">
   <form className="[&_input:not([type=radio])]:border-dashboard [&_input:not([type=radio])]:bg-transparent [&_input]:text-dashboard"
    onSubmit={(e) => {e.preventDefault(); if (valid && !saving) void submit();}}>
    <h2 id="new-guide-title" className="text-xl font-semibold">{t('dashboard.wp9.newGuide', {defaultValue: 'New guide'})}</h2>
    <label className="mt-4 block text-sm">{t('guides.guideName', {defaultValue: 'Guide name'})}
     <input data-autofocus required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200}
      placeholder="e.g. Three days in Ubud" className="mt-1 min-h-11 w-full rounded border px-3 py-2" /></label>
    <fieldset className="mt-3 flex flex-wrap gap-2">
     <legend className="sr-only">{t('dashboard.wp9.template', {defaultValue: 'Template'})}</legend>
     <label className="flex min-h-11 items-center gap-2 rounded-lg border border-dashboard px-3"><input type="radio" name="template" checked={!theme} onChange={()=>setTheme(false)} /> {t('guides.itinerary',{defaultValue:'Itinerary'})}</label>
     <label className="flex min-h-11 items-center gap-2 rounded-lg border border-dashboard px-3"><input type="radio" name="template" disabled={!writerEnabled} checked={theme} onChange={()=>setTheme(true)} /> {t('guides.theme',{defaultValue:'Theme'})}</label>
    </fieldset>
    {!theme&&<label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={routeMode} onChange={event=>setRouteMode(event.currentTarget.checked)} />
     Ordered multi-destination route</label>}
    {(theme||!routeMode)&&<label className="mt-3 block text-sm">{theme ? t('dashboard.wp9.destination', {defaultValue: 'Destination (optional)'}) : t('guides.destination', {defaultValue: 'Destination'})}
     <input required={!theme} placeholder="Search a place or paste coordinates" value={destination} onChange={(e) => {setDestination(e.target.value);setSelectedDestination(null);}} maxLength={200} className="mt-1 w-full rounded border px-3 py-2" />
    </label>}
    {(theme||!routeMode)&&<button type="button" disabled={locating} onClick={async()=>{
     setLocationError('');setLocating(true);
     try{const point=await requestCurrentCoordinates();setDestination(formatDestinationCoordinates(point));setSelectedDestination(null);}
     catch{setLocationError('Could not get your location. Check browser permission or enter a place or coordinates.');}
     finally{setLocating(false);}
    }} className="mt-2 min-h-11 rounded border border-dashboard px-3">{locating?'Getting location…':'Use my current location'}</button>}
    {locationError&&<p role="alert" className="mt-1 text-sm text-amber-700">{locationError}</p>}
    {!theme&&routeMode&&<div className="mt-3"><p className="mb-2 text-sm text-dashboard-muted">Add at least two destinations in route order. Search a place, paste coordinates, or enter a manual destination.</p>
     <GuideRouteStops stops={routeStops} onChange={setRouteStops}/></div>}
    {(theme||!routeMode)&&placeResults.length>0&&<ul aria-label={t('dashboard.wp9.destinationResults',{defaultValue:'Destination search results'})} className="mt-1 grid gap-1">
     {placeResults.map(place=><li key={place.placeId}><button type="button" className="min-h-[44px] w-full rounded border border-dashboard px-3 text-left"
      onClick={()=>{setSelectedDestination(place);setDestination(place.name);}}>{place.name}{place.formattedAddress&&<span className="ml-2 text-dashboard-muted">{place.formattedAddress}</span>}</button></li>)}
    </ul>}
    {(theme||!routeMode)&&selectedDestination&&<p role="status" className="text-sm text-dashboard-muted">{t('dashboard.wp9.destinationSelected',{defaultValue:'Selected {{name}}',name:selectedDestination.name})}</p>}
    {!theme&&<div className="mt-3">
     <label className="block text-sm">{t('dashboard.wp9.daysLabel', {defaultValue: 'Days'})}
      <input type="number" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} className="mt-1 w-full rounded border px-3 py-2" /></label>
    </div>}
    <label className="mt-3 block text-sm">{t('dashboard.wp9.tags', {defaultValue: 'Tags (optional)'})}
     <input value={tagDraft} onChange={(e) => setTagDraft(e.target.value)}
      onKeyDown={(e) => {if (e.key === 'Enter' && tagDraft.trim()) {e.preventDefault(); setTags((v) => [...new Set([...v, tagDraft.trim()])].slice(0, 50)); setTagDraft('');}}}
      className="mt-1 w-full rounded border px-3 py-2" /></label>
    <div className="mt-2 flex flex-wrap gap-1">{tags.map((tag) => (
     <button key={tag} type="button" onClick={() => setTags((v) => v.filter((x) => x !== tag))} className="rounded-full border border-dashboard px-2 py-1 text-xs">{tag} ×</button>
    ))}</div>
    <p className="mt-3 text-sm text-dashboard-muted">{t('dashboard.wp9.startsDraft', {defaultValue: 'Starts as a draft only you can see'})}</p>
    {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    <div className="mt-4 flex justify-end gap-2">
     <button type="button" disabled={saving} onClick={() => onOpenChange(false)} className="min-h-[44px] px-4">{t('dashboard.wp9.cancel', {defaultValue: 'Cancel'})}</button>
     <button type="submit" disabled={!valid || saving} className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-white disabled:opacity-40">
      {saving ? '…' : t('dashboard.wp9.createGuide', {defaultValue: 'Create guide'})}</button>
    </div>
   </form>
   </DialogPanel>
  </div>,
  document.body,
 );
}
