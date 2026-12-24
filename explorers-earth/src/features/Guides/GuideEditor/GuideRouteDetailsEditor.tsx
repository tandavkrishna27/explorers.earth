import {useState} from "react";
import {guideCollectionDetailsSchema,guideJourneySnapshotSchema,type GuideCollectionDetails} from "../../../../../tunes/shared/explorersGuideContract";
import GuideRouteStops,{type GuideRouteStop} from "../components/GuideRouteStops";

function stopsFrom(details:GuideCollectionDetails):GuideRouteStop[]{
 const place=details.place;
 if("isMultiCity" in place)return [place.starting,...place.intermediateCities,place.ending].map(stop=>({
  name:stop.Place_Name,address:stop.Place_Address||null,placeId:stop.Place_Id||null,lat:stop.Geometry?.lat??null,lng:stop.Geometry?.lng??null,
 }));
 if("name" in place&&place.name)return [{name:place.name,address:place.address,placeId:place.placeId,lat:place.lat,lng:place.lng}];
 return [{name:"",address:null,placeId:null,lat:null,lng:null}];
}
function snapshot(stops:GuideRouteStop[]){
 const stop=(value:GuideRouteStop)=>({Place_Id:value.placeId??value.name.trim(),Place_Name:value.name.trim(),Place_Address:value.address??"",
  Geometry:value.lat===null||value.lng===null?null:{lat:value.lat,lng:value.lng}});
 return guideJourneySnapshotSchema.parse({starting:stop(stops[0]),ending:stop(stops[stops.length-1]),
  intermediateCities:stops.slice(1,-1).map((value,index)=>({...stop(value),id:"route-"+(index+1),hasDate:false})),isMultiCity:true});
}

export default function GuideRouteDetailsEditor({details,saveDetails,readOnly=false}:{details:GuideCollectionDetails;
 saveDetails:(details:GuideCollectionDetails)=>Promise<boolean>;readOnly?:boolean}){
 const [open,setOpen]=useState(false),[routeMode,setRouteMode]=useState(details.multiCity),[stops,setStops]=useState(()=>stopsFrom(details));
 const [categories,setCategories]=useState(details.categories.join(", ")),[tags,setTags]=useState(details.tags.join(", ")),[months,setMonths]=useState(details.bestTimeToVisit.join(", "));
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const save=async()=>{
  setMessage("");
  try{
   const place=routeMode?snapshot(stops):stops[0]?.name.trim()?{
    name:stops[0].name.trim(),address:stops[0].address,placeId:stops[0].placeId,rating:null,ratingsCount:null,lat:stops[0].lat,lng:stops[0].lng,
   }:{};
   const list=(value:string)=>value.split(",").map(item=>item.trim()).filter(Boolean);
   const checked=guideCollectionDetailsSchema.safeParse({...details,multiCity:routeMode,place,categories:list(categories),tags:list(tags),bestTimeToVisit:list(months)});
   if(!checked.success)throw new Error(checked.error.issues[0]?.message??"Check the Guide details.");
   setBusy(true);
   if(!await saveDetails(checked.data))throw new Error("Unable to save. Your route changes are still here.");
   setOpen(false);
  }catch(error){setMessage(error instanceof Error?error.message:"Unable to save the route.");}
  finally{setBusy(false);}
 };
 return <>
  <button type="button" disabled={readOnly} className="min-h-[40px] rounded-lg border border-dashboard px-3 text-sm" onClick={()=>{
   setRouteMode(details.multiCity);setStops(stopsFrom(details));setCategories(details.categories.join(", "));setTags(details.tags.join(", "));setMonths(details.bestTimeToVisit.join(", "));setMessage("");setOpen(true);
  }}>Edit Guide details</button>
  {open&&<div className="fixed inset-0 z-[70] flex items-end justify-center bg-dashboard-overlay p-2 md:items-center" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)setOpen(false);}}>
   <section role="dialog" aria-modal="true" aria-labelledby="guide-route-editor-title" className="dashboard-theme max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-xl border border-dashboard bg-dashboard-modal p-4 text-dashboard">
    <h2 id="guide-route-editor-title" className="text-lg font-semibold">Edit Guide details</h2>
    <label className="my-3 flex items-center gap-2"><input type="checkbox" checked={routeMode} disabled={busy}
     onChange={event=>setRouteMode(event.currentTarget.checked)}/>Ordered multi-destination route</label>
    <GuideRouteStops stops={stops} onChange={setStops} single={!routeMode}/>
    <div className="mt-4 grid gap-3">
     <label className="grid gap-1 text-sm">Categories <input value={categories} disabled={busy} onChange={event=>setCategories(event.currentTarget.value)} placeholder="Hiking, Food" className="min-h-[44px] rounded border border-dashboard bg-dashboard-input px-3" /></label>
     <label className="grid gap-1 text-sm">Tags <input value={tags} disabled={busy} onChange={event=>setTags(event.currentTarget.value)} placeholder="Coast, Family" className="min-h-[44px] rounded border border-dashboard bg-dashboard-input px-3" /></label>
     <label className="grid gap-1 text-sm">Best time to visit <input value={months} disabled={busy} onChange={event=>setMonths(event.currentTarget.value)} placeholder="October, November" className="min-h-[44px] rounded border border-dashboard bg-dashboard-input px-3" /></label>
     <p className="text-xs text-dashboard-muted">Enter comma-separated values.</p>
    </div>
    {message&&<p role="alert" className="mt-3">{message}</p>}
    <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={busy} onClick={()=>setOpen(false)} className="min-h-[44px] px-3">Cancel</button>
     <button type="button" disabled={busy||!stops[0]?.name.trim()||(routeMode&&(stops.length<2||stops.some(stop=>!stop.name.trim())))} onClick={()=>void save()}
     className="min-h-[44px] rounded-lg border border-dashboard px-4">{busy?"Saving…":"Save Guide details"}</button></div>
   </section>
  </div>}
 </>;
}
