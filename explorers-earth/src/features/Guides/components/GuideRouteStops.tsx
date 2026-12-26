import {useState} from "react";
import {useGooglePlaceResults} from "../GuideEditor/GooglePlaceResults";
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from "./destinationCoordinates";
import {tripAction,tripField,workspaceLine} from "../TripWorkspacePresentation";

export type GuideRouteStop={name:string;address:string|null;placeId:string|null;lat:number|null;lng:number|null};
export function emptyGuideRouteStop():GuideRouteStop{
 return {name:"",address:null,placeId:null,lat:null,lng:null};
}

export function GuideDestinationMode({ordered,onChange}:{ordered:boolean;onChange:(ordered:boolean)=>void}){
 return <label className="grid gap-1 text-sm">Destination type
  <select className={tripField} value={ordered?"route":"single"} onChange={event=>onChange(event.currentTarget.value==="route")}>
   <option value="single">Single destination</option><option value="route">Ordered multi-destination route</option>
  </select>
 </label>;
}

function StopEditor({stop,index,count,onChange,onRemove,onMove,single=false,label="Destination",required=false,maxLength=500}:{stop:GuideRouteStop;index:number;count:number;
 single?:boolean;label?:string;required?:boolean;maxLength?:number;
 onChange:(stop:GuideRouteStop)=>void;onRemove:()=>void;onMove:(delta:number)=>void}){
 const [locating,setLocating]=useState(false),[locationError,setLocationError]=useState("");
 const placeResults=useGooglePlaceResults(stop.placeId||parseDestinationCoordinates(stop.name)?"":stop.name);
 return <li className={single?"min-w-0":"min-w-0 rounded-xl border p-3 "+workspaceLine}>
  {!single&&<div className="mb-2 flex flex-wrap items-center justify-between gap-2"><strong>{index===0?"Start":index===count-1?"End":"Stop "+index}</strong>
   <div className="flex flex-wrap gap-1">
    <button type="button" className={tripAction} aria-label={`Move ${stop.name||"route stop"} up`} disabled={index===0} onClick={()=>onMove(-1)}>↑</button>
    <button type="button" className={tripAction} aria-label={`Move ${stop.name||"route stop"} down`} disabled={index===count-1} onClick={()=>onMove(1)}>↓</button>
    <button type="button" className={tripAction} aria-label={`Remove ${stop.name||"route stop"}`} disabled={count<=2} onClick={onRemove}>Remove</button>
   </div>
   </div>}
  <div className="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
  <label className="grid min-w-0 gap-1 text-sm">{label}
   <input value={stop.name} required={required} maxLength={maxLength} placeholder="Search a place or paste coordinates" onChange={event=>{
    const name=event.currentTarget.value,coordinates=parseDestinationCoordinates(name);
    onChange({name,address:null,placeId:null,lat:coordinates?.lat??null,lng:coordinates?.lng??null});
   }} className={tripField} />
  </label>
  <button type="button" disabled={locating} onClick={async()=>{
   setLocationError("");setLocating(true);
   try{
    const name=formatDestinationCoordinates(await requestCurrentCoordinates());
    const coordinates=parseDestinationCoordinates(name);
    onChange({name,address:null,placeId:null,lat:coordinates?.lat??null,lng:coordinates?.lng??null});
   }
   catch{setLocationError("Could not get your location. Check browser permission or enter a place or coordinates.");}
   finally{setLocating(false);}
  }} className={tripAction+" justify-self-start"}>{locating?"Getting location…":"Use my current location"}</button>
  </div>
  {locationError&&<p role="alert" className="mt-1 text-sm text-amber-700">{locationError}</p>}
  {placeResults.length>0&&<ul aria-label={`Search results for route stop ${index+1}`} className="mt-1 grid gap-1">
   {placeResults.map(place=><li key={place.placeId}><button type="button" className="min-h-[44px] w-full rounded border border-dashboard px-3 text-left"
    onClick={()=>onChange({name:place.name,address:place.formattedAddress,placeId:place.placeId,lat:place.lat,lng:place.lng})}>
    {place.name}{place.formattedAddress&&<span className="ml-2 text-dashboard-muted">{place.formattedAddress}</span>}
   </button></li>)}
  </ul>}
  {stop.name&&<p role="status" className="mt-1 text-xs text-dashboard-muted">{stop.placeId?"Selected place":parseDestinationCoordinates(stop.name)?"Coordinates ready":"Manual destination"}</p>}
 </li>;
}

export default function GuideRouteStops({stops,onChange,single=false,singleLabel,required=false,maxLength}:{stops:GuideRouteStop[];onChange:(stops:GuideRouteStop[])=>void;single?:boolean;singleLabel?:string;required?:boolean;maxLength?:number}){
 return <div className="space-y-2">
  <ol aria-label={single?"Single destination":"Ordered destinations"} className="grid gap-2">{stops.slice(0,single?1:undefined).map((stop,index)=><StopEditor key={index} stop={stop} index={index} count={stops.length} single={single} label={single?singleLabel:undefined} required={required} maxLength={maxLength}
   onChange={next=>onChange(stops.map((value,i)=>i===index?{...value,...next}:value))}
   onRemove={()=>onChange(stops.filter((_,i)=>i!==index))}
   onMove={delta=>{const next=[...stops],to=index+delta;[next[index],next[to]]=[next[to],next[index]];onChange(next);}} />)}</ol>
  {!single&&<button type="button" className={tripAction} onClick={()=>onChange([...stops,emptyGuideRouteStop()])}>Add route destination</button>}
 </div>;
}
