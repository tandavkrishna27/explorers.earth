import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Link,useLocation,useOutletContext,useParams,useSearchParams} from "react-router-dom";
import JourneyIcon from "../../assets/icons/JourneyIcon";
import TransportationIcon from "../../assets/icons/TransportationIcon";
import StayIcon from "../../assets/icons/StayIcon";
import TipsIcon from "../../assets/icons/TipsIcon";
import {request} from "../Phase1/shareEntry";
import {useSessionBootstrap} from "../../lib/sessionBootstrap";
import {ParticipationPanel,type ParticipationContinuation} from "../Participation/ParticipationPanel";
import {ScheduledStart} from "../shared/ScheduledStart";
import ReaderMapPreview from "../shared/ReaderMapPreview";
import GooglePlaceModal from "../PublicHome/components/PublicGuideViews/GooglePlaceModal";
import {AdvancedMarker,Map as GoogleMap,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider,withGoogleMapsProvider} from "../../components/GoogleMapsProvider";
import DialogPanel from "../../components/ui/DialogPanel";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";
import {PublicJourneyHost} from "../shared/PublicJourneyHost";
import {publicJourneyDestinations,publicJourneyDuration,publicTripDepartureRange} from "../shared/publicJourneyCoverMetadata";
import {revealHorizontally} from "../shared/revealHorizontally";
import type {TripOverview,TripMeeting,PublicTripRelatedList} from "../../../../tunes/shared/phase1/trips";
import type {PublicJourneyHost as CreditedHost} from "../../../../tunes/shared/phase1/journeyHosts";
import TripCoverImage from "./TripCoverImage";
import {publicTripRelatedListPath} from "./tripRelatedListPath";

export type TripSummary={
  title:string;handle:string;targetId:string;revision:number;accessRevision:number;owner:boolean;
  startDate:string|null;endDate:string|null;startsAt:string|null;timeZone:string|null;departureOffset:string|null;
  audience:"public"|"private"|"invited"|"link";published:boolean;mode:"view"|"instant"|"request";
  capacity:number|null;cancelled:boolean;endedEarly?:boolean;openForParticipation:boolean;items:{id:string;title:string}[];
  completed?:boolean;archived?:boolean;restored?:boolean;canComplete?:boolean;canArchive?:boolean;canRestore?:boolean;canDelete?:boolean;
  overview?:TripOverview;
  meeting?:TripMeeting;
  coverMediaId?:string|null;
  restoresSourceCoverOnRemove?:boolean;
  groupOrigin?:string|null;
  destinationLabels?:string[];
  hosts?:CreditedHost[];
  durationDays?:number|null;
};

type PublicDay={id:string;title:string;displayOrder:number;description:string|null;
  items:{localId:string;kind:string;timeLabel:string|null;path?:string;scheduleConflict?:"outside-trip"|"different-day";text?:string;place?:{name:string;tips:string|null;placeId:string|null;geometry:{location:{lat:number;lng:number}}|null};snapshot?:{title:string}}[];
  stays:{name:string}[];activities:{name:string}[];
  transport:{fromLocalId:string;toLocalId:string;mode:string;distanceKm?:number|null;estimatedMinutes:number|null}[];
  packingList:string[];preTasks:string[];
};
type PublicPlan={sections:PublicDay[];nextOrder:number|null;tripRevision:number;collectionRevision:number;
  relatedLists?:PublicTripRelatedList[];
  publicSections?:{transport:boolean;stay:boolean;tips:boolean};
  sourceCredit?:{title:string;author:string;slug:string;handle:string}|null};

function TripMapCamera({places}:{places:{lat:number;lng:number}[]}){
  const map=useMap();
  useEffect(()=>{
    if(!map||places.length===0)return;
    const bounds=new google.maps.LatLngBounds();
    places.forEach(place=>bounds.extend(place));
    if(places.length===1)map.setCenter(places[0]);else map.fitBounds(bounds,48);
  },[map,places]);
  return null;
}

