import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Info} from "lucide-react";
import {Link,useLocation,useOutletContext,useParams,useSearchParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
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
import {journeyVisitId,PublicJourneyCover,PublicJourneyDayRail,PublicJourneyFindStop,PublicJourneyNavigation,PublicJourneyOverview,PublicJourneySectionRail,PublicJourneyStopContent,PublicJourneyStopPhoto,useJourneyStopFocus,readerArticleClass,readerArticleStyle,readerDetailsCardClass,readerStopActionClass,readerStopCardClass} from "../shared/PublicJourneyReader";
import {PublicJourneyShare} from "../shared/PublicJourneyShare";
import {usePublicCategoryThemeStyles} from "../PublicHome/components/PublicCategoryThemeContext";
import {createCanonicalUrl} from "../../utils/getCurrentDomain";
import type {TripOverview,TripMeeting,PublicTripRelatedList} from "../../../../tunes/shared/phase1/trips";
import type {PublicJourneyHost as CreditedHost} from "../../../../tunes/shared/phase1/journeyHosts";
import TripCoverImage from "./TripCoverImage";
import {mediaContentUrl} from "./api/guidesViewModel";
import {publicTripRelatedListPath} from "./tripRelatedListPath";

export type TripSummary={
  title:string;handle:string;targetId:string;revision:number;accessRevision:number;owner:boolean;
  startDate:string|null;endDate:string|null;startsAt:string|null;timeZone:string|null;departureOffset:string|null;
  audience:"public"|"private"|"invited"|"link";published:boolean;mode:"view"|"instant"|"request";
  publiclyVisible?:boolean;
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
  items:{localId:string;kind:string;timeLabel:string|null;path?:string;scheduleConflict?:"outside-trip"|"different-day";text?:string;place?:{name:string;tips:string|null;placeId:string|null;geometry:{location:{lat:number;lng:number}}|null;photos?:{mediaId:string}[]};snapshot?:{title:string}}[];
  stays:{name:string;checkoutDay?:number}[];activities:{name:string}[];
  transport:{fromLocalId:string;toLocalId:string;mode:string;distanceKm?:number|null;estimatedMinutes:number|null}[];
  packingList:string[];preTasks:string[];
  dayTips?:{title:string;scope?:string|null;advice:string}[];
};
type PublicPlan={sections:PublicDay[];nextOrder:number|null;tripRevision:number;collectionRevision:number;
  relatedLists?:PublicTripRelatedList[];
  publicSections?:{transport:boolean;stay:boolean;tips:boolean}};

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

type TripReaderSection="journey"|"details"|"transport"|"stay"|"tips";

function publicTripDayLabel(startDate:string|null,order:number,locale?:string):string|undefined{
  if(!startDate)return undefined;
  const date=new Date(startDate+"T00:00:00Z");
  if(!Number.isFinite(date.getTime()))return undefined;
  date.setUTCDate(date.getUTCDate()+order);
  return new Intl.DateTimeFormat(locale,{weekday:"short",month:"short",day:"numeric",timeZone:"UTC"}).format(date);
}

function PublicItinerary({trip,locale}:{trip:TripSummary;locale?:string}){
  const {targetId}=trip;
  const theme=usePublicCategoryThemeStyles();
  const [plan,setPlan]=useState<PublicPlan>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [searchParams,setSearchParams]=useSearchParams();
  const dayParam=searchParams.get("day");
  const sectionParam=searchParams.get("section");
  const selectedSection=sectionParam==="details"||sectionParam==="transport"||sectionParam==="stay"||sectionParam==="tips"?sectionParam:"journey";
  const selectedDay=dayParam&&plan?.sections.some(day=>day.id===dayParam)?dayParam:"overview";
  const focusStop=useJourneyStopFocus(selectedDay,selectedSection==="journey");
  const [selectedPlace,setSelectedPlace]=useState<NonNullable<PublicDay["items"][number]["place"]>>();
  const stopButtons=useRef(new Map<string,HTMLButtonElement>());
  const mapStopButtons=useRef(new Map<string,HTMLButtonElement>());
  const dayRailRef=useRef<HTMLDivElement>(null);
  const placeFocusKey=useRef<string|undefined>(undefined);
  const placeFocusTarget=useRef<HTMLElement|null>(null);
  const [mapOpen,setMapOpen]=useState(false);
  const mapTrigger=useRef<HTMLButtonElement>(null);
  const closeMap=()=>{setMapOpen(false);requestAnimationFrame(()=>mapTrigger.current?.focus({preventScroll:true}));};
  const mapsReady=useMapsUsable();
  function openPlace(place:NonNullable<PublicDay["items"][number]["place"]>,key:string,returnFocus?:HTMLElement|null){
    placeFocusKey.current=key;
    placeFocusTarget.current=returnFocus??null;
    setSelectedPlace(visibleSections.tips?place:{...place,tips:null});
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
  },[selectedDay,selectedSection,plan?.sections.length]);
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
  const searchableStops=plan?.sections.flatMap(day=>day.items.flatMap(item=>item.place?[{
    day:day.id,visit:item.localId,dayLabel:publicTripDayLabel(trip.startDate,day.displayOrder,locale)??"Day "+(day.displayOrder+1),
    name:item.place.name,
  }]:[]))??[];
  const visibleSections=plan?.publicSections??{transport:true,stay:true,tips:true};
  const relatedPost=trip.overview?.relatedPostUrl?.startsWith("https://")?trip.overview.relatedPostUrl:undefined;
  const expectations=Boolean(trip.overview?.included.length||trip.overview?.excluded.length||trip.overview?.optional.length||trip.overview?.estimatedExtraCosts);
  const hasDetails=Boolean(trip.overview?.summary||relatedPost||expectations||trip.meeting||trip.groupOrigin||trip.timeZone);
  const sectionTabs=[
    {id:"journey" as const,label:"Journey",icon:<JourneyIcon size="5" color="currentColor"/>},
    ...(hasDetails?[{id:"details" as const,label:"Details",icon:<Info size={20}/>}]:[]),
    ...(visibleSections.transport&&plan?.sections.some(day=>day.transport.length)?[{id:"transport" as const,label:"Transport",icon:<TransportationIcon size="5" color="currentColor"/>}]:[]),
    ...(visibleSections.stay&&plan?.sections.some(day=>day.stays.length)?[{id:"stay" as const,label:"Stay",icon:<StayIcon size="5" color="currentColor"/>}]:[]),
    ...(visibleSections.tips&&plan?.sections.some(day=>day.activities.length||day.packingList.length||day.preTasks.length||day.dayTips?.length||day.items.some(item=>item.place?.tips))?[{id:"tips" as const,label:"Tips",icon:<TipsIcon size="5" color="currentColor"/>}]:[]),
  ];
  useEffect(()=>{if(plan&&selectedSection!=="journey"&&!sectionTabs.some(tab=>tab.id===selectedSection)){
    const next=new URLSearchParams(searchParams);next.delete("section");setSearchParams(next,{replace:true});
  }},[selectedSection,plan,hasDetails]);
  function select(values:{day?:string;section?:TripReaderSection}){
    const next=new URLSearchParams(searchParams);
    if(Object.prototype.hasOwnProperty.call(values,"day")){
      if(values.day===undefined||values.day==="overview")next.delete("day");else next.set("day",values.day);
    }
    if(Object.prototype.hasOwnProperty.call(values,"section")){
      if(values.section===undefined||values.section==="journey")next.delete("section");else next.set("section",values.section);
    }
    setSearchParams(next,{replace:true});
  }
  function viewDay(day:string){
    setMapOpen(false);
    select({day,section:"journey"});
    requestAnimationFrame(()=>dayRailRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  }
  const previewPoints=days.flatMap(day=>day.items.flatMap(item=>item.place?.geometry?[{id:day.id+":"+item.localId,...item.place.geometry.location}]:[]));
  return <section className="grid min-w-0 gap-4 sm:gap-6" aria-label="Itinerary">
    <h2 className="sr-only">Itinerary</h2>
    <ReaderMapPreview hidden={mapOpen} triggerRef={mapTrigger} points={previewPoints} label="Open trip map" onOpen={()=>setMapOpen(true)}/>
    <PublicJourneyNavigation>
      <PublicJourneySectionRail label="Trip sections" selected={selectedSection} onSelect={section=>select({section})} items={sectionTabs}/>
      <div className="flex min-w-0 items-start justify-center gap-2">
        {selectedSection!=="details"&&!!plan?.sections.length&&<nav aria-label="Trip itinerary days" className="min-w-0">
          <PublicJourneyDayRail selected={selectedDay} onSelect={day=>select({day})} scrollRef={dayRailRef}
            items={plan.sections.map(day=>({id:day.id,label:publicTripDayLabel(trip.startDate,day.displayOrder,locale)??(day.title||"Day "+(day.displayOrder+1))}))}/>
        </nav>}
        {(searchableStops.length>0||plan&&plan.nextOrder!==null)&&<PublicJourneyFindStop stops={searchableStops}
          more={plan&&plan.nextOrder!==null?()=>void more():undefined} loading={busy} error={error} onSelect={stop=>{
            focusStop(stop);select({day:stop.day,section:"journey"});
          }}/>}
      </div>
    </PublicJourneyNavigation>
    {selectedSection==="details"&&<PublicTripDetails trip={trip} expectations={expectations} relatedPost={relatedPost}/>}
    {selectedSection==="journey"&&selectedDay==="overview"&&<PublicJourneyOverview summary={trip.overview?.summary} relatedPost={relatedPost}/>}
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
    {selectedSection!=="details"&&<ol className="grid gap-7">{days.map(day=>{
      const names=new globalThis.Map(day.items.map(item=>[item.localId,item.place?.name??item.snapshot?.title??item.text]));
      const visibleVisits=day.items.filter(item=>item.kind==="place"&&item.place);
      const connectors=new globalThis.Map<string,{to:string;mode:string;distanceKm:number|null;estimatedMinutes:number|null}>();
      if(visibleSections.transport)for(let index=1;index<visibleVisits.length;index+=1){
        const from=visibleVisits[index-1],to=visibleVisits[index];
        const leg=day.transport.find(value=>value.fromLocalId===from.localId&&value.toLocalId===to.localId);
        if(leg)connectors.set(from.localId,{to:to.place!.name,mode:leg.mode,distanceKm:leg.distanceKm??null,estimatedMinutes:leg.estimatedMinutes});
      }
      const dayLabel="Day "+(day.displayOrder+1);
      const date=publicTripDayLabel(trip.startDate,day.displayOrder,locale);
      return <li key={day.id} className="min-w-0">
        <div className="mb-3">
          {(day.title||date)&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">{[day.title?dayLabel:undefined,date].filter(Boolean).join(" \u00b7 ")}</p>}
          <h3 className="break-words text-xl font-semibold sm:text-2xl">{day.title||dayLabel}</h3>
        </div>
        {day.description&&<p className="mt-2 whitespace-pre-wrap">{day.description}</p>}
        {selectedSection==="journey"&&!day.items.length&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">Nothing planned for this day yet.</p>}
        {selectedSection==="journey"&&<ol className="mt-3 grid gap-3">{day.items.map(item=>{
          const focusKey=day.id+":"+item.localId;
          const label=names.get(item.localId)??"";
          const tip=visibleSections.tips?item.place?.tips:undefined;
          const connector=connectors.get(item.localId);
          const content=<PublicJourneyStopContent name={label} time={item.timeLabel}
            photos={item.place?.photos?.map(({mediaId})=>mediaContentUrl(mediaId))}>
            {tip&&<span className="whitespace-pre-line break-words text-sm">{tip}</span>}
          </PublicJourneyStopContent>;
          const interactiveClass=readerStopCardClass+" "+readerStopActionClass;
          return <li key={item.localId} id={journeyVisitId(day.id,item.localId)}
            className="min-w-0 scroll-mt-[calc(var(--public-header-reserved-offset,0px)+9rem)]">
            {item.place
              ?<button type="button" ref={element=>{
                if(element)stopButtons.current.set(focusKey,element);else stopButtons.current.delete(focusKey);
              }} className={interactiveClass} aria-label={`View details for ${item.place.name}`}
                onClick={event=>openPlace(item.place!,focusKey,event.currentTarget)}>{content}</button>
              :item.path?<Link aria-label={label} className={interactiveClass} to={item.path}>{content}</Link>
              :<div className={readerStopCardClass}>{content}</div>}
            {item.scheduleConflict&&<p className="mt-1 text-sm text-[var(--category-muted,#9CA3AF)]">
              {item.scheduleConflict==="outside-trip"?"The hosted date falls outside this Trip.":"The hosted date is on a different itinerary day."}
            </p>}
            {connector&&item.place&&<p className="mt-2 flex flex-wrap items-center gap-2 px-2 text-xs text-[var(--category-muted,#9CA3AF)]"
              aria-label={`Transport from ${item.place.name} to ${connector.to}`}>
              <span aria-hidden="true"><TransportationIcon size="4" color="currentColor"/></span>
              <span>{[`To ${connector.to}`,connector.mode,connector.distanceKm!==null?`${connector.distanceKm} km`:undefined,
                connector.estimatedMinutes!==null?`${connector.estimatedMinutes} min`:undefined].filter(Boolean).join(" \u00b7 ")}</span>
            </p>}
          </li>;
        })}</ol>}
        {selectedSection==="transport"&&visibleSections.transport&&day.transport.length>0&&<ul aria-label="Transport">{day.transport.map(leg=><li key={leg.fromLocalId+":"+leg.toLocalId}>
          {names.get(leg.fromLocalId)} → {names.get(leg.toLocalId)} · {leg.mode}{leg.estimatedMinutes!==null&&" · "+leg.estimatedMinutes+" min"}
        </li>)}</ul>}
        {selectedSection==="stay"&&visibleSections.stay&&day.stays.length>0&&<div className="mt-2"><h3 className="font-medium">Stay</h3><ul>{day.stays.map((stay,index)=><li key={index}>
          {stay.name}{stay.checkoutDay!==undefined&&<span> · Check out Day {stay.checkoutDay}</span>}
        </li>)}</ul></div>}
        {selectedSection==="tips"&&visibleSections.tips&&Boolean(day.dayTips?.length)&&<div className="mt-2">
          <h3 className="font-medium">Day tips</h3>
          <ul className="grid gap-2">{day.dayTips?.map((tip,index)=><li key={index}>
            <p className="font-medium">{tip.title}</p>
            {tip.scope&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">{tip.scope}</p>}
            <p className="whitespace-pre-wrap">{tip.advice}</p>
          </li>)}</ul>
        </div>}
        {selectedSection==="tips"&&visibleSections.tips&&([
          ["Activities",day.activities.map(activity=>activity.name)],
          ["Packing list",day.packingList],["Before the Trip",day.preTasks],
          ["Place tips",day.items.flatMap(item=>item.place?.tips?[item.place.tips]:[])],
        ] as const).map(([label,values])=>values.length>0&&<div key={label} className="mt-2">
          <h3 className="font-medium">{label}</h3><ul>{values.map((value,index)=><li key={index}>{value}</li>)}</ul>
        </div>)}
      </li>;
    })}</ol>}
    {selectedSection!=="details"&&plan&&plan.nextOrder!==null&&<button className="justify-self-start underline" type="button" disabled={busy} onClick={()=>void more()}>Load more days</button>}
    {mapOpen&&createPortal(<div style={theme??undefined}>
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
            onClick={event=>{
              const visitId=day.id+":"+item.localId;
              const target=event.domEvent?.target;
              const opener=target instanceof Element?target.closest<HTMLElement>("button,[role=button],[tabindex]"):null;
              openPlace(item.place!,visitId,opener??mapStopButtons.current.get(visitId));
            }} />)}
        </GoogleMap></GoogleMapsProvider>}
        {!mapsReady&&<p role="status">Map unavailable. Mapped stops are listed below.</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {days.flatMap(day=>day.items.filter(item=>item.place?.geometry).map(item=><li key={day.id+":"+item.localId} className="rounded-xl border border-dashboard p-3">
            <h3 className="font-medium">{item.place!.name}</h3>
            <p className="text-sm text-dashboard-muted">{day.title||"Day "+(day.displayOrder+1)} · {item.place!.geometry!.location.lat}, {item.place!.geometry!.location.lng}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className="min-h-11 underline" ref={button=>{
                const visitId=day.id+":"+item.localId;
                if(button)mapStopButtons.current.set(visitId,button);else mapStopButtons.current.delete(visitId);
              }} onClick={event=>openPlace(item.place!,day.id+":"+item.localId,event.currentTarget)}>View details</button>
              <button type="button" className="min-h-11 underline" onClick={()=>viewDay(day.id)}>View day</button>
            </div>
          </li>))}
        </ul>
      </DialogPanel>
    </div>,document.body)}
    {selectedPlace&&createPortal(<div style={theme??undefined}>
      <div className="fixed inset-0 bg-black md:bg-opacity-40 md:backdrop-blur-md z-[160]" />
      {selectedPlace.placeId
       ?<div className="fixed md:max-w-4xl md:mx-auto inset-x-0 bottom-0 top-0 z-[161] overflow-x-hidden">
         <GooglePlaceModal place={{place_id:selectedPlace.placeId,name:selectedPlace.name,geometry:selectedPlace.geometry,
           photos:selectedPlace.photos?.map(({mediaId})=>({url:mediaContentUrl(mediaId)}))}}
           isOpen onClose={closePlace} />
        </div>
       :<DialogPanel ariaLabel={selectedPlace.name} onClose={closePlace} className="fixed inset-x-0 bottom-0 top-20 z-[161] mx-auto max-w-2xl overflow-y-auto rounded-t-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-panel,#111827)] p-5 text-[var(--category-text,#F9FAFB)] md:top-16 md:rounded-2xl">
         <button type="button" className="mb-4 min-h-11 underline" onClick={closePlace}>Close place</button>
         <h2 className="text-xl font-semibold">{selectedPlace.name}</h2>
         {!!selectedPlace.photos?.length&&<div className="mt-3 overflow-hidden rounded-lg">
           <PublicJourneyStopPhoto name={selectedPlace.name} photos={selectedPlace.photos.map(({mediaId})=>mediaContentUrl(mediaId))}/>
         </div>}
         {selectedPlace.tips&&<p className="mt-3 whitespace-pre-wrap">{selectedPlace.tips}</p>}
         {selectedPlace.geometry&&<a className="mt-4 inline-block underline" target="_blank" rel="noreferrer"
           href={'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(selectedPlace.geometry.location.lat+','+selectedPlace.geometry.location.lng)}>Open in Google Maps</a>}
        </DialogPanel>}
    </div>,document.body)}
  </section>;
}

function PublicTripDetails({trip,expectations,relatedPost}:{trip:TripSummary;expectations:boolean;relatedPost?:string}){
  return <section aria-label="Trip details" className="grid min-w-0 gap-3">
    {(trip.overview?.summary||relatedPost)&&<section aria-label="Trip summary" className={readerDetailsCardClass}>
      <h2 className="text-lg font-semibold">Trip summary</h2>
      {trip.overview?.summary&&<p className="mt-2 max-w-prose whitespace-pre-wrap break-words">{trip.overview.summary}</p>}
      {relatedPost&&<a className="inline-flex min-h-11 items-center underline" href={relatedPost}
        target="_blank" rel="noreferrer">Related post</a>}
    </section>}
    {(trip.groupOrigin||trip.timeZone)&&<section aria-label="Departure" className={readerDetailsCardClass}>
      <h2 className="text-lg font-semibold">Departure</h2>
      {trip.groupOrigin&&<p className="mt-2 break-words">Group departure from {trip.groupOrigin}</p>}
      {trip.startsAt&&trip.timeZone&&<ScheduledStart instant={trip.startsAt} eventZone={trip.timeZone} offset={trip.departureOffset??undefined}/>}
      {!trip.startsAt&&trip.timeZone&&<p className="mt-2">{trip.timeZone}</p>}
    </section>}
    {trip.meeting&&<section aria-label="Meeting details" className={readerDetailsCardClass}>
      <h2 className="text-lg font-semibold">Meeting details</h2>
      <p className="mt-2 break-words">{trip.meeting.generalArea||"Meeting point to be announced"}</p>
      {trip.meeting.placeName&&<p className="mt-2 break-words">{trip.meeting.placeName}</p>}
      {trip.meeting.latitude!==null&&trip.meeting.longitude!==null&&<a className="inline-flex min-h-11 items-center underline"
        target="_blank" rel="noreferrer" href={"https://www.google.com/maps/search/?api=1&query="+
          encodeURIComponent(trip.meeting.latitude+","+trip.meeting.longitude)}>Open meeting point map</a>}
      {trip.meeting.instructions&&<p className="mt-2 whitespace-pre-wrap break-words">{trip.meeting.instructions}</p>}
    </section>}
    {expectations&&trip.overview&&<section aria-label="Trip expectations" className={readerDetailsCardClass}>
      <h2 className="text-lg font-semibold">What to expect</h2>
      <div className="mt-3 grid gap-4 sm:grid-cols-3">
        {(["included","excluded","optional"] as const).map(key=>trip.overview?.[key].length?<article key={key} className="min-w-0">
          <h3 className="font-semibold capitalize">{key}</h3>
          <ul className="mt-1 list-disc break-words pl-5">{trip.overview[key].map((item,index)=><li key={index}>{item}</li>)}</ul>
        </article>:null)}
      </div>
      {trip.overview.estimatedExtraCosts&&<div className="mt-3 min-w-0">
        <h3 className="font-semibold">Estimated extra costs</h3>
        <p className="mt-1 whitespace-pre-wrap break-words">{trip.overview.estimatedExtraCosts}</p>
      </div>}
    </section>}
  </section>;
}

function PublicTrip(){
  useSessionBootstrap();
  const {i18n}=useTranslation();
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
  const locale=i18n?.resolvedLanguage;
  const departureRange=publicTripDepartureRange(trip.startDate,trip.endDate,locale);
  const destinations=publicJourneyDestinations(trip.destinationLabels??[]);
  const duration=publicJourneyDuration(trip.durationDays);
  const resume=location.state?.participation as ParticipationContinuation|undefined;
  const open=trip.openForParticipation;
  return <main className={readerArticleClass+" pt-4 pb-28"} style={readerArticleStyle}>
    <PublicJourneyCover kind="Trip" title={trip.title} date={departureRange??"Dates to be decided"}
      metadata={[destinations.join("\u0020\u2192\u0020"),duration].filter(Boolean).join(" \u00b7 ")}
      image={trip.coverMediaId?<TripCoverImage mediaId={trip.coverMediaId} fill/>:undefined}
      hosts={<PublicJourneyHost handle={trip.handle} hosts={trip.hosts}/>}
      notice={trip.cancelled?<p role="status">This trip was cancelled.</p>
        :trip.endedEarly?<p role="status">This trip ended early. Confirmed places and trip history are retained.</p>
        :trip.completed?<p role="status">This Trip is complete.</p>:undefined}
      actions={<>
        {trip.published&&trip.audience==="public"&&<PublicJourneyShare label="Share Trip" url={createCanonicalUrl(location.pathname)}/>}
        {trip.startsAt&&!trip.cancelled&&!trip.endedEarly&&!trip.completed&&<div
          className="min-w-0 break-words rounded-xl bg-slate-950/85 text-left text-white [&:has(button)]:p-1 [&:has(p)]:p-2">
          <ParticipationPanel trip targetId={trip.targetId}
            publicAction={open&&trip.mode!=="view"?(trip.mode==="instant"?"join":"request"):undefined}
            tripReturn={{returnTo:location.pathname+location.search,scheduleRevision:trip.revision,resume}}/>
        </div>}
      </>}
    />
    <PublicItinerary key={trip.targetId} trip={trip} locale={locale}/>
  </main>;
}

export default withGoogleMapsProvider(PublicTrip);
