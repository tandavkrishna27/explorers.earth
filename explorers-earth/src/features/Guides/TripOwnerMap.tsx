import {useEffect,useId,useMemo,useRef,useState} from "react";
import {AdvancedMarker,Map as GoogleMap,Pin,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";
import {List,Maximize,Minus,Plus} from "lucide-react";
import {tripPanel,workspaceLine} from "./TripWorkspacePresentation";

export type OwnerMapStop={dayId:string;dayTitle:string;dayOrder:number;localId:string;name:string;lat:number;lng:number;tips:string|null};
export type TripMapStop=OwnerMapStop;
type Pagination={hasMore:boolean;loadingMore:boolean;onLoadMore:()=>void;loadError:boolean};
type DayFilter={label:string;allLabel:string;value:string;options:{id:string;label:string}[];onChange:(value:string)=>void};
type MapProps={stops:OwnerMapStop[];onViewInPlan:(dayId:string,localId:string)=>void;
  mapLabel:string;stopsLabel:string;filter?:DayFilter;pagination?:Pagination};

const mapControl="min-h-11 min-w-11 rounded-lg border bg-[var(--dash-search-bg,#121827)] px-3 text-sm text-[color:var(--dash-text,#F9FAFB)] focus-visible:outline-2 "+workspaceLine;
const mapIcon=mapControl+" grid size-11 place-items-center px-0";

function ZoomControls({onFit}:{onFit:()=>void}){
  const map=useMap();
  function zoomBy(step:number){
    const zoom=map?.getZoom();
    if(zoom!==undefined)map?.setZoom(zoom+step);
  }
  return <div className="pointer-events-auto grid gap-1">
    <button type="button" className={mapIcon} title="Zoom in" aria-label="Zoom in" onClick={()=>zoomBy(1)}><Plus size={18}/></button>
    <button type="button" className={mapIcon} title="Zoom out" aria-label="Zoom out" onClick={()=>zoomBy(-1)}><Minus size={18}/></button>
    <button type="button" className={mapIcon} title="Fit stops" aria-label="Fit stops" onClick={onFit}><Maximize size={17}/></button>
  </div>;
}

function FilterControl({filter}:{filter:DayFilter}){
  return <label className="pointer-events-auto min-w-0">
    <span className="sr-only">{filter.label}</span>
    <select className={mapControl+" max-w-full"} value={filter.value} onChange={event=>filter.onChange(event.currentTarget.value)}>
      <option value="">{filter.allLabel}</option>
      {filter.options.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  </label>;
}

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

function MapBody({stops,onViewInPlan,mapLabel,stopsLabel,filter,pagination}:MapProps){
  const usable=useMapsUsable();
  const [selected,setSelected]=useState<string>();
  const [selectedPoint,setSelectedPoint]=useState<string>();
  const [fit,setFit]=useState(0);
  const [showStops,setShowStops]=useState(false);
  const listId=useId();
  const selectionHeading=useRef<HTMLHeadingElement>(null);
  const previousControl=useRef<HTMLElement|null>(null);
  const stopListToggle=useRef<HTMLButtonElement>(null);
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
  const openedSelection=active?keyOf(active):group?selectedPoint:null;
  useEffect(()=>{
    if(openedSelection)selectionHeading.current?.focus();
  },[openedSelection]);
  const continuation=<>
    {pagination?.loadError&&<p role="alert">Couldn’t load more mapped stops. Try again.</p>}
    {pagination?.hasMore&&<button type="button" className="min-h-11 justify-self-start underline" disabled={pagination.loadingMore}
      onClick={pagination.onLoadMore}>{pagination.loadingMore?"Loading stops…":"Load more stops"}</button>}
  </>;
  function closeSelection(){
    setSelected(undefined);
    setSelectedPoint(undefined);
    const target=previousControl.current;
    if(target?.isConnected&&!target.closest('[hidden]'))target.focus();
    else stopListToggle.current?.focus();
    previousControl.current=null;
  }
  function chooseStop(stop:OwnerMapStop,trigger?:HTMLElement){
    if(trigger)previousControl.current=trigger;
    setSelected(keyOf(stop));
    setSelectedPoint(undefined);
  }
  function handleSelectionKey(event:React.KeyboardEvent<HTMLElement>){
    if(event.key!=="Escape")return;
    event.stopPropagation();
    closeSelection();
  }
  const selection=group?<section aria-label="Visits at this map point" className="grid gap-1" onKeyDown={handleSelectionKey}>
    <div className="flex items-center justify-between gap-2"><h3 ref={selectionHeading} tabIndex={-1} className="font-semibold">Visits at this location</h3>
      <button className="min-h-11 underline" type="button" onClick={closeSelection}>Close</button></div>
    {group.map(visit=><button type="button" className="min-h-11 text-left underline" key={keyOf(visit)}
      onClick={()=>chooseStop(visit)}>{visit.dayTitle} · {visit.name}</button>)}
  </section>:active?<section aria-label="Selected map stop" onKeyDown={handleSelectionKey}>
    <div className="flex items-center justify-between gap-2"><h3 ref={selectionHeading} tabIndex={-1} className="font-semibold">{active.name}</h3>
      <button className="min-h-11 underline" type="button" aria-label="Clear map stop selection" onClick={closeSelection}>Close</button></div>
    <p>{active.dayTitle||"Day "+(active.dayOrder+1)} · {active.lat}, {active.lng}</p>
    {active.tips&&<p className="whitespace-pre-wrap">{active.tips}</p>}
    <button type="button" className="min-h-11 underline" onClick={()=>onViewInPlan(active.dayId,active.localId)}>View in Plan</button>
  </section>:null;

  if(!stops.length)return <div className={tripPanel+" grid gap-2 justify-items-start p-4"}>
    <h2 className="text-lg font-semibold">{mapLabel}</h2>{filter&&<FilterControl filter={filter}/>}
    <p role="status">No mapped itinerary stops for this selection.</p>{continuation}</div>;
  return <div className={tripPanel+" grid min-w-0 gap-3 p-3 sm:p-4"}>
    <h2 className="text-lg font-semibold">{mapLabel}</h2>
    {usable?<div className={"relative isolate overflow-hidden rounded-xl border bg-[var(--dash-search-bg,#121827)] "+workspaceLine}>
      <GoogleMap aria-label={mapLabel} mapId="tripOwnerMap" defaultCenter={{lat:0,lng:0}} defaultZoom={2}
        gestureHandling="cooperative" zoomControl={false} style={{height:"clamp(22rem,57vh,38rem)",width:"100%"}}>
        <Camera stops={stops} fit={fit}/>
        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap gap-2">
            {filter&&<FilterControl filter={filter}/>}
            <button type="button" ref={stopListToggle} className={mapControl+" pointer-events-auto flex items-center gap-1.5"} aria-expanded={showStops}
              title={showStops?"Hide stop list":"Show stop list"} aria-label={showStops?"Hide stop list":"Show stop list"}
              aria-controls={listId} onClick={()=>setShowStops(value=>!value)}><List size={17}/><span aria-hidden="true" className="hidden sm:inline">{showStops?"Hide stops":"Stops"}</span></button>
          </div>
          <ZoomControls onFit={()=>setFit(value=>value+1)}/>
        </div>
        {[...groups].map(([key,visits])=><AdvancedMarker key={key} position={{lat:visits[0].lat,lng:visits[0].lng}}
          title={visits.length>1?visits.length+" visits at this location":visits[0].name}
          onClick={()=>{
            const focused=document.activeElement;
            previousControl.current=focused instanceof HTMLElement&&focused!==document.body?focused:null;
            if(visits.length===1)chooseStop(visits[0]);
            else{setSelected(undefined);setSelectedPoint(key);}
          }}>
          <Pin background={selectedPoint===key||visits.some(stop=>keyOf(stop)===selected)?"#6d28d9":"#2563eb"} glyphColor="white">
            {visits.length>1?String(visits.length):undefined}
          </Pin>
        </AdvancedMarker>)}
      </GoogleMap>
      {selection&&<div className="absolute inset-x-3 bottom-3 z-10 max-h-[48%] max-w-md overflow-auto rounded-xl border border-dashboard-border bg-[var(--dash-search-bg,#121827)] px-3 py-1 text-[color:var(--dash-text,#F9FAFB)]">{selection}</div>}
    </div>:<>
      {filter&&<div className="justify-self-start"><FilterControl filter={filter}/></div>}
      <p role="status">Map unavailable. Use the mapped-stop list below.</p>
      {selection&&<div className="rounded-xl border border-dashboard-border p-3">{selection}</div>}
    </>}
    <div id={listId} hidden={usable&&!showStops}>
      <ol aria-label={stopsLabel} className="grid gap-2 sm:grid-cols-2">
        {stops.map(stop=><li key={keyOf(stop)} className="rounded-lg border border-dashboard-border px-3">
          <button type="button" className="min-h-11 text-left underline" aria-pressed={selected===keyOf(stop)}
            onClick={event=>chooseStop(stop,event.currentTarget)}>{stop.dayTitle||"Day "+(stop.dayOrder+1)} · {stop.name}</button>
        </li>)}
      </ol>
    </div>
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
    <OwnerItineraryMap stops={visible} onViewInPlan={onViewInPlan} mapLabel="Trip map" stopsLabel="Mapped Trip stops" pagination={pagination}
      filter={days.length>1?{label:"Filter map by day",allLabel:"All days",value:selected,onChange:setDay,
        options:days.map(stop=>({id:stop.dayId,label:"Day "+(stop.dayOrder+1)+" · "+stop.dayTitle}))}:undefined}/>
    {!stops.length&&onBackToPlan&&<button type="button" className="min-h-11 justify-self-start underline" onClick={onBackToPlan}>Back to Plan</button>}
  </div>;
}