function PublicItinerary({targetId}:{targetId:string}){
  const [plan,setPlan]=useState<PublicPlan>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [searchParams,setSearchParams]=useSearchParams();
  const dayParam=searchParams.get("day");
  const sectionParam=searchParams.get("section");
  const selectedSection=sectionParam==="transport"||sectionParam==="stay"||sectionParam==="tips"?sectionParam:"journey";
  const selectedDay=dayParam&&plan?.sections.some(day=>day.id===dayParam)?dayParam:"overview";
  const [selectedPlace,setSelectedPlace]=useState<NonNullable<PublicDay["items"][number]["place"]>>();
  const stopButtons=useRef(new Map<string,HTMLButtonElement>());
  const dayRailRef=useRef<HTMLElement>(null);
  const placeFocusKey=useRef<string|undefined>(undefined);
  const placeFocusTarget=useRef<HTMLElement|null>(null);
  const [mapOpen,setMapOpen]=useState(false);
  const mapTrigger=useRef<HTMLButtonElement>(null);
  const closeMap=()=>{setMapOpen(false);requestAnimationFrame(()=>mapTrigger.current?.focus({preventScroll:true}));};
  const mapsReady=useMapsUsable();
  function openPlace(place:NonNullable<PublicDay["items"][number]["place"]>,key:string,returnFocus?:HTMLElement|null){
    placeFocusKey.current=key;
    placeFocusTarget.current=returnFocus??null;
    setSelectedPlace(place);
  }
  function closePlace(){
    const key=placeFocusKey.current;
    const target=placeFocusTarget.current;
    setSelectedPlace(undefined);
    placeFocusTarget.current=null;
    window.setTimeout(()=>{
      if(mapOpen&&target?.isConnected)target.focus();
      else if(key)stopButtons.current.get(key)?.focus();
    },0);
  }
  useEffect(()=>{
    let active=true;
    request("public/trips/"+targetId+"/plan").then(value=>{if(active)setPlan(value);},()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[targetId]);
  useEffect(()=>{
    const rail=dayRailRef.current;
    revealHorizontally(rail,rail?.querySelector<HTMLElement>('[aria-pressed="true"]')??null);
  },[selectedDay,plan?.sections.length]);
  async function more(){
    if(!plan||plan.nextOrder===null||busy)return;
    setBusy(true);
    setError(false);
    const query=new URLSearchParams({
      afterOrder:String(plan.nextOrder),tripRevision:String(plan.tripRevision),collectionRevision:String(plan.collectionRevision),
    });
    try{
      const next:PublicPlan=await request("public/trips/"+targetId+"/plan?"+query);
      setPlan({...next,sections:[...plan.sections,...next.sections]});
    }catch{
      setError(true);
    }finally{setBusy(false);}
  }
  const days=plan?.sections.filter(day=>selectedDay==="overview"||selectedDay===day.id)??[];
  const visibleSections=plan?.publicSections??{transport:true,stay:true,tips:true};
  const sectionTabs=[
    ...(visibleSections.transport&&plan?.sections.some(day=>day.transport.length)?[{id:"transport" as const,label:"Transport",Icon:TransportationIcon}]:[]),
    ...(visibleSections.stay&&plan?.sections.some(day=>day.stays.length)?[{id:"stay" as const,label:"Stay",Icon:StayIcon}]:[]),
    ...(visibleSections.tips&&plan?.sections.some(day=>day.activities.length||day.packingList.length||day.preTasks.length||day.items.some(item=>item.place?.tips))?[{id:"tips" as const,label:"Tips",Icon:TipsIcon}]:[]),
  ];
  useEffect(()=>{if(plan&&selectedSection!=="journey"&&!sectionTabs.some(tab=>tab.id===selectedSection)){
    const next=new URLSearchParams(searchParams);next.delete("section");setSearchParams(next,{replace:true});
  }},[selectedSection,plan]);
  function select(values:{day?:string;section?:"journey"|"transport"|"stay"|"tips"}){
    const next=new URLSearchParams(searchParams);
    if(Object.prototype.hasOwnProperty.call(values,"day")){
      if(values.day===undefined||values.day==="overview")next.delete("day");else next.set("day",values.day);
    }
    if(Object.prototype.hasOwnProperty.call(values,"section")){
      if(values.section===undefined||values.section==="journey")next.delete("section");else next.set("section",values.section);
    }
    setSearchParams(next,{replace:true});
  }
  const previewPoints=days.flatMap(day=>day.items.flatMap(item=>item.place?.geometry?[{id:day.id+":"+item.localId,...item.place.geometry.location}]:[]));
  return <section className="grid gap-3" aria-label="Itinerary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-medium">Itinerary</h2>
    </div>
    <ReaderMapPreview hidden={mapOpen} triggerRef={mapTrigger} points={previewPoints} label="Open trip map" onOpen={()=>setMapOpen(true)}/>
    <nav aria-label="Trip sections" className="flex justify-center gap-2 overflow-x-auto py-2 scrollbar-hide">
      <button type="button" aria-pressed={selectedSection==="journey"} className="flex min-h-14 min-w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] px-3 text-[var(--category-muted,#9CA3AF)] aria-pressed:bg-[var(--category-accent,#374151)] aria-pressed:text-[var(--category-accent-ink,#FFFFFF)]" onClick={()=>select({section:"journey"})}>
        <JourneyIcon size="5"/><span>Journey</span>
      </button>
      {sectionTabs.map(({id,label,Icon})=><button key={id} type="button" aria-pressed={selectedSection===id}
        className="flex min-h-14 min-w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] px-3 text-[var(--category-muted,#9CA3AF)] aria-pressed:bg-[var(--category-accent,#374151)] aria-pressed:text-[var(--category-accent-ink,#FFFFFF)]"
        onClick={()=>select({section:id})}><Icon size="5"/><span>{label}</span></button>)}
    </nav>
    {plan?.sections.length? <nav ref={dayRailRef} aria-label="Trip itinerary days" className="flex snap-x justify-center gap-2 overflow-x-auto py-2 scrollbar-hide">
      <button type="button" aria-pressed={selectedDay==="overview"} className="min-h-10 shrink-0 rounded-full border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] px-4 text-[var(--category-muted,#9CA3AF)] aria-pressed:bg-[var(--category-accent,#374151)] aria-pressed:text-[var(--category-accent-ink,#FFFFFF)]"
        onClick={()=>select({day:"overview"})}>Overview</button>
      {plan.sections.map((day,index)=><button key={day.id} type="button" aria-pressed={selectedDay===day.id}
        className="min-h-10 shrink-0 rounded-full border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] px-4 text-[var(--category-muted,#9CA3AF)] aria-pressed:bg-[var(--category-accent,#374151)] aria-pressed:text-[var(--category-accent-ink,#FFFFFF)]"
        onClick={()=>select({day:day.id})}>{day.title||"Day "+(index+1)}</button>)}
    </nav>:null}
    {plan?.sourceCredit&&<Link className="underline" to={"/"+encodeURIComponent(plan.sourceCredit.handle)+"/guides/"+encodeURIComponent(plan.sourceCredit.slug)}>
      Based on {plan.sourceCredit.title} by {plan.sourceCredit.author}
    </Link>}
    {selectedSection==="journey"&&!!plan?.relatedLists?.length&&<section aria-label="Related lists" className="grid gap-2">
      <h3 className="font-semibold">Related lists</h3>
      <ul className="grid gap-2 sm:grid-cols-2">{plan.relatedLists.map(list=>{
        const path=publicTripRelatedListPath(list);
        return <li key={path}><Link to={path} className="block min-h-11 rounded-xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] p-3 focus-visible:outline">
          <span className="block underline">{list.title}</span><span className="text-sm text-[var(--category-muted,#9CA3AF)]">@{list.handle}</span>
        </Link></li>;
      })}</ul>
    </section>}
    {!plan&&!error&&<p role="status">Loading itinerary…</p>}
    {error&&<p role="alert">Couldn’t load the itinerary. Refresh the Trip to try again.</p>}
    <ol className="grid gap-3">{days.map(day=>{
      const names=new globalThis.Map(day.items.map(item=>[item.localId,item.place?.name??item.snapshot?.title??item.text]));
      const visibleVisits=day.items.filter(item=>item.kind==="place"&&item.place);
      const connectors=new globalThis.Map<string,{to:string;mode:string;distanceKm:number|null;estimatedMinutes:number|null}>();
      if(visibleSections.transport)for(let index=1;index<visibleVisits.length;index+=1){
        const from=visibleVisits[index-1],to=visibleVisits[index];
        const leg=day.transport.find(value=>value.fromLocalId===from.localId&&value.toLocalId===to.localId);
        if(leg)connectors.set(from.localId,{to:to.place!.name,mode:leg.mode,distanceKm:leg.distanceKm??null,estimatedMinutes:leg.estimatedMinutes});
      }
      return <li key={day.id}><details open={selectedDay===day.id||day.displayOrder===0} className="rounded-xl border border-dashboard p-4">
        <summary className="font-semibold">{day.title||"Day "+(day.displayOrder+1)}</summary>
        {day.description&&<p className="mt-2 whitespace-pre-wrap">{day.description}</p>}
        {selectedSection==="journey"&&<ol className="my-2 grid gap-2">{day.items.map(item=>{
          const focusKey=day.id+":"+item.localId;
          const label=names.get(item.localId);
          return <li key={item.localId} className="rounded-lg border border-dashboard p-3">
            {item.place&&(item.place.placeId||item.place.geometry)?<>
              <button type="button" ref={element=>{
                if(element)stopButtons.current.set(focusKey,element);else stopButtons.current.delete(focusKey);
              }} className="block min-h-11 w-full rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--category-focus,var(--category-accent,#60A5FA))] active:bg-[var(--category-panel,#1F2937)] motion-safe:transition-colors motion-safe:hover:bg-[var(--category-panel,#1F2937)]"
                aria-label={`View details for ${item.place.name}`} onClick={event=>openPlace(item.place!,focusKey,event.currentTarget)}>
                {item.timeLabel&&<time className="mr-2 text-dashboard-muted">{item.timeLabel}</time>}
                <span className="underline">{label}</span>
                {item.place.tips&&<span className="mt-1 block text-sm">{item.place.tips}</span>}
                {selectedSection==="journey"&&connectors.has(item.localId)&&<span className="mt-2 block text-sm text-dashboard-muted"
                  aria-label={`Transport from ${item.place.name} to ${connectors.get(item.localId)!.to}`}>
                  To {connectors.get(item.localId)!.to} · {connectors.get(item.localId)!.mode}
                  {connectors.get(item.localId)!.distanceKm!==null&&` · ${connectors.get(item.localId)!.distanceKm} km`}
                  {connectors.get(item.localId)!.estimatedMinutes!==null&&` · ${connectors.get(item.localId)!.estimatedMinutes} min`}
                </span>}
              </button>
              {item.place.geometry&&<a className="mt-2 inline-block min-h-10 underline" href={"https://www.google.com/maps/search/?api=1&query="+
                encodeURIComponent(item.place.geometry.location.lat+","+item.place.geometry.location.lng)}>Open map</a>}
            </>:<>
              {item.timeLabel&&<time className="mr-2 text-dashboard-muted">{item.timeLabel}</time>}
              {item.path?<Link className="rounded-sm underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--category-focus,var(--category-accent,#60A5FA))] active:bg-[var(--category-panel,#1F2937)] motion-safe:transition-colors motion-safe:hover:text-[var(--category-accent,#93C5FD)]" to={item.path}>{label}</Link>:label}
              {item.place?.tips&&<p className="text-sm">{item.place.tips}</p>}
            </>}
            {item.scheduleConflict&&<p className="text-sm">
              {item.scheduleConflict==="outside-trip"?"The hosted date falls outside this Trip.":"The hosted date is on a different itinerary day."}
            </p>}
          </li>;
        })}</ol>}
        {selectedSection==="transport"&&visibleSections.transport&&day.transport.length>0&&<ul aria-label="Transport">{day.transport.map(leg=><li key={leg.fromLocalId+":"+leg.toLocalId}>
          {names.get(leg.fromLocalId)} → {names.get(leg.toLocalId)} · {leg.mode}{leg.estimatedMinutes!==null&&" · "+leg.estimatedMinutes+" min"}
        </li>)}</ul>}
        {selectedSection==="stay"&&visibleSections.stay&&day.stays.length>0&&<div className="mt-2"><h3 className="font-medium">Stay</h3><ul>{day.stays.map((stay,index)=><li key={index}>{stay.name}</li>)}</ul></div>}
        {selectedSection==="tips"&&visibleSections.tips&&([
          ["Activities",day.activities.map(activity=>activity.name)],
          ["Packing list",day.packingList],["Before the Trip",day.preTasks],
          ["Place tips",day.items.flatMap(item=>item.place?.tips?[item.place.tips]:[])],
        ] as const).map(([label,values])=>values.length>0&&<div key={label} className="mt-2">
          <h3 className="font-medium">{label}</h3><ul>{values.map((value,index)=><li key={index}>{value}</li>)}</ul>
        </div>)}
      </details></li>;
    })}</ol>
    {plan&&plan.nextOrder!==null&&<button className="justify-self-start underline" type="button" disabled={busy} onClick={()=>void more()}>Load more days</button>}
    {mapOpen&&createPortal(<>
      <div className="fixed inset-0 z-[150] bg-black/50" />
      <DialogPanel active={!selectedPlace} ariaLabel="Trip map" onClose={closeMap} className="fixed inset-x-0 bottom-0 top-10 z-[151] mx-auto max-w-5xl overflow-y-auto rounded-t-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-page,#111827)] p-5 text-[var(--category-text,#F9FAFB)] md:inset-y-8 md:rounded-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Trip map</h2>
          <button type="button" className="min-h-11 underline" onClick={closeMap}>Close trip map</button>
        </div>
        {mapsReady&&<GoogleMapsProvider><GoogleMap aria-label="Trip map" mapId="tripJourneyMap" defaultCenter={{lat:0,lng:0}} defaultZoom={2}
          gestureHandling="greedy" style={{height:"min(55vh,32rem)",width:"100%"}}>
          <TripMapCamera places={days.flatMap(day=>day.items.flatMap(item=>item.place?.geometry?[item.place.geometry.location]:[]))}/>
          {days.flatMap(day=>day.items.flatMap(item=>item.place?.geometry?[{day,item}]:[])).map(({day,item})=><AdvancedMarker
            key={day.id+":"+item.localId} position={item.place!.geometry!.location} title={item.place!.name}
            onClick={()=>{openPlace(item.place!,day.id+":"+item.localId);select({day:day.id,section:"journey"});}} />)}
        </GoogleMap></GoogleMapsProvider>}
        {!mapsReady&&<p role="status">Map unavailable. Mapped stops are listed below.</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {days.flatMap(day=>day.items.filter(item=>item.place?.geometry).map(item=><li key={day.id+":"+item.localId} className="rounded-xl border border-dashboard p-3">
            <h3 className="font-medium">{item.place!.name}</h3>
            <p className="text-sm text-dashboard-muted">{day.title||"Day "+(day.displayOrder+1)} · {item.place!.geometry!.location.lat}, {item.place!.geometry!.location.lng}</p>
            <button type="button" className="mt-2 underline" onClick={event=>{openPlace(item.place!,day.id+":"+item.localId,event.currentTarget);select({day:day.id,section:"journey"});}}>View details</button>
          </li>))}
        </ul>
      </DialogPanel>
    </>,document.body)}
    {selectedPlace&&createPortal(<>
      <div className="fixed inset-0 bg-black md:bg-opacity-40 md:backdrop-blur-md z-[160]" />
      {selectedPlace.placeId
       ?<div className="fixed md:max-w-4xl md:mx-auto inset-x-0 bottom-0 top-0 z-[161] overflow-x-hidden">
         <GooglePlaceModal place={{place_id:selectedPlace.placeId,name:selectedPlace.name,geometry:selectedPlace.geometry}}
           isOpen onClose={closePlace} />
        </div>
       :<DialogPanel ariaLabel={selectedPlace.name} onClose={closePlace} className="fixed inset-x-0 bottom-0 top-20 z-[161] mx-auto max-w-2xl overflow-y-auto rounded-t-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-panel,#111827)] p-5 text-[var(--category-text,#F9FAFB)] md:top-16 md:rounded-2xl">
         <button type="button" className="mb-4 min-h-11 underline" onClick={closePlace}>Close place</button>
         <h2 className="text-xl font-semibold">{selectedPlace.name}</h2>
         {selectedPlace.tips&&<p className="mt-3 whitespace-pre-wrap">{selectedPlace.tips}</p>}
         {selectedPlace.geometry&&<a className="mt-4 inline-block underline" target="_blank" rel="noreferrer"
           href={'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(selectedPlace.geometry.location.lat+','+selectedPlace.geometry.location.lng)}>Open map</a>}
        </DialogPanel>}
    </>,document.body)}
  </section>;
}

function PublicTrip(){
  useSessionBootstrap();
  const {username,targetId}=useParams();
  const location=useLocation();
  const [state,setState]=useState<{key:string;trip?:TripSummary}>();
  const key=username+":"+targetId;
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const settled=state?.key===key;
  useEffect(()=>{
    if(settled) outlet?.setIsPageLoaded?.(true);
  },[settled,outlet?.setIsPageLoaded]);
  useEffect(()=>{
    if(!targetId)return;
    let live=true;
    request("public/trips/"+encodeURIComponent(targetId)).then(trip=>{
      if(live)setState({key,trip:trip.handle===username?trip:undefined});
    },()=>{if(live)setState({key});});
    return ()=>{live=false;};
  },[key,username,targetId]);
  if(state?.key!==key)return <p role="status">Loading trip…</p>;
  if(!state.trip)return <p role="alert">This trip is unavailable.</p>;
  const trip=state.trip;
  const departureRange=publicTripDepartureRange(trip.startDate,trip.endDate,trip.timeZone);
  const destinations=publicJourneyDestinations(trip.destinationLabels??[]);
  const duration=publicJourneyDuration(trip.durationDays);
  const resume=location.state?.participation as ParticipationContinuation|undefined;
  const open=trip.openForParticipation;
  return <main className="mx-auto grid max-w-3xl gap-5 px-5 py-8 pb-28 text-[var(--category-text,#F9FAFB)]">
    <header aria-label="Trip cover" className="relative isolate overflow-hidden rounded-3xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] px-5 py-8 sm:px-9 sm:py-12">
      <div aria-hidden="true" className="absolute -right-10 -top-12 -z-10 h-48 w-48 rounded-full bg-[var(--category-control-border,#374151)] opacity-30 blur-3xl" />
      <p className="text-sm font-medium text-[var(--category-muted,#9CA3AF)]">Trip</p>
      {departureRange&&<p className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[var(--category-control-border,#374151)] bg-[var(--category-panel,#1F2937)] px-4 font-medium">
        {departureRange}
      </p>}
      <h1 className="mt-2 break-words text-3xl font-semibold sm:text-4xl">{trip.title}</h1>
      {(destinations.length>0||duration)&&<p className="mt-2 break-words text-sm text-[var(--category-muted,#9CA3AF)]">
        {[destinations.join(" → "),duration].filter(Boolean).join(" · ")}
      </p>}
      {trip.coverMediaId&&<div className="mt-4"><TripCoverImage mediaId={trip.coverMediaId}/></div>}
      <div className="mt-3"><PublicJourneyHost handle={trip.handle} hosts={trip.hosts}/></div>
      {trip.groupOrigin&&<p className="mt-3 text-sm">Group departure from {trip.groupOrigin}</p>}
      {trip.overview?.summary&&<p className="mt-5 max-w-prose whitespace-pre-wrap">{trip.overview.summary}</p>}
      {trip.overview?.relatedPostUrl&&<a className="mt-3 inline-block underline" href={trip.overview.relatedPostUrl} target="_blank" rel="noreferrer">Related post</a>}
      {trip.startsAt&&!trip.cancelled&&!trip.endedEarly&&!trip.completed&&<div className="mt-5 rounded-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-panel,#1F2937)] p-4 text-[var(--category-text,#F9FAFB)]">
        <ParticipationPanel trip targetId={trip.targetId}
          publicAction={open&&trip.mode!=="view"?(trip.mode==="instant"?"join":"request"):undefined}
          tripReturn={{returnTo:location.pathname+location.search,scheduleRevision:trip.revision,resume}}/>
      </div>}
    </header>
    {trip.cancelled&&<p role="status">This trip was cancelled.</p>}
    {trip.endedEarly&&!trip.cancelled&&<p role="status">This trip ended early. Confirmed places and trip history are retained.</p>}
    {trip.completed&&<p role="status">This Trip is complete.</p>}
    {trip.overview&&(trip.overview.included.length||trip.overview.excluded.length||trip.overview.optional.length)>0&&<section aria-label="Trip expectations" className="grid gap-3 sm:grid-cols-3">
      {(["included","excluded","optional"] as const).map(key=>trip.overview?.[key].length?<article key={key} className="rounded-xl border border-dashboard p-4">
        <h2 className="font-semibold">{key[0].toUpperCase()+key.slice(1)}</h2><ul className="mt-2 list-inside list-disc">{trip.overview[key].map((item,index)=><li key={index}>{item}</li>)}</ul>
      </article>:null)}
    </section>}
    {trip.meeting&&<section aria-label="Meeting details" className="rounded-xl border border-dashboard p-4">
      <h2 className="font-semibold">Meeting details</h2>
      <p>{trip.meeting.generalArea||"Meeting point to be announced"}</p>
      {trip.meeting.placeName&&<p className="mt-2">{trip.meeting.placeName}</p>}
      {trip.meeting.latitude!==null&&trip.meeting.longitude!==null&&<a className="mt-2 inline-block underline" target="_blank" rel="noreferrer"
        href={'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(trip.meeting.latitude+','+trip.meeting.longitude)}>Open meeting point map</a>}
      {trip.meeting.instructions&&<p className="mt-2 whitespace-pre-wrap">{trip.meeting.instructions}</p>}
    </section>}
    {trip.startsAt&&trip.timeZone&&<ScheduledStart instant={trip.startsAt} eventZone={trip.timeZone} offset={trip.departureOffset??undefined}/>}
    <PublicItinerary key={trip.targetId} targetId={trip.targetId}/>
  </main>;
}

export default withGoogleMapsProvider(PublicTrip);
