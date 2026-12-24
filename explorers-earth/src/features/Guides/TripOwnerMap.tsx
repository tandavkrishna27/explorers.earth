import {useEffect,useState} from "react";
import {AdvancedMarker,Map as GoogleMap,Pin,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";

export type OwnerMapStop={dayId:string;dayTitle:string;dayOrder:number;localId:string;name:string;lat:number;lng:number;tips:string|null};
export type TripMapStop=OwnerMapStop;
type Pagination={hasMore:boolean;loadingMore:boolean;onLoadMore:()=>void;loadError:boolean};
type MapProps={stops:OwnerMapStop[];onViewInPlan:(dayId:string,localId:string)=>void;
  mapLabel:string;stopsLabel:string;pagination?:Pagination};

function Camera({stops}:{stops:OwnerMapStop[]}){
  const map=useMap();
  useEffect(()=>{
    if(!map||stops.length===0)return;
    const bounds=new google.maps.LatLngBounds();
    stops.forEach(stop=>bounds.extend({lat:stop.lat,lng:stop.lng}));
    if(stops.length===1)map.setCenter({lat:stops[0].lat,lng:stops[0].lng});else map.fitBounds(bounds,48);
  },[map,stops]);
  return null;
}

function MapBody({stops,onViewInPlan,mapLabel,stopsLabel,pagination}:MapProps){
  const usable=useMapsUsable();
  const [selected,setSelected]=useState<string>();
  const keyOf=(stop:OwnerMapStop)=>stop.dayId+":"+stop.localId;
  const active=stops.find(stop=>keyOf(stop)===selected);
  if(!stops.length)return <p role="status">No mapped itinerary stops yet.</p>;
  return <div className="grid gap-3">
    {usable?<GoogleMap aria-label={mapLabel} mapId="tripOwnerMap" defaultCenter={{lat:0,lng:0}} defaultZoom={2}
      gestureHandling="greedy" style={{height:"min(60vh,38rem)",minHeight:"20rem",width:"100%"}}>
      <Camera stops={stops}/>
      {stops.map(stop=><AdvancedMarker key={stop.dayId+":"+stop.localId} position={{lat:stop.lat,lng:stop.lng}}
        title={stop.name} onClick={()=>setSelected(keyOf(stop))}>
        <Pin background={selected===keyOf(stop)?"#6d28d9":"#2563eb"} glyphColor="white"/>
      </AdvancedMarker>)}
    </GoogleMap>:<p role="status">Map unavailable. Use the mapped-stop list below.</p>}
    {active&&<section aria-label="Selected map stop" className="rounded-xl border border-dashboard p-3">
      <h3 className="font-semibold">{active.name}</h3><p>{active.dayTitle||"Day "+(active.dayOrder+1)} · {active.lat}, {active.lng}</p>
      {active.tips&&<p className="whitespace-pre-wrap">{active.tips}</p>}
      <button type="button" className="min-h-11 underline" onClick={()=>onViewInPlan(active.dayId,active.localId)}>View in Plan</button>
    </section>}
    <ol aria-label={stopsLabel} className="grid gap-2 sm:grid-cols-2">
      {stops.map(stop=><li key={stop.dayId+":"+stop.localId} className="rounded-lg border border-dashboard p-3">
        <button type="button" className="min-h-11 text-left underline" aria-pressed={selected===keyOf(stop)}
          onClick={()=>setSelected(keyOf(stop))}>{stop.dayTitle||"Day "+(stop.dayOrder+1)} · {stop.name}</button>
      </li>)}
    </ol>
    {pagination?.loadError&&<p role="alert">Couldn’t load more mapped stops. Try again.</p>}
    {pagination?.hasMore&&<button type="button" className="min-h-11 justify-self-start underline" disabled={pagination.loadingMore}
      onClick={pagination.onLoadMore}>{pagination.loadingMore?"Loading stops…":"Load more stops"}</button>}
  </div>;
}

export function OwnerItineraryMap(props:MapProps){
  return <GoogleMapsProvider><MapBody {...props}/></GoogleMapsProvider>;
}

export default function TripOwnerMap({stops,onViewInPlan,...pagination}:Pick<MapProps,"stops"|"onViewInPlan">&Pagination){
  return <OwnerItineraryMap stops={stops} onViewInPlan={onViewInPlan} mapLabel="Trip map" stopsLabel="Mapped Trip stops" pagination={pagination}/>;
}
