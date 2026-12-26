import {useEffect,useMemo,useState} from "react";
import {AdvancedMarker,Map as GoogleMap,Pin,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";

export type OwnerMapStop={dayId:string;dayTitle:string;dayOrder:number;localId:string;name:string;lat:number;lng:number;tips:string|null};
export type TripMapStop=OwnerMapStop;
type Pagination={hasMore:boolean;loadingMore:boolean;onLoadMore:()=>void;loadError:boolean};
type MapProps={stops:OwnerMapStop[];onViewInPlan:(dayId:string,localId:string)=>void;
  mapLabel:string;stopsLabel:string;pagination?:Pagination};

function Camera({stops,fit}:{stops:OwnerMapStop[];fit:number}){
  const map=useMap();
  useEffect(()=>{
    if(!map||stops.length===0)return;
    const bounds=new google.maps.LatLngBounds();
    stops.forEach(stop=>bounds.extend({lat:stop.lat,lng:stop.lng}));
    if(stops.length===1)map.setCenter({lat:stops[0].lat,lng:stops[0].lng});else map.fitBounds(bounds,48);
  },[map,stops,fit]);
  return null;
}

function MapBody({stops,onViewInPlan,mapLabel,stopsLabel,pagination}:MapProps){
  const usable=useMapsUsable();
  const [selected,setSelected]=useState<string>();
  const [selectedPoint,setSelectedPoint]=useState<string>();
  const [fit,setFit]=useState(0);
  const pointOf=(stop:OwnerMapStop)=>stop.lat+":"+stop.lng;
  const groups=useMemo(()=>{
    const found=new Map<string,OwnerMapStop[]>();
    for(const stop of stops){
      const key=pointOf(stop);const group=found.get(key)??[];group.push(stop);found.set(key,group);
    }
    return found;
  },[stops]);
  const group=selectedPoint?groups.get(selectedPoint):undefined;
  const keyOf=(stop:OwnerMapStop)=>stop.dayId+":"+stop.localId;
  const active=stops.find(stop=>keyOf(stop)===selected);
  const continuation=<>
    {pagination?.loadError&&<p role="alert">Couldn’t load more mapped stops. Try again.</p>}
    {pagination?.hasMore&&<button type="button" className="min-h-11 justify-self-start underline" disabled={pagination.loadingMore}
      onClick={pagination.onLoadMore}>{pagination.loadingMore?"Loading stops…":"Load more stops"}</button>}
  </>;
  if(!stops.length)return <div className="grid gap-2"><p role="status">No mapped itinerary stops yet.</p>{continuation}</div>;
  return <div className="grid gap-3">
    {usable?<><div className="flex justify-end"><button className="min-h-11 rounded-lg border border-dashboard px-3" type="button" onClick={()=>setFit(value=>value+1)}>Fit stops</button></div><GoogleMap aria-label={mapLabel} mapId="tripOwnerMap" defaultCenter={{lat:0,lng:0}} defaultZoom={2}
      gestureHandling="greedy" style={{height:"min(60vh,38rem)",minHeight:"20rem",width:"100%"}}>
      <Camera stops={stops} fit={fit}/>
      {[...groups].map(([key,visits])=><AdvancedMarker key={key} position={{lat:visits[0].lat,lng:visits[0].lng}}
        title={visits.length>1?visits.length+" visits at this location":visits[0].name}
        onClick={()=>{setSelected(visits.length===1?keyOf(visits[0]):undefined);setSelectedPoint(visits.length>1?key:undefined);}}>
        <Pin background={selectedPoint===key||visits.some(stop=>keyOf(stop)===selected)?"#6d28d9":"#2563eb"} glyphColor="white">
          {visits.length>1?String(visits.length):undefined}
        </Pin>
      </AdvancedMarker>)}
    </GoogleMap></>:<p role="status">Map unavailable. Use the mapped-stop list below.</p>}
    {group&&<section aria-label="Visits at this map point" className="grid gap-2 rounded-xl border border-dashboard p-3">
      <h3 className="font-semibold">Visits at this location</h3>
      {group.map(visit=><button type="button" className="min-h-11 text-left underline" key={keyOf(visit)}
        onClick={()=>{setSelected(keyOf(visit));setSelectedPoint(undefined);}}>{visit.dayTitle} · {visit.name}</button>)}
    </section>}
    {active&&<section aria-label="Selected map stop" className="rounded-xl border border-dashboard p-3">
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{active.name}</h3>
      <button className="min-h-11 underline" type="button" aria-label="Clear map stop selection" onClick={()=>setSelected(undefined)}>Close</button></div><p>{active.dayTitle||"Day "+(active.dayOrder+1)} · {active.lat}, {active.lng}</p>
      {active.tips&&<p className="whitespace-pre-wrap">{active.tips}</p>}
      <button type="button" className="min-h-11 underline" onClick={()=>onViewInPlan(active.dayId,active.localId)}>View in Plan</button>
    </section>}
    <ol aria-label={stopsLabel} className="grid gap-2 sm:grid-cols-2">
      {stops.map(stop=><li key={stop.dayId+":"+stop.localId} className="rounded-lg border border-dashboard p-3">
        <button type="button" className="min-h-11 text-left underline" aria-pressed={selected===keyOf(stop)}
          onClick={()=>{setSelected(keyOf(stop));setSelectedPoint(undefined);}}>{stop.dayTitle||"Day "+(stop.dayOrder+1)} · {stop.name}</button>
      </li>)}
    </ol>
    {continuation}
  </div>;
}

export function OwnerItineraryMap(props:MapProps){
  return <GoogleMapsProvider><MapBody {...props}/></GoogleMapsProvider>;
}

export default function TripOwnerMap({stops,onViewInPlan,onBackToPlan,...pagination}:Pick<MapProps,"stops"|"onViewInPlan">&Pagination&{onBackToPlan?:()=>void}){
  const [day,setDay]=useState("");
  const days=[...new Map(stops.map(stop=>[stop.dayId,stop])).values()];
  const selected=days.some(stop=>stop.dayId===day)?day:"";
  const visible=useMemo(()=>selected?stops.filter(stop=>stop.dayId===selected):stops,[selected,stops]);
  return <div className="grid gap-3">
    {days.length>1&&<label className="grid w-fit gap-1 text-sm">Filter map by day
      <select value={selected} className="min-h-11 rounded border border-dashboard bg-dashboard-input px-3 text-dashboard"
        onChange={event=>setDay(event.currentTarget.value)}>
        <option value="">All days</option>
        {days.map(stop=><option key={stop.dayId} value={stop.dayId}>Day {stop.dayOrder+1} · {stop.dayTitle}</option>)}
      </select></label>}
    <OwnerItineraryMap stops={visible} onViewInPlan={onViewInPlan} mapLabel="Trip map" stopsLabel="Mapped Trip stops" pagination={pagination}/>
    {!stops.length&&onBackToPlan&&<button type="button" className="min-h-11 justify-self-start underline" onClick={onBackToPlan}>Back to Plan</button>}
  </div>;
}
