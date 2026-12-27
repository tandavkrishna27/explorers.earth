import {useId,useRef,useState} from "react";
import {guideCollectionDetailsSchema,guideJourneySnapshotSchema,guideRelatedPostUrlSchema,type GuideCollectionDetails} from "../../../../../tunes/shared/explorersGuideContract";
import GuideRouteStops,{GuideDestinationMode,type GuideRouteStop} from "../components/GuideRouteStops";
import {WorkspaceEditorDialog,tripAction,tripField,workspaceLine} from "../TripWorkspacePresentation";

export type GuideIdentity = {title: string; description: string | null};
type DraftStop = GuideRouteStop & {timing?: {id: string; hasDate: boolean; date?: string}};

const guideCategories = ["Nature", "Culture", "Food & drink", "Adventure", "Wellness", "Family", "History", "Arts & crafts", "Shopping", "Nightlife"];
const calendarMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const suggestedTags = ["Slow travel", "Food", "Nature", "Family", "Weekend"];

function GuideMetadataPicker({label,choices,selected,onChange,customTag=false}:{
 label:string;choices:string[];selected:string[];onChange:(next:string[])=>void;customTag?:boolean;
}){
 const inputId=useId();
 const inputRef=useRef<HTMLInputElement>(null);
 const firstChoiceRef=useRef<HTMLButtonElement>(null);
 const [query,setQuery]=useState("");
 const [showChoices,setShowChoices]=useState(false);
 const term=query.trim();
 const normalized=term.toLowerCase();
 const selectedNames=new Set(selected.map(value=>value.toLowerCase()));
 const matches=choices.filter(value=>!selectedNames.has(value.toLowerCase())&&value.toLowerCase().includes(normalized));
 const canAdd=customTag&&term&&!selectedNames.has(normalized)&&!matches.some(value=>value.toLowerCase()===normalized);
 const options=canAdd?[...matches,term]:matches;

 function choose(value:string){
  onChange([...selected,value]);
  setQuery("");
  inputRef.current?.focus();
  setShowChoices(false);
 }

 return <div role="group" aria-labelledby={`${inputId}-label`} className="grid gap-1.5 text-sm"
  onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setShowChoices(false);}}
  onKeyDown={event=>{
   if(event.key==="Escape"&&showChoices){
    event.preventDefault();
    inputRef.current?.focus();
    setShowChoices(false);
   }
  }}>
  <label id={`${inputId}-label`} htmlFor={inputId}>{label}</label>
  <input id={inputId} ref={inputRef} type="search" autoComplete="off" maxLength={100}
   placeholder={customTag?"Search or add tags":`Search ${label.toLowerCase()}`} className={tripField}
   value={query} onFocus={()=>setShowChoices(true)} onClick={()=>setShowChoices(true)}
   onChange={event=>{setQuery(event.currentTarget.value);setShowChoices(true);}}
   onKeyDown={event=>{
    if(event.key==="ArrowDown"&&showChoices&&options.length){
     event.preventDefault();
     firstChoiceRef.current?.focus();
    }
    if(event.key==="Enter"&&!event.nativeEvent.isComposing){
     event.preventDefault();
     if(showChoices&&options.length)choose(options[0]);
    }
   }}/>
  {selected.length>0&&<ul aria-label={`Selected ${label.toLowerCase()}`} className="flex flex-wrap gap-1.5">
   {selected.map(value=><li key={value}><button type="button" aria-label={`Remove ${value}`}
    className={"min-h-8 break-all rounded-full border px-2.5 py-1 text-xs hover:bg-[var(--dash-search-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 "+workspaceLine}
    onClick={()=>{onChange(selected.filter(item=>item!==value));inputRef.current?.focus();setShowChoices(false);}}>
    {value} <span aria-hidden="true">×</span>
   </button></li>)}
  </ul>}
  {showChoices&&options.length>0&&<ul aria-label={`${label} options`}
   className={"max-h-36 overflow-y-auto rounded-lg border bg-[var(--dash-search-bg)] "+workspaceLine}>
   {options.map((value,index)=><li key={value}><button type="button" ref={index===0?firstChoiceRef:undefined}
    onClick={()=>choose(value)} className="block min-h-10 w-full break-all px-3 py-2 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2">
    {canAdd&&value===term?`Add “${value}”`:value}
   </button></li>)}
  </ul>}
 </div>;
}

