import {useId,useRef,useState} from 'react';
import {useNavigate, useLocation} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {createTripGuide} from '../api/guideCreation';
import GuideRouteStops,{emptyGuideRouteStop,GuideDestinationMode,type GuideRouteStop} from './GuideRouteStops';
import {WorkspaceEditorDialog,tripAction,tripField,workspaceLine} from '../TripWorkspacePresentation';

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
 const [destination,setDestination]=useState(emptyGuideRouteStop);
 const [routeMode,setRouteMode]=useState(false);
 const [routeStops,setRouteStops]=useState<GuideRouteStop[]>(()=>[emptyGuideRouteStop(),emptyGuideRouteStop()]);
 const [days, setDays] = useState('2');
 const [tagDraft, setTagDraft] = useState('');
 const [tags, setTags] = useState<string[]>([]);
 const [saving, setSaving] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
 const [theme,setTheme]=useState(false);
 const guideTypeDescriptionId=useId();
 const itineraryDescriptionId=guideTypeDescriptionId+'-itinerary';
 const collectionDescriptionId=guideTypeDescriptionId+'-collection';
 const writerEnabled=import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true";
 const dayCount = Number(days);
 const valid = title.trim().length > 0 && title.trim().length <= 200 && (theme||(Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= 60)) &&
  (theme||(!routeMode ? destination.name.trim().length > 0 : routeStops.length>=2&&routeStops.length<=20&&routeStops.every(stop=>stop.name.trim().length>0)));
 const submit = async () => {
  setSaving(true); setError(null);
  try {
   const place = destination.name.trim();
   const payload={title:title.trim(),days:dayCount,theme,startDate:null,tags,route:!theme&&routeMode?routeStops:undefined,
    destination:(theme||!routeMode)&&place?{...destination,name:place}:null};
   const fingerprint=JSON.stringify(payload);
   if(attempt.current?.fingerprint!==fingerprint) attempt.current={fingerprint,key:crypto.randomUUID()};
   const {collectionId}=await createTripGuide(payload,undefined,attempt.current.key);
   onOpenChange(false);
   navigate(`/recommendations/guides/${collectionId}`, {state: {from: location}});
  } catch {
   setError(t('dashboard.wp9.createFailed', {defaultValue: "Couldn't create the guide. Try again."}));
  } finally {setSaving(false);}
 };
 return <WorkspaceEditorDialog title={t('dashboard.wp9.newGuide', {defaultValue: 'New guide'})}
   busy={saving} onClose={()=>onOpenChange(false)}>
   <form className="grid min-w-0 gap-3"
    onSubmit={(e) => {e.preventDefault(); if (valid && !saving) void submit();}}>
    <label className="grid gap-1 text-sm">{t('guides.guideName', {defaultValue: 'Guide name'})}
     <input data-autofocus required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200}
      placeholder="e.g. Three days in Ubud" className={tripField} /></label>
    <fieldset className="grid grid-cols-2 gap-2">
     <legend className="mb-1 text-sm font-medium">Guide type</legend>
     <div className="grid content-start gap-1">
      <label className={tripAction+" gap-2 has-[:checked]:bg-blue-500/15"}>
       <input type="radio" name="template" checked={!theme} aria-describedby={itineraryDescriptionId} onChange={()=>setTheme(false)} />
       {t('guides.itinerary',{defaultValue:'Itinerary'})}
      </label>
      <p id={itineraryDescriptionId} className="px-1 text-xs text-dashboard-muted">
       {t('dashboard.wp7.guideType.itineraryDescription',{defaultValue:'A day-by-day plan for a destination or route.'})}
      </p>
     </div>
     <div className="grid content-start gap-1">
      <label className={tripAction+" gap-2 has-[:checked]:bg-blue-500/15"}>
       <input type="radio" name="template" disabled={!writerEnabled} checked={theme} aria-describedby={collectionDescriptionId} onChange={()=>setTheme(true)} />
       {t('dashboard.wp7.guideType.Collection',{defaultValue:'Collection'})}
      </label>
      <p id={collectionDescriptionId} className="px-1 text-xs text-dashboard-muted">
       {t('dashboard.wp7.guideType.collectionDescription',{defaultValue:'A list of places and ideas without a day-by-day plan.'})}
      </p>
     </div>
    </fieldset>
    {!theme&&<GuideDestinationMode ordered={routeMode} onChange={setRouteMode}/>}
    {(theme||!routeMode)&&<GuideRouteStops single singleLabel={theme?'Destination (optional)':'Destination'} required={!theme} maxLength={200} stops={[destination]} onChange={stops=>setDestination(stops[0])}/>}
    {!theme&&routeMode&&<div><p className="mb-2 text-sm text-dashboard-muted">Add at least two destinations in the order you plan to visit.</p>
     <GuideRouteStops stops={routeStops} onChange={setRouteStops}/></div>}
    {!theme&&<div className="mt-3">
     <label className="block text-sm">{t('dashboard.wp9.daysLabel', {defaultValue: 'Days'})}
      <input type="number" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} className={tripField} /></label>
    </div>}
    <label className="mt-3 block text-sm">{t('dashboard.wp9.tags', {defaultValue: 'Tags (optional)'})}
     <input value={tagDraft} onChange={(e) => setTagDraft(e.target.value)}
      onKeyDown={(e) => {if (e.key === 'Enter' && tagDraft.trim()) {e.preventDefault(); setTags((v) => [...new Set([...v, tagDraft.trim()])].slice(0, 50)); setTagDraft('');}}}
      className={tripField} /></label>
    <div className="mt-2 flex flex-wrap gap-1">{tags.map((tag) => (
     <button key={tag} type="button" onClick={() => setTags((v) => v.filter((x) => x !== tag))} className="rounded-full border border-dashboard px-2 py-1 text-xs">{tag} ×</button>
    ))}</div>
    <p className="mt-3 text-sm text-dashboard-muted">{t('dashboard.wp9.startsDraft', {defaultValue: 'Starts as a draft only you can see'})}</p>
    {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    <div className={"flex flex-wrap justify-end gap-2 border-t pt-3 "+workspaceLine}>
     <button type="button" disabled={saving} onClick={() => onOpenChange(false)} className={tripAction}>{t('dashboard.wp9.cancel', {defaultValue: 'Cancel'})}</button>
     <button type="submit" disabled={!valid || saving} className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-white disabled:opacity-40">
      {saving ? '…' : t('dashboard.wp9.createGuide', {defaultValue: 'Create guide'})}</button>
    </div>
   </form>
 </WorkspaceEditorDialog>;
}
