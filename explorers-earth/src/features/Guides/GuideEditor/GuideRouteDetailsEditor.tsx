import {useState} from "react";
import {guideCollectionDetailsSchema,guideJourneySnapshotSchema,type GuideCollectionDetails} from "../../../../../tunes/shared/explorersGuideContract";
import GuideRouteStops,{type GuideRouteStop} from "../components/GuideRouteStops";
import {WorkspaceEditorDialog,tripAction,tripField} from "../TripWorkspacePresentation";

export type GuideIdentity = {title: string; description: string | null};
type DraftStop = GuideRouteStop & {timing?: {id: string; hasDate: boolean; date?: string}};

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
 const [categories,setCategories]=useState(details.categories.join(", ")),[tags,setTags]=useState(details.tags.join(", ")),[months,setMonths]=useState(details.bestTimeToVisit.join(", "));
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
   const list=(value:string)=>[...new Set(value.split(",").map(item=>item.trim()).filter(Boolean))];
   const checked=guideCollectionDetailsSchema.safeParse({...details,multiCity:routeMode,place,categories:list(categories),tags:list(tags),bestTimeToVisit:list(months)});
   if(!checked.success)throw new Error(checked.error.issues[0]?.message??"Check the Guide details.");
   if(!await saveDetails(checked.data,{title:title.trim(),description:description.trim()||null}))
    throw new Error("Unable to save Guide details. Your edits are still here.");
   setOpen(false);
  }catch(error){setMessage(error instanceof Error?error.message:"Unable to save Guide details.");}
  finally{setBusy(false);}
 };
 return <>
  <button type="button" className={buttonClass} onClick={()=>{
   setOpenedVersion(version);setOpenedIdentity(identity);
   setTitle(identity.title);setDescription(identity.description??"");setRouteMode(details.multiCity);setStops(stopsFrom(details));
   setCategories(details.categories.join(", "));setTags(details.tags.join(", "));setMonths(details.bestTimeToVisit.join(", "));setMessage("");setOpen(true);
  }}>Edit Guide details</button>
  {open&&<WorkspaceEditorDialog title="Edit Guide details" onClose={close}>
   <form onSubmit={event=>{event.preventDefault();if(valid&&!busy&&!outdated)void save();}}>
    <fieldset disabled={busy} className="grid gap-3">
     <label className="grid gap-1 text-sm">Guide name
      <input data-autofocus required value={title} maxLength={200} onChange={e=>setTitle(e.currentTarget.value)}
       placeholder="e.g. Three days in Ubud" className={tripField}/></label>
     <label className="grid gap-1 text-sm">Description
      <textarea value={description} maxLength={5000} rows={3} onChange={e=>setDescription(e.currentTarget.value)}
       placeholder="What does this Guide help people explore?" className={tripField}/></label>
     <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={routeMode}
      onChange={event=>setRouteMode(event.currentTarget.checked)}/>Ordered multi-destination route</label>
     <GuideRouteStops stops={stops} onChange={setStops} single={!routeMode}/>
     <label className="grid gap-1 text-sm">Categories <input value={categories} onChange={event=>setCategories(event.currentTarget.value)} placeholder="Hiking, Food" className={tripField}/></label>
     <label className="grid gap-1 text-sm">Best time to visit <input value={months} onChange={event=>setMonths(event.currentTarget.value)} placeholder="October, November" className={tripField}/></label>
     <label className="grid gap-1 text-sm">Tags <input value={tags} onChange={event=>setTags(event.currentTarget.value)} placeholder="Coast, Family" className={tripField}/></label>
     <p className="text-xs text-dashboard-muted">Separate categories, months and tags with commas.</p>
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