function stopsFrom(details:GuideCollectionDetails):DraftStop[]{
 const place=details.place;
 if("isMultiCity" in place){
  const toStop=(stop:typeof place.starting):DraftStop=>({
   name:stop.Place_Name,address:stop.Place_Address||null,placeId:stop.Place_Id||null,lat:stop.Geometry?.lat??null,lng:stop.Geometry?.lng??null,
  });
  return [toStop(place.starting),...place.intermediateCities.map(({id,hasDate,date,...stop})=>({
   ...toStop(stop),timing:{id,hasDate,date},
  })),toStop(place.ending)];
 }
 if("name" in place&&place.name)return [{name:place.name,address:place.address,placeId:place.placeId,lat:place.lat,lng:place.lng}];
 return [{name:"",address:null,placeId:null,lat:null,lng:null}];
}

function routeSnapshot(stops:DraftStop[]){
 const stop=(value:GuideRouteStop)=>({Place_Id:value.placeId??value.name.trim(),Place_Name:value.name.trim(),Place_Address:value.address??"",
  Geometry:value.lat===null||value.lng===null?null:{lat:value.lat,lng:value.lng}});
 return guideJourneySnapshotSchema.parse({starting:stop(stops[0]),ending:stop(stops[stops.length-1]),
  intermediateCities:stops.slice(1,-1).map(value=>({...stop(value),...(value.timing??{id:crypto.randomUUID(),hasDate:false})})),isMultiCity:true});
}

