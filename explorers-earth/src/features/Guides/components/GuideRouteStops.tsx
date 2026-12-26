import {useState} from "react";
import {useGooglePlaceResults} from "../GuideEditor/GooglePlaceResults";
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from "./destinationCoordinates";

export type GuideRouteStop={name:string;address:string|null;placeId:string|null;lat:number|null;lng:number|null};

function StopEditor({stop,index,count,onChange,onRemove,onMove,single=false}:{stop:GuideRouteStop;index:number;count:number;
 single?:boolean;
 onChange:(stop:GuideRouteStop)=>void;onRemove:()=>void;onMove:(delta:number)=>void}){
 const [locating,setLocating]=useState(false),[locationError,setLocationError]=useState("");
 const placeResults=useGooglePlaceResults(stop.placeId||parseDestinationCoordinates(stop.name)?"":stop.name);
 return <li className="rounded-lg border border-dashboard p-3">
  <div className="mb-2 flex items-center justify-between"><strong>{single?"Destination":index===0?"Start":index===count-1?"End":"Stop "+index}</strong>
   {!single&&<div className="flex gap-1">
    <button type="button" aria-label={`Move ${stop.name||"route stop"} up`} disabled={index===0} onClick={()=>onMove(-1)}>↑</button>
    <button type="button" aria-label={`Move ${stop.name||"route stop"} down`} disabled={index===count-1} onClick={()=>onMove(1)}>↓</button>
    <button type="button" aria-label={`Remove ${stop.name||"route stop"}`} disabled={count<=2} onClick={onRemove}>Remove</button>
   </div>}
  </div>
  <label className="block text-sm">Destination
   <input value={stop.name} maxLength={500} onChange={event=>{
    const name=event.currentTarget.value,coordinates=parseDestinationCoordinates(name);
    onChange({name,address:null,placeId:null,lat:coordinates?.lat??null,lng:coordinates?.lng??null});
   }} className="mt-1 min-h-[40px] w-full rounded border border-dashboard bg-transparent px-3" />
  </label>
  <button type="button" disabled={locating} onClick={async()=>{
   setLocationError("");setLocating(true);
   try{const point=await requestCurrentCoordinates();onChange({name:formatDestinationCoordinates(point),address:null,placeId:null,...point});}
   catch{setLocationError("Could not get your location. Check browser permission or enter a place or coordinates.");}
   finally{setLocating(false);}
  }} className="mt-2 min-h-[40px] rounded border border-dashboard px-3">{locating?"Getting location…":"Use my current location"}</button>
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

export default function GuideRouteStops({stops,onChange,single=false}:{stops:GuideRouteStop[];onChange:(stops:GuideRouteStop[])=>void;single?:boolean}){
 return <div className="space-y-2">
  <ol aria-label={single?"Single destination":"Ordered destinations"} className="grid gap-2">{stops.slice(0,single?1:undefined).map((stop,index)=><StopEditor key={index} stop={stop} index={index} count={stops.length} single={single}
   onChange={next=>onChange(stops.map((value,i)=>i===index?{...value,...next}:value))}
   onRemove={()=>onChange(stops.filter((_,i)=>i!==index))}
   onMove={delta=>{const next=[...stops],to=index+delta;[next[index],next[to]]=[next[to],next[index]];onChange(next);}} />)}</ol>
  {!single&&<button type="button" className="min-h-[40px] rounded border border-dashboard px-3" onClick={()=>onChange([...stops,{name:"",address:null,placeId:null,lat:null,lng:null}])}>Add route destination</button>}
 </div>;
}