export default function GuideRouteDetailsEditor({details,identity,saveDetails,version,buttonClass=tripAction}:{
 details:GuideCollectionDetails;
 identity:GuideIdentity;
 saveDetails:(details:GuideCollectionDetails,identity:GuideIdentity)=>Promise<boolean>;
 buttonClass?:string;
 version?:string;
}){
 const [open,setOpen]=useState(false);
 const [openedVersion,setOpenedVersion]=useState(version);
 const [openedIdentity,setOpenedIdentity]=useState(identity);
 const outdated=version!==undefined&&(openedVersion!==version||openedIdentity.title!==identity.title||
  (openedIdentity.description??"")!==(identity.description??""));
 const [title,setTitle]=useState(identity.title),[description,setDescription]=useState(identity.description??"");
 const [routeMode,setRouteMode]=useState(details.multiCity),[stops,setStops]=useState<DraftStop[]>(()=>stopsFrom(details));
 const [categories,setCategories]=useState(()=>[...new Set(details.categories)]);
 const [tags,setTags]=useState(()=>[...new Set(details.tags)]);
 const [months,setMonths]=useState(()=>[...new Set(details.bestTimeToVisit)]);
 const [relatedPostUrl,setRelatedPostUrl]=useState(details.relatedPostUrl??"");
 const relatedPostHelp=useId();
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const valid=title.trim().length>0&&(!routeMode||(stops.length>=2&&stops.every(stop=>stop.name.trim())));
 const close=()=>{if(!busy)setOpen(false);};
 const save=async()=>{
  setBusy(true);
  setMessage("");
  try{
   const originalStops=stopsFrom(details);
   const visibleStops=routeMode?stops:stops.slice(0,1);
   const samePlace=routeMode===details.multiCity&&JSON.stringify(visibleStops)===JSON.stringify(originalStops);
   const place=samePlace?details.place:routeMode?routeSnapshot(stops):stops[0]?.name.trim()?{
    name:stops[0].name.trim(),address:stops[0].address,placeId:stops[0].placeId,rating:null,ratingsCount:null,lat:stops[0].lat,lng:stops[0].lng,
   }:{};
   const postLink=relatedPostUrl.trim();
   if(postLink&&!guideRelatedPostUrlSchema.safeParse(postLink).success)
    throw new Error("Enter a full HTTPS link without credentials for the related post.");
   const checked=guideCollectionDetailsSchema.safeParse({...details,multiCity:routeMode,place,categories,tags,bestTimeToVisit:months,
    relatedPostUrl:postLink||null});
   if(!checked.success)throw new Error(checked.error.issues[0]?.message??"Check the Guide details.");
   if(!await saveDetails(checked.data,{title:title.trim(),description:description.trim()||null}))
    throw new Error("Unable to save Guide details. Your edits are still here.");
   setOpen(false);
  }catch(error){setMessage(error instanceof Error?error.message:"Unable to save Guide details.");}
  finally{setBusy(false);}
 };
 return <>
  <button type="button" className={buttonClass} onClick={event=>{
   event.currentTarget.focus({preventScroll:true});
   setOpenedVersion(version);setOpenedIdentity(identity);
   setTitle(identity.title);setDescription(identity.description??"");setRouteMode(details.multiCity);setStops(stopsFrom(details));
   setRelatedPostUrl(details.relatedPostUrl??"");
   setCategories([...new Set(details.categories)]);setTags([...new Set(details.tags)]);setMonths([...new Set(details.bestTimeToVisit)]);setMessage("");setOpen(true);
  }}>Edit Guide details</button>
  {open&&<WorkspaceEditorDialog title="Edit Guide details" onClose={close} busy={busy}>
   <form onSubmit={event=>{event.preventDefault();if(valid&&!busy&&!outdated)void save();}}>
    <fieldset disabled={busy} className="grid gap-3">
     <label className="grid gap-1 text-sm">Guide name
      <input data-autofocus required value={title} maxLength={200} onChange={e=>setTitle(e.currentTarget.value)}
       placeholder="e.g. Three days in Ubud" className={tripField}/></label>
     <label className="grid gap-1 text-sm">Description
      <textarea value={description} maxLength={5000} rows={3} onChange={e=>setDescription(e.currentTarget.value)}
       placeholder="What does this Guide help people explore?" className={tripField}/></label>
     <GuideDestinationMode ordered={routeMode} onChange={setRouteMode}/>
     <GuideRouteStops stops={stops} onChange={setStops} single={!routeMode}/>
     <GuideMetadataPicker label="Categories" choices={guideCategories} selected={categories} onChange={setCategories}/>
     <GuideMetadataPicker label="Best months to visit" choices={calendarMonths} selected={months} onChange={next=>setMonths([
      ...calendarMonths.filter(month=>next.includes(month)),...next.filter(month=>!calendarMonths.includes(month)),
     ])}/>
     <GuideMetadataPicker label="Tags" choices={suggestedTags} selected={tags} onChange={setTags} customTag/>
     <label className="grid gap-1 text-sm">Related reel or post (optional)
      <input type="url" value={relatedPostUrl} maxLength={2048} aria-describedby={relatedPostHelp}
       onChange={e=>setRelatedPostUrl(e.currentTarget.value)}
       placeholder="https://www.instagram.com/reel/…" className={tripField}/></label>
     <p id={relatedPostHelp} className="text-xs text-dashboard-muted">This link stays in the Guide editor.</p>
    </fieldset>
    {(outdated||message)&&<p role="alert" className="mt-3 text-sm">{outdated
      ?"The Guide changed. Close and reopen Guide details to review the latest version."
      :message}</p>}
    <div className="mt-4 flex justify-end gap-2">
     <button type="button" disabled={busy} onClick={close} className={tripAction}>Cancel</button>
     <button type="submit" disabled={busy||!valid||outdated} className={tripAction}>{busy?"Saving…":"Save Guide details"}</button>
    </div>
   </form>
  </WorkspaceEditorDialog>}
 </>;
}
