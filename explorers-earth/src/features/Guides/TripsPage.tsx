import {guideReadableBlocksSchema,normalizeTimeLabel,type GuideDayPlace,type GuidePlanSection,type GuideTimeLabel} from "../../../../tunes/shared/explorersGuideContract";
import {GuidePracticalDay} from "./GuideEditor/PlanDetails";
import {useGooglePlaceResults} from "./GuideEditor/GooglePlaceResults";
import {SharePanel} from "../Phase1/SharePanel";
import {Roster} from "../Participation/Roster";
import type {TripSummary} from "./PublicTrip";
import {ScheduledStart} from "../shared/ScheduledStart";
import {publicTripDepartureRange} from "../shared/publicJourneyCoverMetadata";
import {moveWorkspaceTabFocus} from "../shared/workspaceTabKeys";
import {useEffect,useMemo,useRef,useState} from "react";
import {GripVertical,PencilLine,Plus} from "lucide-react";
import {TripItineraryRow,tripEntryTitle} from "./TripItineraryRow";
import {Link,useLocation,useNavigate,useParams,useSearchParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {explorersApiClient} from "../../lib/explorersApiClient";

import {tripDateConflict,tripEndFromDayCount,type TripHostedDate,type PublicTripRelatedList,type TripRelatedListBinding} from "../../../../tunes/shared/phase1/trips";
import {browserTimeZone,tripTimeZoneOptions} from "./tripTimeZones";
import {GuideTripDashboardActions} from "./GuideTripDashboardActions";
import TripListingCards,{type OwnedTripCard,type OwnedTripPick} from "./TripListingCards";
import {useCategoryNavigation} from "../navigation/CategoryNavigationProvider";
import {NavigationStatus} from "../navigation/NavigationStatus";
import TripOwnerMap,{type TripMapStop} from "./TripOwnerMap";
import {emptyTripOverview,emptyTripMeeting,tripOverviewSchema,type TripOverview,type TripMeeting,type TripReceipt} from "../../../../tunes/shared/phase1/trips";
import {previewTripDayOrder,tripDayOrderRequest,type TripDayReorderAction} from "./tripDayOrder";
import TripManualPlaceForm from "./TripManualPlaceForm";
import TripMeetingPlacePicker from "./TripMeetingPlacePicker";
import TripPublicShare from "./TripPublicShare";
import TripCoverImage from "./TripCoverImage";
import TripCoverEditor from "./TripCoverEditor";
import {TripDetailsEditor} from "./TripDetailsEditor";
import {PublicJourneyHost} from "../shared/PublicJourneyHost";
import TripRelatedListsEditor from "./TripRelatedListsEditor";
import TripLifecycleControls from "./TripLifecycleControls";
import GuideTripWorkspaceCover from "./GuideTripWorkspaceCover";
import {TripCard,TripEditorDialog,TripField,dayHeader,tripAction,tripCoverAction,tripField,tripPanel,workspaceLine} from "./TripWorkspacePresentation";
import DashboardPageContainer from "../../components/layout/DashboardPageContainer";
import {tripCreationReturn,tripListingPath as path} from "./TripCreateLink";

export const tripsEnabled=()=>import.meta.env.VITE_PHASE1_TRIPS==="true";
type TripPlan={tripId:string;targetId:string;canManage:boolean;title:string;sectionCount:number;nextOrder:number|null;tripRevision:number;collectionRevision:number;startDate:string|null;endDate:string|null;groupOrigin?:string|null;
  publicSections:{transport:boolean;stay:boolean;tips:boolean};
  relatedLists?:PublicTripRelatedList[];relatedListBindings?:TripRelatedListBinding[];
  overview?:TripOverview;
  stayDays?:{id:string;displayOrder:number;title:string}[];
  sourceCredit?:{title:string;author:string;slug:string;handle:string}|null;
  hostedDates?: (TripHostedDate & {sectionId:string;localId:string})[];
  timeZone:string|null;startsAt?:string|null;departureOffset?:string|null;departureTime?:string|null;sections:{id:string;displayOrder:number;title:string;description:string|null;blocks:GuidePlanSection["blocks"]}[]};
type TripDayReorderSelection={dayId:string;action:TripDayReorderAction|"duplicate";destinationId?:string};
type OwnerTripSummary=TripSummary&{guestCounts?:{confirmed:number;pending:number}|null};
const tripDayDragType="application/x-explorers-trip-day";
const participationLabels={view:"View only",instant:"Join",request:"Request to join"};
const tripPlanPanels={itinerary:"Itinerary",stay:"Stay",transport:"Transport",budget:"Budget",tips:"Tips",checklists:"Checklists"};
type TripPlanPanel=keyof typeof tripPlanPanels;
const tripDayDate=new Intl.DateTimeFormat(undefined,{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"});
const tripPlanAddAction="inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
const tripDayOption="min-h-11 rounded-lg px-2 py-1 text-left text-sm hover:bg-[var(--dash-search-bg)] focus-visible:outline-2 disabled:opacity-50";
const tripStayOrderError="Choose or clear the affected checkout in Stay before changing the itinerary days.";

function TripTimeZoneField({label,value,onChange,searchable=false,disabled=false}:{
  label:string;value:string;onChange:(value:string)=>void;searchable?:boolean;disabled?:boolean;
}){
  const [search,setSearch]=useState("");
  const needle=search.trim().toLowerCase();
  const options=tripTimeZoneOptions(value).filter(zone=>zone===value||zone.replace(/_/g," ").toLowerCase().includes(needle));
  return <div className="grid min-w-0 gap-2">
    {searchable&&<label className="grid gap-1 text-sm">Find a time zone
      <input type="search" className={tripField} value={search} disabled={disabled} onChange={event=>setSearch(event.currentTarget.value)} placeholder="City or region"/>
    </label>}
    <label className="grid gap-1 text-sm">{label}
      <select aria-label={label} className={tripField} value={value} required disabled={disabled} onChange={event=>{onChange(event.currentTarget.value);setSearch("");}}>
        {options.map(zone=><option key={zone} value={zone}>{zone}</option>)}
      </select>
    </label>
    {needle&&!options.some(zone=>zone.replace(/_/g," ").toLowerCase().includes(needle))&&<p role="status" className="text-sm text-dashboard-muted">No matching time zones.</p>}
  </div>;
}

function tripScheduleValue(trip:TripPlan){
  return trip.startDate&&trip.endDate&&trip.timeZone?{
    startDate:trip.startDate,endDate:trip.endDate,timeZone:trip.timeZone,
    ...(trip.departureTime&&{departure:{date:trip.startDate,time:trip.departureTime,zone:trip.timeZone,offset:trip.departureOffset??undefined}}),
  }:null;
}

function tripVisibilityLabel(summary:TripSummary){
  if(!summary.published)return summary.audience==="invited"?"Draft · Invited editors":"Draft · Only me";
  if(summary.audience==="public")return summary.publiclyVisible===false?"Public link unavailable":"Public";
  return summary.audience==="link"?"Anyone with the link":"Invited people";
}

export default function TripsPage(){
  const navigation=useCategoryNavigation();
  const {tripId}=useParams();
  const [query,setQuery]=useSearchParams();
  const {t,i18n}=useTranslation();
  const navigate=useNavigate();
  const location=useLocation();
  const categoryVisible=navigation.snapshot?.visibility.public_trips==="Yes";
  const linkedGuideId=query.get("guide");
  const publicGuideId=query.get("source");
  const [guideSource,setGuideSource]=useState<{id:string;title:string;dayCount:number;expectedRevision:number;expectedLegacyRevision:number}>();
  const [sourceReload,setSourceReload]=useState(0);
  const [selectedGuideId,setSelectedGuideId]=useState("");
  const guideId=publicGuideId??linkedGuideId??selectedGuideId;
  const [guideChoices,setGuideChoices]=useState<{id:string;title:string}[]>([]);
  const [guideListFailed,setGuideListFailed]=useState(false);
  const [showGuidePicker,setShowGuidePicker]=useState(false);
  const [showSavedPicker,setShowSavedPicker]=useState(false);
  const [savedChoices,setSavedChoices]=useState<{targetId:string;title:string;detail:string}[]>([]);
  const [savedOffset,setSavedOffset]=useState<number|null>(null);
  const [savedLoaded,setSavedLoaded]=useState(false);
  const [loadingSaved,setLoadingSaved]=useState(false);
  const [savedPageFailed,setSavedPageFailed]=useState(false);
  const [savedSelection,setSavedSelection]=useState<string[]>([]);
  const [sourceFailed,setSourceFailed]=useState(false);
  const [title,setTitle]=useState("");
  const [start,setStart]=useState("");
  const [end,setEnd]=useState("");
  const [zone,setZone]=useState(browserTimeZone);
  const [creationTime,setCreationTime]=useState("");
  const [creationOffset,setCreationOffset]=useState("");
  const [creationGroupOrigin,setCreationGroupOrigin]=useState("");
  const [invalidCreation,setInvalidCreation]=useState(false);
  const [plan,setPlan]=useState<TripPlan>();
  const [detailsFor,setDetailsFor]=useState<string>();
  const [planPanel,setPlanPanel]=useState<TripPlanPanel>("itinerary");
  const [addingToDay,setAddingToDay]=useState<string>();
  const [dayReorder,setDayReorder]=useState<(TripDayReorderSelection&{planKey:string;closeOptions?:()=>void})>();
  const [dayRemoval,setDayRemoval]=useState<{planKey:string;dayId:string;label:string}>();
  const [dayRemovalError,setDayRemovalError]=useState("");
  const [dragTarget,setDragTarget]=useState<string>();
  const draggedDay=useRef<{dayId:string;planKey:string}|undefined>(undefined);
  const planKey=plan?plan.tripId+":"+plan.tripRevision+":"+plan.collectionRevision:"";
  const [loadedSummary,setOwnerSummary]=useState<OwnerTripSummary>();
  const guestCountRequest=useRef(0);
  const ownerSummary=loadedSummary?.targetId===plan?.targetId?loadedSummary:undefined;
  const [mapVisitedFor,setMapVisitedFor]=useState<string>();
  const tripMapStops=useMemo(()=>plan?.sections.flatMap((day,index)=>day.blocks.items.flatMap(item=>item.kind==="place"&&item.place.geometry?
    [{dayId:day.id,dayTitle:day.title,dayOrder:day.displayOrder??index,localId:item.localId,name:item.place.name,
      lat:item.place.geometry.location.lat,lng:item.place.geometry.location.lng,tips:item.place.tips} satisfies TripMapStop]:[]))??[],[plan?.sections]);
  const stayOptions=useMemo(()=>plan?.stayDays?.map(day=>({
    id:day.id,label:["Day "+(day.displayOrder+1),day.title].filter(Boolean).join(" · "),
  })),[plan?.stayDays]);
  const requestedTab=query.get("tab");
  const workspaceTab=(requestedTab==="plan"||requestedTab==="map"||requestedTab==="share"||requestedTab==="manage"||requestedTab==="guests"?requestedTab:"trip") as "trip"|"plan"|"map"|"share"|"manage"|"guests";
  useEffect(()=>{if(workspaceTab==="map")setMapVisitedFor(tripId);},[workspaceTab,tripId]);
  const selectWorkspaceTab=(tab:typeof workspaceTab)=>{const next=new URLSearchParams(query);next.set("tab",tab);setQuery(next,{replace:true});};
  const stopToFocus=query.get("stop");
  const dayToFocus=query.get("stopDay");
  useEffect(()=>{
    if(workspaceTab!=="plan"||planPanel!=="itinerary"||!stopToFocus||!dayToFocus)return;
    const frame=requestAnimationFrame(()=>{
      const target=document.getElementById("trip-stop-"+dayToFocus+"-"+stopToFocus);
      let details=target?.closest("details");
      while(details){details.open=true;details=details.parentElement?.closest("details")??null;}
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"center",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[workspaceTab,planPanel,stopToFocus,dayToFocus,plan?.sections.length]);
  const [items,setItems]=useState<OwnedTripCard[]>([]);
  const [topPicks,setTopPicks]=useState<OwnedTripPick[]>([]);
  const [listLoading,setListLoading]=useState(!tripId);
  const listLoaded=useRef(false);
  const [listFailed,setListFailed]=useState(false);
  const [listReload,setListReload]=useState(0);
  const [listRefreshing,setListRefreshing]=useState(false);
  const reloadListing=()=>{setListRefreshing(true);setListReload(value=>value+1);};
  const createOpen=!tripId&&(query.get("new")==="1"||!!linkedGuideId||!!publicGuideId);
  const [busy,setBusy]=useState(false);
  const [loadingDays,setLoadingDays]=useState(false);
  const [dayNotice,setDayNotice]=useState<"error"|"changed">();
  const exportAttempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  const [failed,setFailed]=useState(false);
  const attempt=useRef<{payload:unknown;key:string;form:string}|undefined>(undefined);

  useEffect(()=>{
    let current=true;
    setPlan(undefined);
    setOwnerSummary(undefined);
    setFailed(false);
    if(!tripId){setListLoading(!listLoaded.current);setListFailed(false);}
    request(tripId?"trips/"+encodeURIComponent(tripId)+"/plan":"trips").then(data=>{
      if(current){
        if(tripId)setPlan(data);
        else {listLoaded.current=true;setItems(data.items);setTopPicks(data.topPicks??[]);setListLoading(false);setListRefreshing(false);}
      }
    },()=>{if(current){if(tripId)setFailed(true);else {setListLoading(false);setListRefreshing(false);setListFailed(true);}}});
    return ()=>{current=false;};
  },[tripId,listReload]);


  useEffect(()=>{
    if(!tripId||!plan){setOwnerSummary(undefined);return;}
    let current=true;
    request("trips/targets/"+plan.targetId).then(value=>{if(current)setOwnerSummary(value);},()=>{if(current)setOwnerSummary(undefined);});
    return ()=>{current=false;};
  },[tripId,plan?.targetId,plan?.tripRevision]);

  useEffect(()=>{
    if(!showGuidePicker||linkedGuideId||publicGuideId||tripId)return;
    const controller=new AbortController();
    setGuideListFailed(false);
    explorersApiClient.getAllMyCollections({category:"guides",status:"active",limit:50},controller.signal)
      .then(result=>{
        if(controller.signal.aborted)return;
        setGuideChoices(result.items.filter(guide=>!guide.isSample));
      },()=>{if(!controller.signal.aborted)setGuideListFailed(true);});
    return ()=>controller.abort();
  },[showGuidePicker,linkedGuideId,publicGuideId,tripId]);

  useEffect(()=>{
    if(tripId||!guideId)return;
    let current=true;
    setGuideSource(undefined);
    setSourceFailed(false);
    request("trips/sources/"+encodeURIComponent(guideId)).then(data=>{
      if(current)setGuideSource({...data,id:guideId});
    },()=>{if(current)setSourceFailed(true);});
    return ()=>{current=false;};
  },[guideId,tripId,sourceReload]);

  useEffect(()=>{
    if(tripId||!showSavedPicker)return;
    let current=true;
    setSourceFailed(false);
    setSavedChoices([]);
    setSavedSelection([]);
    setSavedOffset(null);
    setSavedLoaded(false);
    setSavedPageFailed(false);
    request("trips/sources/saved").then(data=>{
      if(!current)return;
      setSavedChoices(data.items);
      setSavedOffset(data.nextOffset);
      setSavedLoaded(true);
    },()=>{if(current)setSourceFailed(true);});
    return ()=>{current=false;};
  },[showSavedPicker,tripId,sourceReload]);

  const selectedGuide=guideSource?.id===guideId?guideSource:undefined;
  const sourceReady=guideId?!!selectedGuide:!showGuidePicker&&(!showSavedPicker||savedSelection.length>0);
  const inferredEnd=start&&!end&&sourceReady?tripEndFromDayCount(start,selectedGuide?.dayCount??1):null;
  const invalidEnd=!!start&&!!end&&end<start;

  async function moreSaved(){
    if(savedOffset===null||loadingSaved)return;
    setLoadingSaved(true);
    setSavedPageFailed(false);
    try{
      const data=await request("trips/sources/saved?offset="+savedOffset);
      setSavedChoices(current=>{
        const known=new Set(current.map(choice=>choice.targetId));
        return [...current,...data.items.filter((choice:{targetId:string})=>!known.has(choice.targetId))];
      });
      setSavedOffset(data.nextOffset);
    }catch{
      setSavedPageFailed(true);
    }finally{
      setLoadingSaved(false);
    }
  }

  async function create(){
    if(busy||!title.trim()||!sourceReady||invalidEnd||start&&!end&&!inferredEnd)return;
    setBusy(true);
    setFailed(false);
    setInvalidCreation(false);
    try {
      const source=selectedGuide?{kind:"guide",guideId:selectedGuide.id,expectedRevision:selectedGuide.expectedRevision,
        expectedLegacyRevision:selectedGuide.expectedLegacyRevision}
        :showSavedPicker?{kind:"saved",targetIds:savedSelection}:{kind:"blank"};
      const timeZone=zone.trim();
      const groupOrigin=creationGroupOrigin.trim();
      const payload={title:title.trim(),source,...(start&&{startDate:start,timeZone,...(end&&{endDate:end}),
        ...(creationTime&&{departure:{date:start,time:creationTime,zone:timeZone,offset:creationOffset.trim()||undefined}}),
        ...(groupOrigin&&{groupOrigin})})};
      const form=JSON.stringify(payload);
      if(attempt.current?.form!==form){
        attempt.current={payload,key:crypto.randomUUID(),form};
      }
      const result=await request("trips",attempt.current.payload,undefined,"POST",attempt.current.key);
      navigate(path+"/"+result.tripId);
    }catch(error){
      const status=(error as {status?:number}).status;
      if(status===409||status===404){
        attempt.current=undefined;
        if(guideId||showSavedPicker)setSourceReload(value=>value+1);
      }
      if(status===422)setInvalidCreation(true);
      else setFailed(true);
    }finally{setBusy(false);}
  }

  async function loadDays(trip:TripPlan){
    if(loadingDays||trip.nextOrder===null)return;
    setLoadingDays(true);
    setDayNotice(undefined);
    const query=new URLSearchParams({
      afterOrder:String(trip.nextOrder),tripRevision:String(trip.tripRevision),collectionRevision:String(trip.collectionRevision),
    });
    try{
      const next:TripPlan=await request("trips/"+trip.tripId+"/plan?"+query);
      setPlan(current=>current?.tripId===trip.tripId&&current.tripRevision===trip.tripRevision&&
        current.collectionRevision===trip.collectionRevision&&current.nextOrder===trip.nextOrder
        ?{...current,nextOrder:next.nextOrder,hostedDates:[...(current.hostedDates??[]),...(next.hostedDates??[])],
          relatedLists:next.relatedLists,relatedListBindings:next.relatedListBindings,
          sections:[...current.sections,...next.sections]}:current);
    }catch(error){
      if((error as {status?:number}).status===409){
        try{
          const fresh:TripPlan=await request("trips/"+trip.tripId+"/plan");
          setPlan(current=>current?.tripId===fresh.tripId?fresh:current);
          setDayNotice("changed");
        }catch{
          setDayNotice("error");
        }
      }else setDayNotice("error");
    }finally{
      setLoadingDays(false);
    }
  }

  async function changeDay(trip:TripPlan,dayId:string,change:"add"|"up"|"remove"){
    if(busy)return false;
    setBusy(true);
    setFailed(false);
    setDayRemovalError("");
    const path="trips/"+trip.tripId;
    try{
      await request(path+"/days/"+dayId+"/order",tripDayOrderRequest(trip,change));
      setPlan(await request(path+"/plan"));
      return true;
    }catch(error){
      if(change==="remove")setDayRemovalError((error as {status?:number}).status===422
        ?tripStayOrderError:"Couldn’t remove this day. Refresh the Trip before trying again.");
      else setFailed(true);
      return false;
    }finally{
      setBusy(false);
    }
  }

  async function exportGuide(trip:TripPlan){
    if(busy)return;
    setBusy(true);
    setFailed(false);
    const input={sourceKind:"trip",sourceId:trip.tripId,revision:trip.tripRevision,planRevision:trip.collectionRevision};
    const fingerprint=JSON.stringify(input);
    if(exportAttempt.current?.fingerprint!==fingerprint)exportAttempt.current={fingerprint,key:crypto.randomUUID()};
    try{
      const {draftId}=await request("copies",input,undefined,"POST",exportAttempt.current.key);
      navigate("/recommendations/guides/"+draftId);
    }catch{
      setFailed(true);
    }finally{
      setBusy(false);
    }
  }

  const closeCreation=()=>{
    if(busy)return;
    setTitle("");setStart("");setEnd("");setZone(browserTimeZone());setSelectedGuideId("");
    setCreationTime("");setCreationOffset("");setCreationGroupOrigin("");setInvalidCreation(false);
    setShowGuidePicker(false);setShowSavedPicker(false);setSavedSelection([]);setFailed(false);setSourceFailed(false);
    attempt.current=undefined;
    const returnTo=tripCreationReturn(location.state);
    navigate(returnTo.path,{replace:true,state:returnTo.state});
  };

  if(!tripsEnabled())return null;
  const archived=ownerSummary?.archived===true;
  const outcome=ownerSummary?.cancelled||ownerSummary?.endedEarly||ownerSummary?.completed;
  const restoredDraft=ownerSummary?.restored&&ownerSummary.audience==="private"&&!ownerSummary.published;
  const editableSummary=!archived&&(!outcome||restoredDraft);
  const readOnlyPlan=archived||Boolean(ownerSummary?.restored&&outcome);
  const destinations=ownerSummary?.destinationLabels??[];
  const overview=ownerSummary?.overview??emptyTripOverview;
  const meeting=ownerSummary?.meeting??emptyTripMeeting;
  const dateCount=plan?.startDate&&plan.endDate?(Date.parse(plan.endDate)-Date.parse(plan.startDate))/86400000+1:undefined;
  const hasScheduleConflict=plan?.hostedDates?.some(session=>tripDateConflict(plan,session));
  const dates=publicTripDepartureRange(plan?.startDate,plan?.endDate,i18n?.resolvedLanguage);
  const syncWorkspace=async(targetId:string,id:string)=>{
    const [freshPlan,freshSummary]=await Promise.all([request("trips/"+id+"/plan"),request("trips/targets/"+targetId)]);
    setPlan(current=>current?.tripId===id&&current.tripRevision<=freshPlan.tripRevision&&
      current.collectionRevision<=freshPlan.collectionRevision?freshPlan:current);
    setOwnerSummary(current=>!current||current.targetId===targetId&&current.revision<=freshSummary.revision&&
      current.accessRevision<=freshSummary.accessRevision?freshSummary:current);
    return {freshPlan:freshPlan as TripPlan,freshSummary:freshSummary as TripSummary};
  };
  async function refreshGuestCounts(targetId:string){
    const generation=++guestCountRequest.current;
    const refreshCounts=(fresh?:OwnerTripSummary)=>{
      setOwnerSummary(current=>{
        if(generation!==guestCountRequest.current||current?.targetId!==targetId||
          (fresh&&(!fresh.owner||fresh.targetId!==targetId||
            current.revision>fresh.revision||current.accessRevision>fresh.accessRevision)))return current;
        return {...current,guestCounts:fresh?.guestCounts};
      });
    };
    try{refreshCounts(await request("trips/targets/"+targetId));}
    catch{refreshCounts();}
  }
  function applyDetailsUpdate(receipt:TripReceipt,detail:Partial<Pick<TripSummary,"title"|"overview"|"destinationLabels">>){
    setPlan(current=>current?.tripId===receipt.tripId&&current.tripRevision<=receipt.tripRevision&&
      current.collectionRevision<=receipt.collectionRevision
      ?{...current,title:detail.title??current.title,overview:detail.overview??current.overview,
        tripRevision:receipt.tripRevision,collectionRevision:receipt.collectionRevision}:current);
    setOwnerSummary(current=>current?.targetId===receipt.targetId&&current.revision<=receipt.tripRevision
      ?{...current,...detail,revision:receipt.tripRevision}:current);
  }
  const content=<>
    {tripId&&<Link to="/recommendations/guides" className={tripAction}>{t("trips.back","Guides and Trips")}</Link>}
    {!tripId&&import.meta.env.VITE_PHASE1_TRIPS==="true"&&<>
      <NavigationStatus navigation={navigation}/>
      <GuideTripDashboardActions active="trips" visibility={categoryVisible?"public":"hidden"}
        busy={navigation.busy||!navigation.authority}
        onVisibility={next=>{const origin=navigation.authority;if(origin&&!navigation.busy)void navigation.request({category:"public_trips",action:next==="public"?"publish":"unpublish"},origin);}}
        onNewGuide={()=>navigate("/recommendations/guides?new=1")}/>
    </>}
    {failed&&tripId&&<p role="alert">{t("trips.unavailable","Couldn’t load or save this trip. Check access and try again.")}</p>}
    {tripId ? plan ? <>
      <GuideTripWorkspaceCover title={plan.title}
        metadata={[destinations.join(" → "),dates??"Dates to be decided"].filter(Boolean).join(" · ")}
        media={<TripCoverImage mediaId={ownerSummary?.coverMediaId} fill/>}
        status={archived?<span role="status" className="inline-flex rounded-full border border-white/40 bg-[#131f31]/95 px-3 py-1 text-xs font-semibold">Archived Trip</span>:undefined}
        byline={ownerSummary?.owner?<PublicJourneyHost hosts={ownerSummary.hosts}/>:undefined}
        actions={ownerSummary?.owner&&<>
          {!archived&&!outcome&&<TripCoverEditor
            key={plan.tripId} tripId={plan.tripId} tripRevision={plan.tripRevision} collectionRevision={plan.collectionRevision}
            coverMediaId={ownerSummary.coverMediaId} restoresSourceCoverOnRemove={ownerSummary.restoresSourceCoverOnRemove}
            onSaved={summary=>{
              setOwnerSummary(current=>current?.targetId===summary.targetId&&current.revision<=summary.revision?summary:current);
              setPlan(current=>current?.targetId===summary.targetId&&current.tripRevision<summary.revision
                ?{...current,tripRevision:summary.revision}:current);
            }}/>}
          {editableSummary&&<button type="button" className={tripCoverAction} onClick={()=>setDetailsFor(plan.tripId)}>Edit Trip details</button>}
          {!archived&&<TripWorkspaceVisibility summary={ownerSummary}
            onChanged={()=>void syncWorkspace(plan.targetId,plan.tripId).catch(()=>setFailed(true))}/>}
        </>}
      />
      {ownerSummary?.owner&&editableSummary&&detailsFor===plan.tripId&&<TripDetailsEditor
        key={plan.tripId} tripId={plan.tripId}
        current={{title:plan.title,overview,destinations,schedule:tripScheduleValue(plan),
          tripRevision:plan.tripRevision,collectionRevision:plan.collectionRevision}}
        canEditDestinations={!outcome} onClose={()=>setDetailsFor(undefined)}
        reload={async()=>{
          const {freshPlan,freshSummary}=await syncWorkspace(plan.targetId,plan.tripId);
          return {title:freshPlan.title,overview:freshSummary.overview??emptyTripOverview,destinations:freshSummary.destinationLabels??[],
            schedule:tripScheduleValue(freshPlan),tripRevision:freshPlan.tripRevision,collectionRevision:freshPlan.collectionRevision};
        }}
        onOverviewSaved={(receipt,title,nextOverview)=>applyDetailsUpdate(receipt,{title,overview:nextOverview})}
        onDestinationsSaved={(receipt,nextDestinations)=>applyDetailsUpdate(receipt,{destinationLabels:nextDestinations})}/>}
      {plan.canManage&&<nav role="tablist" aria-label="Trip workspace" onKeyDown={moveWorkspaceTabFocus} className={"flex flex-wrap gap-x-2 border-b sm:gap-x-5 "+workspaceLine}>
        {(["trip","plan","map","share","manage","guests"] as const).map(tab=><button key={tab} type="button" role="tab" aria-selected={workspaceTab===tab} tabIndex={workspaceTab===tab?0:-1}
          className="min-h-11 shrink-0 border-b-2 border-transparent px-2 text-sm text-dashboard-muted focus-visible:outline-2 aria-selected:border-blue-400 aria-selected:font-semibold aria-selected:text-dashboard"
          onClick={()=>selectWorkspaceTab(tab)}>{tab[0].toUpperCase()+tab.slice(1)}</button>)}
      </nav>}
      <section hidden={plan.canManage&&workspaceTab!=="trip"} aria-label="Trip" className="space-y-4">
        <TripCard title="Trip summary" action={ownerSummary?.owner&&editableSummary&&
          <button type="button" className={tripAction} onClick={()=>setDetailsFor(plan.tripId)}>Edit trip summary</button>}>
          <TripField label="Destinations">{destinations.length?destinations.join(" → "):"To be decided"}</TripField>
          <TripField label="Description">{overview.summary||"No description added."}
            {overview.relatedPostUrl&&<a className="mt-2 block w-fit underline" href={overview.relatedPostUrl} target="_blank" rel="noopener noreferrer">Related post</a>}
          </TripField>
          {plan.sourceCredit&&<Link className="inline-flex pt-1 text-sm underline" to={"/"+encodeURIComponent(plan.sourceCredit.handle)+"/guides/"+encodeURIComponent(plan.sourceCredit.slug)}>
            {t("guides.sourceCredit",{defaultValue:"Based on {{title}} by {{author}}",...plan.sourceCredit})}
          </Link>}
        </TripCard>
        {plan.canManage&&((dateCount!==undefined&&dateCount!==plan.sectionCount)||hasScheduleConflict)&&<div className="rounded-xl border border-amber-400/50 p-3">
          <p>{hasScheduleConflict?"Some fixed hosted sessions need review.":"The date range and number of itinerary days differ."}</p>
          <button type="button" className={tripAction} onClick={()=>selectWorkspaceTab("plan")}>Review in Plan</button>
        </div>}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <TripCard title="Departure" action={plan.canManage&&!archived&&!outcome&&
            <TripSchedule key={"schedule:"+plan.tripId+":"+plan.tripRevision} trip={plan} onSaved={setPlan}/>}>
            <TripField label="Dates"><p>{dates??"To be decided"}</p></TripField>
            <TripField label="Departure time and zone">
              {plan.startsAt&&plan.timeZone?<ScheduledStart instant={plan.startsAt} eventZone={plan.timeZone}
                offset={plan.departureOffset??undefined}/>:plan.timeZone??"To be decided"}
            </TripField>
            {plan.groupOrigin&&<TripField label="Group departure area">Group departure from {plan.groupOrigin}</TripField>}
            {plan.canManage&&ownerSummary?.restored&&<p className="pt-2 text-sm">Create a new Trip for a new departure. This Trip keeps its recorded departure and guest history.</p>}
          </TripCard>
          <TripCard title="Meeting details" action={ownerSummary?.owner&&editableSummary&&
            <TripOverviewEditor kind="meeting" trip={plan} overview={overview} meeting={meeting}
              onSaved={async()=>{await syncWorkspace(plan.targetId,plan.tripId);}}/>}>
            <TripField label="General area">{meeting.generalArea||"To be announced"}</TripField>
            <TripField label="Meeting point"><span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <span>{meeting.placeName||"To be announced"}</span>
              {meeting.latitude!==null&&meeting.longitude!==null&&<a className="underline underline-offset-2" target="_blank" rel="noopener noreferrer"
                href={"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(meeting.latitude+","+meeting.longitude)}>Open map</a>}
            </span></TripField>
            {meeting.placeName||meeting.instructions?<TripField label="Who sees the exact details">
              {meeting.detailAudience==="confirmed"?"Confirmed guests only":"Trip viewers"}
            </TripField>:null}
            {meeting.instructions&&<TripField label="Arrival instructions"><p className="whitespace-pre-line">{meeting.instructions}</p></TripField>}
          </TripCard>
          <TripCard title="What to expect" action={ownerSummary?.owner&&editableSummary&&
            <TripOverviewEditor kind="expectations" trip={plan} overview={overview} onSaved={async()=>{await syncWorkspace(plan.targetId,plan.tripId);}}/>}>
            {([["included","What’s included"],["excluded","What’s excluded"],["optional","Optional activities"]] as const).map(([key,label])=>
              <TripField key={key} label={label}>{overview[key].length?<ul className="space-y-1">
                {overview[key].map((text,index)=><li key={index}>{text}</li>)}
              </ul>:"None listed"}</TripField>)}
            {overview.estimatedExtraCosts&&<TripField label="Estimated extra costs">
              <p className="whitespace-pre-wrap">{overview.estimatedExtraCosts}</p>
            </TripField>}
          </TripCard>
          <TripCard title="Participation" action={ownerSummary?.owner&&!!plan.startsAt&&!archived&&!outcome&&
            <TripParticipationSettings key={ownerSummary.revision} summary={ownerSummary}
              onSaved={summary=>setOwnerSummary(current=>current?.targetId===summary.targetId?summary:current)}/>}>
            <TripField label="How guests take part">{archived||outcome?"Closed":participationLabels[ownerSummary?.mode??"view"]}</TripField>
            <TripField label="Guest limit">{ownerSummary?.capacity??"No limit set"}</TripField>
            {ownerSummary?.owner&&plan.startsAt&&<TripField label="Guests">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                {ownerSummary.guestCounts&&<span>{ownerSummary.guestCounts.confirmed} confirmed · {ownerSummary.guestCounts.pending} pending</span>}
                <button type="button" className="min-h-11 underline underline-offset-2" onClick={()=>selectWorkspaceTab("guests")}>View guest roster</button>
              </div>
            </TripField>}
          </TripCard>
        </div>
      {plan.canManage&&!archived&&import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"&&
        <button type="button" disabled={busy} className={tripAction} onClick={()=>void exportGuide(plan)}>
          {t("trips.exportGuide","Save itinerary as a new Guide")}
        </button>}
      </section>
      {plan.canManage&&["share","manage","guests"].includes(workspaceTab)&&<TripAccess key={plan.targetId+":"+workspaceTab} targetId={plan.targetId} timed={!!plan.startsAt}
        summary={ownerSummary} onSummary={summary=>setOwnerSummary(current=>current?.targetId===summary.targetId?summary:current)}
        activeTab={workspaceTab==="guests"?"people":workspaceTab==="share"?"share":"manage"}
        onChanged={()=>void syncWorkspace(plan.targetId,plan.tripId).catch(()=>setFailed(true))}
        onRosterChange={()=>void refreshGuestCounts(plan.targetId)}
        onDeleted={()=>navigate(path,{replace:true})} onOpenShare={()=>selectWorkspaceTab("share")}/>}
      {plan.canManage&&(workspaceTab==="map"||mapVisitedFor===plan.tripId)&&<div hidden={workspaceTab!=="map"}><TripOwnerMap stops={tripMapStops} onBackToPlan={()=>selectWorkspaceTab("plan")}
        hasMore={plan.nextOrder!==null} loadingMore={loadingDays} loadError={dayNotice==="error"} onLoadMore={()=>void loadDays(plan)}
        onViewInPlan={(dayId,localId)=>{
          setPlanPanel("itinerary");
          const next=new URLSearchParams(query);next.set("tab","plan");next.set("stop",localId);next.set("stopDay",dayId);setQuery(next,{replace:true});
        }}/></div>}
      <section hidden={plan.canManage&&workspaceTab!=="plan"} aria-label="Plan" className="space-y-4">
      {!readOnlyPlan&&<div className="flex max-w-full gap-1 overflow-x-auto scrollbar-hide sm:gap-2" role="group" aria-label="Plan sections">
        {(Object.keys(tripPlanPanels) as TripPlanPanel[]).map(panel=><button key={panel} type="button"
          aria-pressed={panel===planPanel} className={tripAction+" shrink-0 whitespace-nowrap aria-pressed:border-blue-400 aria-pressed:bg-[var(--dash-search-bg)]"}
          onClick={()=>setPlanPanel(panel)}>{tripPlanPanels[panel]}</button>)}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{tripPlanPanels[readOnlyPlan?"itinerary":planPanel]}</h2>
        {!readOnlyPlan&&planPanel==="itinerary"&&plan.sectionCount<60&&<button className={tripPlanAddAction} type="button" disabled={busy}
          onClick={()=>void changeDay(plan,plan.tripId,"add")}><Plus size={16} aria-hidden="true" className="mr-1"/>Add day</button>}
      </div>
      {plan.canManage&&(planPanel==="stay"||planPanel==="transport"||planPanel==="tips")&&
        <TripPracticalVisibility trip={plan} section={planPanel} onSaved={setPlan}/>}
      <ol aria-label={t("trips.itineraryDays","Itinerary days")} className={"relative space-y-4 border-l pl-3 sm:pl-5 "+workspaceLine}>{plan.sections.map(day=>{
        const dayNumber="Day "+(day.displayOrder+1);
        const dayTitle=day.title||dayNumber;
        const itinerary=readOnlyPlan||planPanel==="itinerary";
        const dayDate=plan.startDate?tripEndFromDayCount(plan.startDate,day.displayOrder+1):null;
        const outsideSchedule=tripDayOutsideSchedule(plan,day.displayOrder);
        const dayLabel=[
          dayNumber,
          dayDate&&!outsideSchedule?tripDayDate.format(new Date(dayDate+"T00:00:00Z")):null,
          outsideSchedule?t("trips.unscheduled","Unscheduled"):null,
        ].filter(Boolean).join(" · ");
        const canReorder=itinerary&&plan.canManage&&!readOnlyPlan&&plan.sectionCount>1&&!busy;
        const acceptsDrop=()=>canReorder&&draggedDay.current?.planKey===planKey&&draggedDay.current.dayId!==day.id;
        return <li key={day.id} id={"trip-day-"+day.id}
          className={`relative min-w-0 p-3 sm:p-4 before:absolute before:-left-[18px] before:top-6 before:size-2.5 before:rounded-full before:border before:border-dashboard-border before:bg-blue-400 sm:before:-left-[26px] ${tripPanel}${dragTarget===day.id?" ring-2 ring-[var(--category-focus,#60A5FA)]":""}`}
          onDragOver={event=>{
            if(!acceptsDrop())return;
            event.preventDefault();
            event.dataTransfer.dropEffect="move";
            setDragTarget(day.id);
          }}
          onDragLeave={event=>{
            if(event.relatedTarget instanceof Node&&event.currentTarget.contains(event.relatedTarget))return;
            setDragTarget(current=>current===day.id?undefined:current);
          }}
          onDrop={event=>{
            const source=draggedDay.current;
            if(!source||!acceptsDrop()||event.dataTransfer.getData(tripDayDragType)!==source.dayId)return;
            event.preventDefault();
            draggedDay.current=undefined;
            setDragTarget(undefined);
            setDayReorder({planKey,dayId:source.dayId,action:"move",destinationId:day.id});
          }}>
          {(itinerary||planPanel==="checklists")&&<header className={"relative "+dayHeader}>
            <div className="flex min-w-0 items-center gap-1.5">
              {itinerary&&plan.canManage&&!readOnlyPlan&&plan.sectionCount>1&&<button type="button" disabled={busy} draggable={canReorder}
                aria-label={"Reorder "+dayTitle} title="Drag to reorder or choose a destination"
                className="grid size-11 shrink-0 cursor-grab place-items-center rounded-lg border border-dashboard-border active:cursor-grabbing"
                onClick={()=>setDayReorder({planKey,dayId:day.id,action:"move"})}
                onDragStart={event=>{
                  if(!canReorder){event.preventDefault();return;}
                  event.currentTarget.focus({preventScroll:true});
                  draggedDay.current={dayId:day.id,planKey};
                  event.dataTransfer.effectAllowed="move";
                  event.dataTransfer.setData(tripDayDragType,day.id);
                }}
                onDragEnd={()=>{draggedDay.current=undefined;setDragTarget(undefined);}}>
                <GripVertical size={18} aria-hidden="true"/>
              </button>}
              <div className="min-w-0 break-words text-lg font-semibold leading-snug sm:text-xl">
                {day.title?<>
                  <span id={"trip-day-label-"+day.id}>{dayLabel}</span><span aria-hidden="true"> · </span>
                  <h3 aria-describedby={"trip-day-label-"+day.id} className="inline">{day.title}</h3>
                </>:<h3 aria-label={dayNumber}>{dayLabel}</h3>}
              </div>
              {itinerary&&!readOnlyPlan&&<TripDayOptions>{closeOptions=><>
                  <TripDayEditor key={plan.collectionRevision+":"+day.id} trip={plan} day={day} onOpen={closeOptions} onSaved={updated=>{setPlan(updated);closeOptions();}}/>
                  {plan.canManage&&day.displayOrder===0&&plan.startDate&&plan.endDate&&plan.timeZone&&
                    <TripChangeDayOne trip={plan} onSaved={updated=>{setPlan(updated);closeOptions();}}/>}
                  <button type="button" className={tripDayOption} disabled={busy||!plan.canManage||day.displayOrder===0} onClick={()=>{
                    const prior=plan.sections.find(row=>row.displayOrder===day.displayOrder-1);
                    if(!prior)return;
                    if(plan.canManage){closeOptions();setDayReorder({planKey,dayId:day.id,action:"move",destinationId:prior.id});}
                  }}>Move day up</button>
                  {plan.canManage&&day.displayOrder<plan.sectionCount-1&&<button type="button" className={tripDayOption} disabled={busy} onClick={()=>{
                    const next=plan.sections.find(row=>row.displayOrder===day.displayOrder+1);
                    if(next&&plan.canManage){closeOptions();setDayReorder({planKey,dayId:day.id,action:"move",destinationId:next.id});}
                  }}>Move day down</button>}
                  {plan.canManage&&plan.sectionCount>1&&<>
                    <button type="button" className={tripDayOption} disabled={busy} onClick={()=>setDayReorder({planKey,dayId:day.id,action:"move",closeOptions})}>Move to day…</button>
                    <button type="button" className={tripDayOption} disabled={busy} onClick={()=>setDayReorder({planKey,dayId:day.id,action:"swap",closeOptions})}>Swap with another day…</button>
                  </>}
                  {plan.canManage&&plan.sectionCount<60&&<button type="button" className={tripDayOption} disabled={busy}
                    onClick={()=>setDayReorder({planKey,dayId:day.id,action:"duplicate",closeOptions})}>Duplicate day…</button>}
                  <button type="button" className={tripDayOption} disabled={busy||!plan.canManage||plan.sectionCount<=1} onClick={()=>{
                    closeOptions();
                    setDayRemovalError("");
                    setDayRemoval({planKey,dayId:day.id,label:dayNumber});
                  }}>Remove day</button>
              </>}</TripDayOptions>}
            </div>
            {itinerary&&!readOnlyPlan&&<button type="button" className={tripPlanAddAction+" justify-self-end"} onClick={()=>setAddingToDay(day.id)}>
              <Plus size={16} aria-hidden="true" className="mr-1"/>Add to {dayNumber}
            </button>}
          </header>}
        {itinerary&&<>
          <p className="mt-1 text-sm text-dashboard-muted">{day.blocks.items.length} {day.blocks.items.length===1?"entry":"entries"}</p>
          {day.description&&<p className="mt-2 whitespace-pre-line text-sm">{day.description}</p>}
        </>}
        {readOnlyPlan?<ol className="mt-2 divide-y divide-[var(--dash-border)]">{day.blocks.items.map(item=><TripItineraryRow key={item.localId} dayId={day.id} item={item}/>)}</ol>
          :<TripDayContent trip={plan} day={day} panel={planPanel} onSaved={setPlan}
            stayDays={stayOptions} active={!plan.canManage||workspaceTab==="plan"} adding={addingToDay===day.id} closeAdd={()=>setAddingToDay(undefined)}/>}
      </li>;})}</ol>
      {workspaceTab==="plan"&&plan.canManage&&!readOnlyPlan&&dayReorder?.planKey===planKey&&<TripReorderDay key={planKey}
        trip={plan} selection={dayReorder} onClose={()=>setDayReorder(undefined)} onSaved={updated=>{setPlan(updated);dayReorder.closeOptions?.();}}/>}
      {dayRemoval?.planKey===planKey&&!readOnlyPlan&&<TripEditorDialog title={"Remove "+dayRemoval.label+"?"} busy={busy} onClose={()=>setDayRemoval(undefined)}>
        <p>This removes the itinerary day and its entries from the Trip.</p>
        {dayRemovalError&&<p role="alert">{dayRemovalError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={tripAction} disabled={busy} onClick={()=>setDayRemoval(undefined)}>Cancel</button>
          <button type="button" className={tripAction+" bg-red-800"} disabled={busy} onClick={async()=>{
            if(await changeDay(plan,dayRemoval.dayId,"remove"))setDayRemoval(undefined);
          }}>Remove day</button>
        </div>
      </TripEditorDialog>}
      {plan.nextOrder!==null&&<>
        <p role="status">{t("trips.daysShown","Showing {{count}} of {{total}} days",{count:plan.sections.length,total:plan.sectionCount})}</p>
        <button className="min-h-11 rounded px-2 underline focus-visible:outline" type="button" disabled={loadingDays} onClick={()=>void loadDays(plan)}>
          {t("trips.moreDays","Load more days")}
        </button>
      </>}
      {dayNotice==="error"&&<p role="alert">{t("trips.loadDayError","Couldn’t load more days. Try again.")}</p>}
      {dayNotice==="changed"&&<p role="status">{t("trips.daysChanged","This itinerary changed. The first page has been reloaded.")}</p>}
      {(readOnlyPlan||planPanel==="itinerary")&&<>
      <TripRelatedListsEditor key={plan.tripId} tripId={plan.tripId} tripTitle={plan.title} tripRevision={plan.tripRevision}
        collectionRevision={plan.collectionRevision} canEdit={Boolean(plan.canManage&&ownerSummary?.owner&&!archived&&!ownerSummary.cancelled&&!ownerSummary.endedEarly&&!ownerSummary.completed)}
        lists={plan.relatedLists??[]} bindings={plan.relatedListBindings} onSaved={async receipt=>{
          const fresh:TripPlan=await request("trips/"+plan.tripId+"/plan");
          setPlan(current=>{
            if(!current||current.tripId!==fresh.tripId||current.tripRevision>fresh.tripRevision||current.collectionRevision>fresh.collectionRevision)return current;
            if(current.tripRevision!==plan.tripRevision||current.collectionRevision!==plan.collectionRevision||
              fresh.tripRevision!==receipt.tripRevision||fresh.collectionRevision!==receipt.collectionRevision)return fresh;
            return {...current,tripRevision:fresh.tripRevision,collectionRevision:fresh.collectionRevision,
              relatedLists:fresh.relatedLists,relatedListBindings:fresh.relatedListBindings};
          });
        }}/>
      </>}
      </section>
    </> : !failed&&<p role="status">{t("trips.loading","Loading trip…")}</p> : <>
      <TripListingCards items={items} topPicks={topPicks} loading={listLoading} refreshing={listRefreshing} error={listFailed} onRetry={reloadListing}/>
      {createOpen&&<TripEditorDialog title="Create Trip" busy={busy} onClose={closeCreation}>
      {failed&&<p role="alert">{t("trips.unavailable","Couldn’t load or save this trip. Check access and try again.")}</p>}
      {invalidCreation&&<p role="alert">{t("trips.invalidCreation","Check the Trip details and try again. If the local departure time occurs twice, enter its UTC offset.")}</p>}
      {selectedGuide&&<p>{t("trips.independentNamedCopy","Start with an independent copy of {{title}}.",{title:selectedGuide.title})}</p>}
      {guideId&&!selectedGuide&&!sourceFailed&&<p role="status">Loading Guide itinerary…</p>}
      {(linkedGuideId||publicGuideId)&&<button type="button" disabled={busy} className={tripAction}
        onClick={()=>{setGuideSource(undefined);setSourceFailed(false);setQuery({new:"1"},{replace:true,state:location.state});}}>
        Change source
      </button>}
      {sourceFailed&&(guideId||showSavedPicker)&&<div role="alert">
        <p>{t("trips.sourceUnavailable","Couldn’t load the Trip source.")}</p>
        <button type="button" className="underline" onClick={()=>setSourceReload(value=>value+1)}>{t("trips.retrySource","Retry")}</button>
      </div>}
      <form className="grid gap-4" onSubmit={event=>{event.preventDefault();void create();}}>
        <label>{t("trips.title","Trip title")}<input className={tripField} value={title} disabled={busy} onChange={event=>setTitle(event.target.value)} required maxLength={200}/></label>
        {!linkedGuideId&&!publicGuideId&&<fieldset className={"grid min-w-0 gap-2 rounded-xl border p-3 "+workspaceLine} disabled={busy}>
          <legend className="px-1 text-sm font-semibold">Start from</legend>
          <label className="flex min-h-11 items-center gap-2 rounded px-1 has-[:checked]:font-semibold">
            <input type="radio" name="trip-source" checked={!showGuidePicker&&!showSavedPicker} onChange={()=>{
              setShowGuidePicker(false);setShowSavedPicker(false);setSelectedGuideId("");setSavedSelection([]);
            }}/>{" "}Blank Trip
          </label>
          <label className="flex min-h-11 items-center gap-2 rounded px-1 has-[:checked]:font-semibold">
            <input type="radio" name="trip-source" checked={showGuidePicker} onChange={()=>{
              setShowGuidePicker(true);
              setShowSavedPicker(false);
              setSavedSelection([]);
            }}/>
            {" "}{t("trips.useMyGuide","Start from one of my Guides")}
          </label>
          {showGuidePicker&&<label>{t("trips.chooseGuide","Choose a Guide")}
            <select className="block w-full rounded border border-dashboard p-2" value={selectedGuideId} required
              onChange={event=>setSelectedGuideId(event.target.value)}>
              <option value="">{t("trips.selectGuide","Select a Guide")}</option>
              {guideChoices.map(guide=><option key={guide.id} value={guide.id}>{guide.title}</option>)}
            </select>
          </label>}
          {showGuidePicker&&guideListFailed&&<p role="alert">{t("trips.guideListError","Couldn’t load your Guides. Close and reopen the picker to try again.")}</p>}
          {import.meta.env.VITE_PHASE1_SAVED==="true"&&<label className="flex min-h-11 items-center gap-2 rounded px-1 has-[:checked]:font-semibold">
            <input type="radio" name="trip-source" checked={showSavedPicker} disabled={loadingSaved} onChange={()=>{
              setShowSavedPicker(true);
              setShowGuidePicker(false);
              setSelectedGuideId("");
              setSavedSelection([]);
            }}/>
            {" "}{t("trips.useSaved","Start from Saved")}
          </label>}
          {showSavedPicker&&savedChoices.length>0&&<fieldset className="grid gap-2">
            <legend>{t("trips.selectSaved","Choose Saved items")}</legend>
            {savedChoices.map(choice=><label key={choice.targetId}>
              <input type="checkbox" checked={savedSelection.includes(choice.targetId)}
                disabled={savedSelection.length>=120&&!savedSelection.includes(choice.targetId)} onChange={event=>{
                setSavedSelection(current=>event.target.checked?[...current,choice.targetId]:current.filter(id=>id!==choice.targetId));
              }}/>
              {" "}{choice.title}{choice.detail&&<span className="text-sm"> · {choice.detail}</span>}
            </label>)}
          </fieldset>}
          {showSavedPicker&&savedOffset!==null&&<button type="button" className="justify-self-start underline"
            disabled={loadingSaved||busy} onClick={()=>void moreSaved()}>{t("trips.moreSaved","Load more Saved items")}</button>}
          {showSavedPicker&&savedLoaded&&!savedChoices.length&&<p>{t("trips.noSaved","No available Saved items.")}</p>}
          {showSavedPicker&&savedPageFailed&&<p role="alert">{t("trips.savedPageError","Couldn’t load more Saved items. Try again.")}</p>}
        </fieldset>}
        <fieldset className={"grid gap-3 border-t pt-3 sm:grid-cols-2 "+workspaceLine}>
          <legend className="text-sm font-semibold">Dates</legend>
          <label>{t("trips.start","Start date")}<input className={tripField} type="date" value={start} disabled={busy}
            onChange={event=>{setStart(event.target.value);setCreationOffset("");}}/></label>
          {!!start&&<label>{t("trips.end","End date")}
            <input className={tripField} type="date" min={start} value={end} disabled={busy}
              aria-invalid={invalidEnd||undefined} aria-describedby="trip-create-end-note" onChange={event=>setEnd(event.target.value)}/>
          </label>}
        </fieldset>
        {!!start&&<>
          <p id="trip-create-end-note" className="text-sm text-dashboard-muted" role={invalidEnd?"alert":undefined}>
            {invalidEnd?"End date must be on or after the start date."
              :end?"Clear the end date to use the itinerary length."
              :inferredEnd?"End date follows the itinerary: "+inferredEnd
              :"The end date will follow the itinerary when it is loaded."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>{t("trips.departure","Departure time (optional)")}
              <input className={tripField} type="time" value={creationTime} disabled={busy}
                onChange={event=>{setCreationTime(event.target.value);setCreationOffset("");}}/>
            </label>
            <TripTimeZoneField label={t("trips.zone","Time zone")} value={zone}
              onChange={value=>{setZone(value);setCreationOffset("");}} disabled={busy}/>
          </div>
          {creationTime&&<label>{t("trips.offset","UTC offset for repeated local times")}
            <input className={tripField} placeholder="-05:00" value={creationOffset} disabled={busy}
              onChange={event=>setCreationOffset(event.target.value)}/>
          </label>}
          <label>{t("trips.groupOrigin","Group departure area (optional)")}
            <input className={tripField} maxLength={120} value={creationGroupOrigin} disabled={busy}
              aria-describedby="trip-create-origin-note" onChange={event=>setCreationGroupOrigin(event.target.value)}/>
          </label>
          <p id="trip-create-origin-note" className="text-sm text-dashboard-muted">
            {t("trips.groupOriginHelp","Use a city or region. Add exact meetup information in Meeting details.")}
          </p>
        </>}
        <div className="flex justify-end gap-2">
          <button type="button" className={tripAction} disabled={busy} onClick={closeCreation}>Cancel</button>
          <button disabled={busy||!sourceReady||invalidEnd||!!start&&!end&&!inferredEnd} className="min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-white" type="submit">{t("trips.create","Create trip")}</button>
        </div>
      </form></TripEditorDialog>}
    </>}
  </>;
  return tripId?<main className="mx-auto max-w-[74rem] space-y-5 p-4 pb-28 text-dashboard sm:p-5 md:pb-24">{content}</main>:
    <DashboardPageContainer as="main" className="grid gap-3.5 pb-28 pt-2 text-dashboard md:pb-6">{content}</DashboardPageContainer>;
}

function tripDayOutsideSchedule(trip:TripPlan,order:number){
  if(!trip.endDate||!trip.startDate)return false;
  const utc=(value:string)=>Date.parse(value+"T00:00:00Z");
  return order>(utc(trip.endDate)-utc(trip.startDate))/86400000;
}

type TripEditorKind="meeting"|"expectations";
const overviewEditors={
  meeting:{label:"Edit meeting details",save:"Save meeting details"},
  expectations:{label:"Edit what to expect",save:"Save expectations"},
};

function TripOverviewEditor({kind,trip,overview,meeting=emptyTripMeeting,onSaved}:{
  kind:TripEditorKind;trip:TripPlan;overview:TripOverview;meeting?:TripMeeting;onSaved:()=>Promise<void>;
}){
  const [open,setOpen]=useState(false);
  const editor=overviewEditors[kind];
  return <>
    <button type="button" className={tripAction} onClick={()=>setOpen(true)}>{editor.label}</button>
    {open&&<TripOverviewForm kind={kind} trip={trip} overview={overview} meeting={meeting}
      onSaved={onSaved} onClose={()=>setOpen(false)}/>}
  </>;
}

function TripOverviewForm({kind,trip,overview,meeting,onSaved,onClose}:{
  kind:TripEditorKind;trip:TripPlan;overview:TripOverview;meeting:TripMeeting;onSaved:()=>Promise<void>;onClose:()=>void;
}){
  const [meetingDraft,setMeetingDraft]=useState(meeting);
  const [latitude,setLatitude]=useState(meeting.latitude===null?"":String(meeting.latitude));
  const [longitude,setLongitude]=useState(meeting.longitude===null?"":String(meeting.longitude));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [baseRevision]=useState({trip:trip.tripRevision,collection:trip.collectionRevision});
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  const editor=overviewEditors[kind];

  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    if(baseRevision.trip!==trip.tripRevision||baseRevision.collection!==trip.collectionRevision){
      setError("The Trip changed. Reopen this editor before saving.");
      return;
    }
    const form=new FormData(event.currentTarget);
    const value=(key:string)=>String(form.get(key)??"").trim();
    const list=(key:string)=>value(key).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    const extraCosts=value("estimatedExtraCosts");
    const checked=kind==="meeting"?undefined:tripOverviewSchema.safeParse({
      ...overview,included:list("included"),excluded:list("excluded"),optional:list("optional"),
      ...(extraCosts||overview.estimatedExtraCosts!==undefined?{estimatedExtraCosts:extraCosts||null}:{}),
    });
    if(checked&&!checked.success){setError(checked.error.issues[0]?.message??"Check the Trip overview.");return;}
    const lat=latitude.trim()?Number(latitude):null;
    const lng=longitude.trim()?Number(longitude):null;
    if(kind==="meeting"&&((lat===null)!==(lng===null)||lat!==null&&(!Number.isFinite(lat)||Math.abs(lat)>90)||
      lng!==null&&(!Number.isFinite(lng)||Math.abs(lng)>180))){
      setError("Enter both coordinates with a valid latitude and longitude.");
      return;
    }
    const payload={title:trip.title,expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
      schedule:tripScheduleValue(trip),
      ...(checked?.success?{overview:checked.data}:{meeting:{
        ...meetingDraft,generalArea:value("generalArea")||null,placeName:meetingDraft.placeName?.trim()||null,
        instructions:value("instructions")||null,latitude:lat,longitude:lng,
      }})};
    const fingerprint=JSON.stringify(payload);
    if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
    setBusy(true);setError("");
    try{
      await request("trips/"+trip.tripId,payload,undefined,"PATCH",attempt.current.key);
      await onSaved();
      onClose();
    }catch{setError("Couldn’t save these Trip details. Check the current Trip and try again.");}
    finally{setBusy(false);}
  }

  return <TripEditorDialog title={editor.label} onClose={()=>{if(!busy)onClose();}}>
    <form className="grid gap-4" onSubmit={event=>void save(event)}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        {kind==="expectations"&&<>
          <p className="text-sm text-dashboard-muted">Enter one item per line. Trip viewers can read these details.</p>
          <label>What’s included<textarea name="included" defaultValue={overview.included.join("\n")} className={tripField}/></label>
          <label>What’s excluded<textarea name="excluded" defaultValue={overview.excluded.join("\n")} className={tripField}/></label>
          <label>Optional activities<textarea name="optional" defaultValue={overview.optional.join("\n")} className={tripField}/></label>
          <label>Estimated extra costs (optional)<textarea name="estimatedExtraCosts" maxLength={2000}
            defaultValue={overview.estimatedExtraCosts??""} placeholder="e.g. Allow around 40 USD per person for meals" className={tripField}/></label>
        </>}
        {kind==="meeting"&&<>
          <label>General area<textarea name="generalArea" defaultValue={meeting.generalArea??""} maxLength={300}
            placeholder="To be announced" className={tripField}/></label>
          <TripMeetingPlacePicker value={meetingDraft.placeName??""} onChange={placeName=>setMeetingDraft({...meetingDraft,placeName})}
            onPick={place=>{
              setMeetingDraft({...meetingDraft,placeName:place.name});
              setLatitude(place.latitude===null?"":String(place.latitude));setLongitude(place.longitude===null?"":String(place.longitude));
            }}/>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>Latitude<input inputMode="decimal" value={latitude} onChange={event=>setLatitude(event.target.value)} className={tripField}/></label>
            <label>Longitude<input inputMode="decimal" value={longitude} onChange={event=>setLongitude(event.target.value)} className={tripField}/></label>
          </div>
          <label>Instructions<textarea name="instructions" defaultValue={meeting.instructions??""} maxLength={2000} className={tripField}/></label>
          <label>Exact details audience<select value={meetingDraft.detailAudience}
            onChange={event=>setMeetingDraft({...meetingDraft,detailAudience:event.target.value as TripMeeting["detailAudience"]})} className={tripField}>
            <option value="viewers">Trip viewers</option><option value="confirmed">Confirmed guests only</option>
          </select></label>
        </>}
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} className={tripAction} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={busy} className={tripAction}>{busy?"Saving…":editor.save}</button>
      </div>
    </form>
  </TripEditorDialog>;
}

function TripWorkspaceVisibility({summary,onChanged}:{
  summary:TripSummary;onChanged:()=>void;
}){
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className={tripCoverAction} aria-label={"Trip visibility: "+tripVisibilityLabel(summary)}
      onClick={()=>setOpen(true)}>{tripVisibilityLabel(summary)}</button>
    {open&&<TripEditorDialog title="Trip visibility" onClose={()=>setOpen(false)}>
      <SharePanel data={{targetId:summary.targetId,revision:summary.accessRevision,audience:summary.audience,published:summary.published}}
        reload={()=>{onChanged();setOpen(false);}} allowPublic subject="trip" audienceInPlace/>
      <button type="button" className={tripAction} onClick={()=>setOpen(false)}>Close</button>
    </TripEditorDialog>}
  </>;
}

function TripParticipationSettings({summary,onSaved}:{summary:TripSummary;onSaved:(summary:TripSummary)=>void}){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    const capacity=String(form.get("capacity")??"").trim();
    const payload={expectedRevision:summary.revision,expectedAccessRevision:summary.accessRevision,
      mode:form.get("mode"),capacity:capacity?Number(capacity):null};
    const fingerprint=JSON.stringify(payload);
    if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
    setBusy(true);setError("");
    try{
      const result=await request("trips/targets/"+summary.targetId+"/participation",payload,undefined,"PATCH",attempt.current.key);
      onSaved(result);setOpen(false);
    }catch{setError("Couldn’t update participation. Refresh the Trip and try again.");}
    finally{setBusy(false);}
  }
  return <>
    <button type="button" className={tripAction} onClick={()=>{setError("");setOpen(true);}}>Edit participation</button>
    {open&&<TripEditorDialog title="Edit participation" onClose={()=>{if(!busy)setOpen(false);}}>
      <form className="grid gap-4" onSubmit={event=>void save(event)}>
        <label>Participation<select name="mode" defaultValue={summary.mode} className={tripField}>
          <option value="view">View only</option><option value="instant">Join</option><option value="request">Request to join</option>
        </select></label>
        <label>Capacity<input name="capacity" type="number" min="1" max="10000" defaultValue={summary.capacity??""} className={tripField}/></label>
        {error&&<p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className={tripAction} onClick={()=>setOpen(false)}>Cancel</button>
          <button type="submit" className={tripAction} disabled={busy}>Save participation</button>
        </div>
      </form>
    </TripEditorDialog>}
  </>;
}

function TripReorderDay({trip,selection,onClose,onSaved}:{
 trip:TripPlan;selection:TripDayReorderSelection;onClose:()=>void;onSaved:(plan:TripPlan)=>void;
}){
 const {action,dayId}=selection;
 const [complete,setComplete]=useState<TripPlan|undefined>(trip.nextOrder===null?trip:undefined);
 const [destinationId,setDestinationId]=useState(selection.destinationId??"");
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const [committed,setCommitted]=useState(false);
 const attempt=useRef<{action:TripDayReorderSelection["action"];destination:number;key:string}|undefined>(undefined);
 const path="trips/"+trip.tripId;
 const duplicate=action==="duplicate";
 const dialogTitle=duplicate?"Duplicate day":action==="swap"?"Swap with another day":"Move to day";
 useEffect(()=>{
  if(trip.nextOrder===null)return;
  let active=true;
  async function load(){
   try{
    let next=trip.nextOrder;
    const sections=[...trip.sections],hostedDates=[...(trip.hostedDates??[])];
    while(next!==null&&active){
     const query=new URLSearchParams({afterOrder:String(next),tripRevision:String(trip.tripRevision),collectionRevision:String(trip.collectionRevision)});
     const page:TripPlan=await request(path+"/plan?"+query);
     if(page.nextOrder!==null&&page.nextOrder<=next)throw new Error("Invalid continuation");
     sections.push(...page.sections);
     hostedDates.push(...(page.hostedDates??[]));
     next=page.nextOrder;
    }
    if(active)setComplete({...trip,sections,hostedDates});
   }catch{
    if(active)setError("Couldn’t load the itinerary. Refresh the Trip before changing the order.");
   }
  }
  void load();
  return ()=>{active=false;};
 },[path,trip]);

 const days=[...(complete?.sections??[])].sort((a,b)=>a.displayOrder-b.displayOrder);
 const sourceIndex=days.findIndex(day=>day.id===dayId);
 const sourceDay=days[sourceIndex];
 const destination=days.findIndex(day=>day.id===destinationId);
 const affected=action==="duplicate"
  ? (sourceDay?days.slice(sourceIndex).map((day,index)=>({day,toOrder:sourceIndex+index+1})):[])
  : previewTripDayOrder(days,dayId,destination,action);
 const targetCalendarOrder=(day:TripPlan["sections"][number],toOrder:number)=>
  duplicate?day.displayOrder+1:days[toOrder].displayOrder;
 const fixed=affected.flatMap(({day,toOrder})=>(complete?.hostedDates??[])
  .filter(hosted=>hosted.sectionId===day.id)
  .map(hosted=>({hosted,conflict:tripDateConflict(trip,hosted,targetCalendarOrder(day,toOrder))})));
 const slotLabel=(index:number,calendarOrder=days[index]?.displayOrder??index)=>{
  const start=trip.startDate?Date.parse(trip.startDate+"T00:00:00Z"):NaN;
  if(!Number.isFinite(start))return "Day "+(index+1);
  const date=new Date(start+calendarOrder*86400000).toISOString().slice(0,10);
  return "Day "+(index+1)+" · "+(trip.endDate&&date>trip.endDate?"Unscheduled":date);
 };

 async function save(){
  if(saving||(!committed&&!affected.length))return;
  setSaving(true);
  setError("");
  try{
   if(!committed){
    const toOrder=destination;
    if(attempt.current?.destination!==toOrder||attempt.current.action!==action)
     attempt.current={action,destination:toOrder,key:crypto.randomUUID()};
    const order=tripDayOrderRequest(trip,action==="duplicate"?"duplicate":{change:action,toOrder});
    await request(path+"/days/"+dayId+"/order",order,undefined,"POST",attempt.current.key);
    setCommitted(true);
   }
   onSaved(await request(path+"/plan"));
   onClose();
  }catch(failure){
   const status=(failure as {status?:number}).status;
   setError(status===422?tripStayOrderError:status===409
    ?duplicate?"Refresh the Trip and review any unavailable links before duplicating this day."
     :"The Trip changed. Refresh it and review the new order before trying again."
    :"Couldn’t finish changing the order. Try again to get the latest itinerary.");
  }finally{setSaving(false);}
 }

 return <TripEditorDialog title={dialogTitle} busy={saving} onClose={onClose}>
    <form className="grid gap-4" onSubmit={event=>{event.preventDefault();void save();}}>
     {!complete&&!error&&<p role="status">Loading itinerary days…</p>}
     {complete&&!duplicate&&<label>Destination day
      <select data-autofocus className={tripField} value={destinationId}
       disabled={saving||committed} onChange={event=>setDestinationId(event.currentTarget.value)}>
       <option value="">Choose a day</option>
       {days.map((day,index)=>day.id!==dayId&&<option key={day.id} value={day.id}>{slotLabel(index)}</option>)}
      </select>
     </label>}
     {affected.length>0&&<section aria-label="Proposed order">
      <h3 className="font-medium">Proposed order</h3>
      <ul className="list-inside list-disc">{affected.map(({day,toOrder})=><li key={day.id}>
       {duplicate&&day.id===dayId?"Copy of ":""}{day.title||"Itinerary from Day "+(days.findIndex(row=>row.id===day.id)+1)} → {slotLabel(toOrder,targetCalendarOrder(day,toOrder))}
      </li>)}</ul>
     </section>}
     {fixed.length>0&&<div role="status">
      <p>Fixed Experience times and attendance stay the same.</p>
      <ul className="list-inside list-disc">{fixed.map(({hosted,conflict})=><li key={hosted.sectionId+":"+hosted.localId}>
       {hosted.title}{conflict==="outside-trip"?" · Outside the Trip dates":conflict==="different-day"?" · On a different itinerary day":""}
      </li>)}</ul>
     </div>}
     {error&&<p role="alert">{error}</p>}
     <div className="flex gap-3">
      <button type="submit" className="min-h-11 rounded border border-dashboard px-3"
       disabled={saving||(!committed&&!affected.length)}>{saving?"Saving…":committed?"Reload itinerary":duplicate?"Duplicate day":action==="swap"?"Swap days":"Move day"}</button>
      <button type="button" disabled={saving} className="min-h-11 underline" onClick={onClose}>Cancel</button>
     </div>
    </form>
 </TripEditorDialog>;
}

function TripDayOptions({children}:{children:(close:()=>void)=>React.ReactNode}){
  const details=useRef<HTMLDetailsElement>(null);
  const summary=useRef<HTMLElement>(null);
  const [opened,setOpened]=useState(false);
  useEffect(()=>{
    if(!opened)return;
    const dismiss=(event:PointerEvent)=>{
      const target=event.target;
      if(target instanceof Element&&!details.current?.contains(target)&&!target.closest('[role="dialog"]')&&details.current){
        details.current.open=false;
      }
    };
    document.addEventListener("pointerdown",dismiss);
    return ()=>document.removeEventListener("pointerdown",dismiss);
  },[opened]);
  function close(){
    if(details.current)details.current.open=false;
    summary.current?.focus({preventScroll:true});
  }
  return <details ref={details} className="z-10 shrink-0" onToggle={event=>setOpened(event.currentTarget.open)}
    onKeyDown={event=>{
      if(event.key==="Escape"&&opened&&event.target instanceof Node&&details.current?.contains(event.target)){
        event.stopPropagation();
        close();
      }
    }}>
    <summary ref={summary} role="button" aria-expanded={opened} title="Day options" className={tripAction+" size-11 cursor-pointer list-none px-0"}>
      <PencilLine size={17} aria-hidden="true"/><span className="sr-only">Day options</span>
    </summary>
    <div className={tripPanel+" absolute right-0 top-full mt-2 grid max-h-[55dvh] w-52 max-w-full gap-1 overflow-auto p-3"}>{children(close)}</div>
  </details>;
}

function TripChangeDayOne({trip,onSaved}:{trip:TripPlan;onSaved:(trip:TripPlan)=>void}){
 const [open,setOpen]=useState(false),[date,setDate]=useState(trip.startDate??"");
 const [complete,setComplete]=useState<TripPlan>(trip),[loading,setLoading]=useState(false),[checkedAll,setCheckedAll]=useState(trip.nextOrder===null),[confirm,setConfirm]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
 const scheduleDuration=Math.round((Date.parse((trip.endDate??trip.startDate??"")+"T00:00:00Z")-
   Date.parse((trip.startDate??"")+"T00:00:00Z"))/86400000)+1;
 const duration=Math.max(1,trip.sectionCount,scheduleDuration);
 function atDay(start:string,index:number){return new Date(Date.parse(start+"T00:00:00Z")+index*86400000).toISOString().slice(0,10);}
 async function show(){
  setDate(trip.startDate??"");setError("");setOpen(true);setCheckedAll(trip.nextOrder===null);
  if(trip.nextOrder===null)return;
  setLoading(true);
  try{
   let next:number|null=trip.nextOrder,sections=[...trip.sections],hostedDates=[...(trip.hostedDates??[])];
   while(next!==null){
    const query=new URLSearchParams({afterOrder:String(next),tripRevision:String(trip.tripRevision),collectionRevision:String(trip.collectionRevision)});
    const page:TripPlan=await request("trips/"+trip.tripId+"/plan?"+query);
    sections=[...sections,...page.sections];hostedDates=[...hostedDates,...(page.hostedDates??[])];next=page.nextOrder;
   }
   setComplete({...trip,sections,hostedDates,nextOrder:null});setCheckedAll(true);
  }catch{setError("Couldn’t load every day and hosted session. Refresh before changing the date.");}
  finally{setLoading(false);}
 }
 const proposedEnd=date?atDay(date,Math.max(0,duration-1)):"";
 const conflicts=date?(complete.hostedDates??[]).flatMap(hosted=>{
  const day=complete.sections.find(section=>section.id===hosted.sectionId);
  const conflict=tripDateConflict({startDate:date,endDate:proposedEnd,timeZone:trip.timeZone},hosted,day?.displayOrder??undefined);
  return conflict?[{hosted,conflict}]:[];
 }):[];
 async function save(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy||loading||!checkedAll||!date||date===trip.startDate)return;
  setBusy(true);setError("");
  try{
   const departure=trip.departureTime?{date,time:trip.departureTime,zone:trip.timeZone!}:undefined;
   const access=trip.startsAt?await request("trips/targets/"+trip.targetId):undefined;
   const payload={title:trip.title,expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    ...(access&&confirm?{expectedAccessRevision:access.accessRevision,confirmScheduleChange:true}:{}),
    schedule:{startDate:date,endDate:proposedEnd,timeZone:trip.timeZone!,...(departure&&{departure})}};
   const fingerprint=JSON.stringify(payload);
   if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
   await request("trips/"+trip.tripId,payload,undefined,"PATCH",attempt.current.key);
   onSaved(await request("trips/"+trip.tripId+"/plan"));setOpen(false);
  }catch(error){
   if((error as {status?:number}).status===409)setError("The Trip or access changed, or current guests need confirmation. Refresh and review the new schedule.");
   else setError("Couldn’t change Day 1. Check the date and departure time, then try again.");
  }finally{setBusy(false);}
 }
 return <>
  <button type="button" className="min-h-11 underline" onClick={()=>void show()}>Change Day 1 date</button>
  {open&&<TripEditorDialog title="Change Day 1 date" busy={busy} onClose={()=>setOpen(false)}>
    <form className="grid gap-4" onSubmit={event=>void save(event)}>
     <p className="text-sm text-dashboard-muted">The Trip departure date and day dates move together. Day count, time zone and departure time stay the same.</p>
     <label>Day 1 date<input data-autofocus type="date" required value={date} onChange={event=>setDate(event.target.value)} className={tripField}/></label>
     <section aria-label="Date preview" className="grid gap-2 rounded-lg border border-dashboard p-3">
      <h3 className="font-medium">Date preview</h3>
      {Array.from({length:Math.max(1,trip.sectionCount)},(_,index)=><p key={index}>Day {index+1}: {atDay(trip.startDate!,index)} → {date?atDay(date,index):"—"}</p>)}
     </section>
     {loading&&<p role="status">Checking hosted sessions…</p>}
     {conflicts.length>0&&<section role="status" className="rounded-lg border border-dashboard p-3">
      <h3 className="font-medium">Fixed hosted sessions need review</h3>
      <p>Their event times and attendance stay unchanged by this Trip date update.</p>
      <ul className="list-inside list-disc">{conflicts.map(({hosted,conflict})=><li key={hosted.targetId+":"+hosted.localId}>{hosted.title} — {conflict==="outside-trip"?"outside the proposed Trip dates":"on a different itinerary day"}</li>)}</ul>
     </section>}
     {trip.startsAt&&<label className="flex gap-2"><input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)}/>
      <span>Confirm the schedule change and notify current guests. Their participation remains unchanged.</span></label>}
     {error&&<p role="alert">{error}</p>}
      <div className="flex gap-3"><button type="submit" disabled={busy||loading||!checkedAll||!date||date===trip.startDate||(!!trip.startsAt&&!confirm)} className="min-h-11 rounded-lg border border-dashboard px-4">{busy?"Saving…":"Save new Day 1 date"}</button>
      <button type="button" disabled={busy} className="min-h-11 underline" onClick={()=>setOpen(false)}>Cancel</button></div>
    </form>
  </TripEditorDialog>}
 </>;
}

function TripSchedule({trip,onSaved}:{trip:TripPlan;onSaved:(trip:TripPlan)=>void}){
  const {t}=useTranslation();
  const [editing,setEditing]=useState(false);
  const [confirmChange,setConfirmChange]=useState(false);
  const [review,setReview]=useState(false);
  const [date,setDate]=useState(trip.startDate??"");
  const [end,setEnd]=useState(trip.endDate??"");
  const [zone,setZone]=useState(trip.timeZone??"");
  const [groupOrigin,setGroupOrigin]=useState(trip.groupOrigin??"");
  const [time,setTime]=useState(trip.departureTime??"");
  const [offset,setOffset]=useState(trip.departureOffset??"");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  const conflicts=(trip.hostedDates??[]).filter(hosted=>tripDateConflict({startDate:date,endDate:end,timeZone:zone},hosted));
  const scheduleChanged=date!==(trip.startDate??"")||end!==(trip.endDate??"")||zone!==(trip.timeZone??"")||
    time!==(trip.departureTime??"")||offset!==(trip.departureOffset??"");
  const newStart=(next:string)=>{
    if(!next){setEnd("");setTime("");setOffset("");}
    else if(date&&end&&end>=date){
      const days=Date.parse(end+"T00:00:00Z")-Date.parse(date+"T00:00:00Z");
      setEnd(new Date(Date.parse(next+"T00:00:00Z")+days).toISOString().slice(0,10));
    }else setEnd(next);
    setDate(next);
  };
  const scheduleLabel=(first:string|null,last:string|null,departure:string|null|undefined,timezone:string|null)=>
    first?[first,last&&first!==last?"to "+last:null,departure,timezone].filter(Boolean).join(" "):"Dates to be decided";
  async function save(){
    setBusy(true);setError("");
    try{
      const schedule=date?{startDate:date,endDate:end,timeZone:zone,
        ...(time&&{departure:{date,time,zone,offset:offset||undefined}})}:null;
      const access=confirmChange?await request("trips/targets/"+trip.targetId):undefined;
      const origin=groupOrigin.trim()||null;
      const payload={title:trip.title,expectedTripRevision:trip.tripRevision,
        ...(access?{expectedAccessRevision:access.accessRevision,confirmScheduleChange:true}:{}),
        expectedCollectionRevision:trip.collectionRevision,schedule,
        ...(origin!==(trip.groupOrigin??null)&&{groupOrigin:origin})};
      const fingerprint=JSON.stringify(payload);
      if(attempt.current?.fingerprint!==fingerprint) attempt.current={fingerprint,key:crypto.randomUUID()};
      await request("trips/"+trip.tripId,payload,undefined,"PATCH",attempt.current.key);
      onSaved(await request("trips/"+trip.tripId+"/plan"));
      setEditing(false);
      setReview(false);
    }catch{
      setError(t("trips.scheduleError","Couldn’t save the schedule. Check the dates, time zone and UTC offset, then try again."));
    }finally{setBusy(false);}
  }
  return <><button type="button" className={tripAction} onClick={()=>{
    setGroupOrigin(trip.groupOrigin??"");setDate(trip.startDate??"");setEnd(trip.endDate??"");setZone(trip.timeZone??"");
    setTime(trip.departureTime??"");setOffset(trip.departureOffset??"");setConfirmChange(false);setReview(false);setError("");setEditing(true);
  }}>
    {t("trips.editDeparture","Edit departure")}
  </button>
  {editing&&<TripEditorDialog title={review?"Review departure change":"Edit departure"} onClose={()=>{if(!busy)setEditing(false);}}>
    {review?<div className="grid gap-3">
      <TripField label="Current departure">{scheduleLabel(trip.startDate,trip.endDate,trip.departureTime,trip.timeZone)}</TripField>
      <TripField label="Proposed departure">{scheduleLabel(date,end,time,zone)}</TripField>
      {date&&<section aria-label="Affected itinerary dates"><h3 className="font-semibold">Itinerary dates</h3><ol className="max-h-48 list-decimal overflow-auto pl-6">
        {Array.from({length:trip.sectionCount},(_,index)=>{const shift=(day:string)=>new Date(Date.parse(day+"T00:00:00Z")+index*86400000).toISOString().slice(0,10);
          return <li key={index}>Day {index+1}: {trip.startDate?shift(trip.startDate)+" → ":""}{shift(date)}</li>;})}
      </ol></section>}
      {!!conflicts.length&&<p role="status">Fixed hosted sessions to review: {[...new Set(conflicts.map(hosted=>hosted.title))].join(", ")}. Their dates and attendance stay unchanged.</p>}
      {trip.startsAt&&<label><input type="checkbox" checked={confirmChange} onChange={event=>setConfirmChange(event.target.checked)}/> Keep existing places and notify participants if the schedule changes</label>}
      {error&&<p role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} className={tripAction} onClick={()=>setReview(false)}>Back to departure</button>
        <button type="button" disabled={busy} className={tripAction} onClick={()=>setEditing(false)}>Cancel</button>
        <button type="button" disabled={busy} className={tripAction} onClick={()=>void save()}>Apply departure change</button>
      </div>
    </div>:<form className="grid gap-3" onSubmit={event=>{event.preventDefault();if(scheduleChanged)setReview(true);else void save();}}>
    <label>{t("trips.start","Start date")} <input type="date" className={tripField} value={date} onChange={event=>newStart(event.target.value)}/></label>
    {date&&<>
      <label>{t("trips.end","End date")} <input type="date" className={tripField} min={date} value={end} required onChange={event=>setEnd(event.target.value)}/></label>
      <label>{t("trips.departure","Departure time (optional)")} <input type="time" className={tripField} value={time} onChange={event=>{setTime(event.target.value);setOffset("");}}/></label>
      <TripTimeZoneField searchable label={t("trips.zone","Time zone")} value={zone} onChange={value=>{setZone(value);setOffset("");}}/>
      {time&&<label>{t("trips.offset","UTC offset for repeated local times")} <input className={tripField} placeholder="+08:00" value={offset} onChange={event=>setOffset(event.target.value)}/></label>}
    </>}
    <label className="grid gap-1">Group departure area (optional)
      <input value={groupOrigin} maxLength={120} aria-describedby={"group-origin-help-"+trip.tripId}
        onChange={event=>setGroupOrigin(event.currentTarget.value)} className={tripField}/>
    </label>
    <p id={"group-origin-help-"+trip.tripId} className="text-sm text-dashboard-muted">
      Use a city or region. Put exact meetup details in Meeting details.
    </p>
    {conflicts.length>0&&<div role="status" className="rounded-lg border p-3">
      <p>These hosted experiences fall outside the proposed Trip dates. Extend the date range or adjust the itinerary.</p>
      <ul>{[...new Set(conflicts.map(hosted=>hosted.title))].map(title=><li key={title}>{title}</li>)}</ul>
    </div>}
    {!!error&&<p role="alert">{error}</p>}
    <div className="flex justify-end gap-2">
      <button type="button" disabled={busy} className={tripAction} onClick={()=>setEditing(false)}>{t("trips.cancel","Cancel")}</button>
      <button type="submit" disabled={busy} className={tripAction}>{t("trips.saveSchedule","Save schedule")}</button>
    </div>
    </form>}
  </TripEditorDialog>}</>;
}

function TripAccess({targetId,timed,summary,onSummary,onChanged,onRosterChange,onDeleted,onOpenShare,activeTab:tab="manage"}:{targetId:string;timed:boolean;
  summary?:TripSummary;onSummary:(summary:TripSummary)=>void;
  onChanged:()=>void;onRosterChange:()=>void;onDeleted:()=>void;onOpenShare:()=>void;activeTab?:"people"|"share"|"manage"}){
  const [confirmCancel,setConfirmCancel]=useState(false);
  const [confirmEndEarly,setConfirmEndEarly]=useState(false);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const departed=!!summary?.startsAt&&Date.parse(summary.startsAt)<=Date.now();
  const hasOutcome=summary?.cancelled||summary?.endedEarly||summary?.completed;
  const closed=hasOutcome||summary?.archived;
  return <section className={"grid gap-4 p-4 sm:p-5 "+tripPanel} aria-label="Trip management">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">{tab==="people"?"Guests":tab==="share"?"Share Trip":"Manage Trip"}</h2>
      {tab==="share"&&summary&&<span className="rounded-full border border-dashboard-border px-3 py-1 text-sm">
        {summary.archived?"Archived":tripVisibilityLabel(summary)}
      </span>}
    </div>
    {error&&<p role="alert">Couldn’t update this trip. Refresh and try again.</p>}
    {summary?.cancelled&&<p role="status">This trip was cancelled.</p>}
    {summary?.endedEarly&&!summary.cancelled&&<p role="status">This trip ended early. Confirmed places and trip history are retained.</p>}
    {summary?.completed&&<p role="status">This Trip is complete.</p>}
    {summary&&!summary.archived&&hasOutcome&&!summary.published&&<p role="status">This Trip is a private draft.</p>}
    {tab==="manage"&&summary&&<TripLifecycleControls summary={summary}
      onSaved={action=>{
        if(action==="delete"){onDeleted();return;}
        onChanged();
      }} onConflict={onChanged}/>}
    {tab==="manage"&&summary?.owner&&!closed&&<div className={"grid gap-3 border-t pt-4 "+workspaceLine}>
      <button type="button" className={tripAction+" justify-self-start"} disabled={busy} onClick={event=>{
        event.currentTarget.focus({preventScroll:true});
        setError(false);
        if(departed)setConfirmEndEarly(true);else setConfirmCancel(true);
      }}>{departed?"End Trip early":"Cancel trip"}</button>
      {(confirmEndEarly||confirmCancel)&&<TripEditorDialog title={confirmEndEarly?"End Trip early?":"Cancel Trip?"}
        busy={busy} onClose={()=>{setConfirmEndEarly(false);setConfirmCancel(false);setError(false);}}>
        <p>{confirmEndEarly
          ?"New participation will close, confirmed places and history will stay intact, and guests will be notified."
          :"Everyone with a confirmed place or pending request will be notified."}</p>
        {error&&<p role="alert">Couldn’t update this trip. Refresh and try again.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={tripAction} disabled={busy} onClick={()=>{setConfirmEndEarly(false);setConfirmCancel(false);setError(false);}}>
            {confirmEndEarly?"Keep Trip open":"Keep trip"}
          </button>
          <button type="button" className={tripAction+" bg-red-800"} disabled={busy} onClick={async()=>{
            if(busy)return;
            setBusy(true);setError(false);
            try{
              onSummary(await request("trips/targets/"+targetId+(confirmEndEarly?"/end-early":"/cancel"),{
                expectedRevision:summary.revision,expectedAccessRevision:summary.accessRevision,confirm:true,
              }));
              setConfirmEndEarly(false);setConfirmCancel(false);onChanged();
            }catch{setError(true);}
            finally{setBusy(false);}
          }}>{confirmEndEarly?"Confirm End Trip early":"Confirm cancellation"}</button>
        </div>
      </TripEditorDialog>}
    </div>}
    {tab==="manage"&&summary?.owner&&!summary.archived&&<TripCard title="Team">
      {summary.audience==="invited"
        ?<SharePanel key={summary.accessRevision} data={{targetId,revision:summary.accessRevision,audience:summary.audience,
          published:summary.published}} reload={onChanged} subject="trip" editorOnly/>
        :<div className="grid gap-2">
          <p>Choose Invited people in Share to manage editor access.</p>
          <button type="button" className={tripAction+" justify-self-start"} onClick={onOpenShare}>Open Share</button>
        </div>}
    </TripCard>}
    {tab==="people"&&summary?.owner&&(timed?<>
      <Roster key={summary.revision+":"+summary.accessRevision} targetId={targetId} accessRevision={summary.accessRevision}
        tripWorkspace onRosterChange={onRosterChange} readOnly={closed||summary.restored}/>
      {!closed&&<div className="flex items-center justify-between gap-2 border-t border-dashboard-border pt-4">
        <span className="text-sm">Participation settings</span>
        <TripParticipationSettings key={summary.revision} summary={summary} onSaved={value=>{onSummary(value);onChanged();}}/>
      </div>}
    </>:<p>Set a departure time and time zone to enable participation.</p>)}
    {tab==="share"&&summary?.archived&&<p>Restore this Trip to create new share links or invitations.</p>}
    {tab==="share"&&summary?.owner&&!summary.archived&&<SharePanel key={summary.accessRevision} data={{
      targetId,revision:summary.accessRevision,audience:summary.audience,published:summary.published,
    }} reload={onChanged} allowPublic subject="trip">
      {summary.audience==="public"&&summary.published&&summary.publiclyVisible!==false&&summary.handle&&<TripPublicShare url={window.location.origin+"/"+encodeURIComponent(summary.handle)+"/guides/trips/"+targetId}/>}
    </SharePanel>}
  </section>;
}

function TripDayEditor({trip,day,onOpen,onSaved}:{
  trip:TripPlan;day:TripPlan["sections"][number];onOpen:()=>void;onSaved:(plan:TripPlan)=>void;
}){
  const [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  return <>
  <button className={tripDayOption} type="button" onClick={()=>{setFailed(false);onOpen();setEditing(true);}}>Edit day</button>
  {editing&&<TripEditorDialog title="Edit day" busy={busy} onClose={()=>setEditing(false)}>
  <form className="grid gap-3" onSubmit={async event=>{
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    const path="trips/"+trip.tripId;
    try{
      const saved=await request(path+"/days/"+day.id,{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,
        title:String(form.get("title")??"").trim(),description:String(form.get("description")??"").trim()||null,
      },undefined,"PATCH");
      const title=String(form.get("title")??"").trim();
      const description=String(form.get("description")??"").trim()||null;
      setEditing(false);
      onSaved({...trip,collectionRevision:saved.collectionRevision,
        sections:trip.sections.map(row=>row.id===day.id?{...row,title,description}:row)});
    }catch{setFailed(true);}
    finally{setBusy(false);}
  }}>
    <label>Day title <input name="title" data-autofocus defaultValue={day.title} maxLength={200} className={tripField}/></label>
    <label>Day notes <textarea name="description" defaultValue={day.description??""} maxLength={20000} className={tripField}/></label>
    {failed&&<p role="alert">Couldn’t save this day. Refresh and try again.</p>}
    <div className="flex justify-end gap-2">
      <button className={tripAction} type="button" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button>
      <button className={tripAction+" bg-blue-800"} disabled={busy}>Save day</button>
    </div>
  </form></TripEditorDialog>}</>;
}

function TripPracticalVisibility({trip,section,onSaved}:{
  trip:TripPlan;section:"stay"|"transport"|"tips";onSaved:(plan:TripPlan)=>void;
}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  return <div className={tripPanel+" px-4 py-2"}>
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={trip.publicSections[section]} disabled={busy} onChange={async event=>{
        const visible=event.currentTarget.checked;
        setBusy(true);setError(false);
        try{
          await request("trips/"+trip.tripId,{
            title:trip.title,expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
            schedule:trip.startDate&&trip.endDate&&trip.timeZone?{
              startDate:trip.startDate,endDate:trip.endDate,timeZone:trip.timeZone,
              ...(trip.departureTime?{departure:{date:trip.startDate,time:trip.departureTime,zone:trip.timeZone,
                ...(trip.departureOffset?{offset:trip.departureOffset}:{})}}:{}),
            }:null,
            publicSections:{...trip.publicSections,[section]:visible},
          },undefined,"PATCH");
          onSaved(await request("trips/"+trip.tripId+"/plan"));
        }catch{setError(true);}
        finally{setBusy(false);}
      }}/>Show on public page
    </label>
    {error&&<p role="alert">Couldn’t update public visibility. Try again.</p>}
  </div>;
}

type TripSearchSource="recommendations"|"experiences"|"saved"|"lists";
type TripChoice={title:string}&({collectionId:string;recommendationId:string;listTitle:string;handle:string}|
  {targetId:string;detail:string|null;kind:"catalogItem"|"experience"|"list"});

function TripDayContent({trip,day,onSaved,panel,stayDays,active,adding,closeAdd}:{
  trip:TripPlan;day:TripPlan["sections"][number];onSaved:(plan:TripPlan)=>void;panel:TripPlanPanel;
  stayDays?:readonly {id:string;label:string}[];
  active:boolean;adding:boolean;closeAdd:()=>void;
}){
  const [error,setError]=useState(false);
  const [saving,setSaving]=useState(false);
  const [search,setSearch]=useState("");
  const [placeSearch,setPlaceSearch]=useState("");
  const places=useGooglePlaceResults(placeSearch);
  const [source,setSource]=useState<TripSearchSource>("recommendations");
  const [choices,setChoices]=useState<TripChoice[]>();
  const [replaceLocalId,setReplaceLocalId]=useState<string|null>(null);
  const [placeEditor,setPlaceEditor]=useState<Extract<GuidePlanSection["blocks"]["items"][number],{kind:"place"}>|null|false>(false);
  const addingEntry=active&&panel==="itinerary"&&adding;
  const replacingEntry=active&&panel==="itinerary"&&replaceLocalId!==null;
  function closePicker(){
    closeAdd();
    setPlaceEditor(false);
    setReplaceLocalId(null);
    setChoices(undefined);
    setSearch("");
    setPlaceSearch("");
    setSource("recommendations");
    setError(false);
  }

  async function addRecommendation(choice:TripChoice){
    const selection="recommendationId" in choice
      ?{collectionId:choice.collectionId,recommendationId:choice.recommendationId}
      :{targetId:choice.targetId,fromSaved:source==="saved"};
    if(saving)return;
    setSaving(true);
    setError(false);
    const path="trips/"+trip.tripId;
    try{
      const receipt=await request(path+"/days/"+day.id+"/recommendations",{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,
        ...selection,
      });
      const query=day.displayOrder>0?"?"+new URLSearchParams({afterOrder:String(day.displayOrder-1),
        tripRevision:String(trip.tripRevision),collectionRevision:String(receipt.collectionRevision)}):"";
      const updated:TripPlan=await request(path+"/plan"+query);
      const changed=updated.sections.find(section=>section.id===day.id);
      if(!changed)throw Error("Trip day changed");
      onSaved({...trip,collectionRevision:updated.collectionRevision,
        hostedDates:[...(trip.hostedDates??[]).filter(hosted=>hosted.sectionId!==day.id),
          ...(updated.hostedDates??[]).filter(hosted=>hosted.sectionId===day.id)],
        sections:trip.sections.map(section=>section.id===day.id?changed:section)});
      closePicker();
    }catch{setError(true);}
    finally{setSaving(false);}
  }
  async function replaceHostedLink(localId:string,choice:Extract<TripChoice,{targetId:string}>){
    if(choice.kind!=="experience"||saving)return;
    if(!window.confirm("Replace this hosted session in the Trip? The Experience event and its attendance will stay unchanged. Confirm the move to this session."))return;
    setSaving(true);setError(false);
    try{
      const receipt=await request("trips/"+trip.tripId+"/days/"+day.id+"/recommendations/replace",{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,localId,
        targetId:choice.targetId,fromSaved:source==="saved",confirmMove:true,
      });
      const query=day.displayOrder>0?"?"+new URLSearchParams({afterOrder:String(day.displayOrder-1),
        tripRevision:String(trip.tripRevision),collectionRevision:String(receipt.collectionRevision)}):"";
      const updated:TripPlan=await request("trips/"+trip.tripId+"/plan"+query);
      const changed=updated.sections.find(section=>section.id===day.id);
      if(!changed)throw Error("Trip day changed");
      onSaved({...trip,collectionRevision:updated.collectionRevision,
        hostedDates:[...(trip.hostedDates??[]).filter(hosted=>hosted.sectionId!==day.id),
          ...(updated.hostedDates??[]).filter(hosted=>hosted.sectionId===day.id)],
        sections:trip.sections.map(section=>section.id===day.id?changed:section)});
      closePicker();
    }catch{setError(true);}
    finally{setSaving(false);}
  }
  async function saveDay(_id:string,blocks:unknown){
    if(saving)return false;
    setSaving(true);
    setError(false);
    try{
      const parsed=guideReadableBlocksSchema.parse(blocks);
      const receipt=await request("trips/"+trip.tripId+"/days/"+day.id+"/blocks",{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,blocks:parsed,
      },undefined,"PUT");
      onSaved({...trip,collectionRevision:receipt.collectionRevision,
        hostedDates:trip.hostedDates?.filter(hosted=>hosted.sectionId!==day.id||parsed.items.some(item=>item.localId===hosted.localId)),
        sections:trip.sections.map(row=>row.id===day.id?{...row,blocks:parsed}:row)});
      return true;
    }catch{
      setError(true);
      return false;
    }finally{setSaving(false);}
  }
  async function saveTripPlace(place:GuideDayPlace,timeLabel:GuideTimeLabel|null=null){
    const localId=place.localId;
    const existing=day.blocks.items.some(item=>item.localId===localId);
    const items=existing?day.blocks.items.map(item=>item.localId===localId&&item.kind==="place"?{...item,timeLabel,place:{...place,localId}}:item):
      [...day.blocks.items,{kind:"place" as const,localId,timeLabel:null,place:{...place,localId}}];
    const saved=await saveDay(day.id,{...day.blocks,items});
    if(saved&&!existing)closePicker();
    return saved;
  }
  function withItems(items:GuidePlanSection["blocks"]["items"]){
    const ids=new Set([...items,...day.blocks.stay.accommodations,...day.blocks.activities.activities,
      ...day.blocks.packingList.items,...day.blocks.preTasks.items].map(item=>item.localId));
    void saveDay(day.id,{...day.blocks,items,budget:{...day.blocks.budget,entries:day.blocks.budget.entries.filter(row=>ids.has(row.localId))},
      transport:{segments:day.blocks.transport.segments.filter(leg=>ids.has(leg.fromLocalId)&&ids.has(leg.toLocalId))}});
  }
  function resolveHostedIdea(item:GuidePlanSection["blocks"]["items"][number],action:"idea"|"unlink"){
    if(item.kind!=="experience"||saving)return;
    const prompt=action==="idea"
      ?"Keep this hosted session as an itinerary idea? Its Trip link will be removed; the Experience and attendance remain unchanged."
      :"Remove this hosted session link from the Trip? The Experience and attendance remain unchanged.";
    if(!window.confirm(prompt))return;
    const items=action==="idea"
      ?day.blocks.items.map(row=>row.localId===item.localId?{kind:"note" as const,localId:row.localId,timeLabel:row.timeLabel,text:"Idea: "+item.snapshot.title}:row)
      :day.blocks.items.filter(row=>row.localId!==item.localId);
    void saveDay(day.id,{...day.blocks,items,
      budget:{...day.blocks.budget,entries:day.blocks.budget.entries.filter(row=>row.localId!==item.localId)},
      transport:{segments:day.blocks.transport.segments.filter(leg=>leg.fromLocalId!==item.localId&&leg.toLocalId!==item.localId)}});
  }
  return <div className="mt-2 grid gap-3">
    {error&&!addingEntry&&!replacingEntry&&<p role="alert">Couldn’t save these changes. Refresh the Trip and try again.</p>}
    {panel==="itinerary"&&<>
      {!day.blocks.items.length&&<p className="rounded-xl border border-dashed border-dashboard-border px-3 py-4 text-sm text-dashboard-muted">
        Add a place, an Experience, a recommendation or a note.
      </p>}
      <ol className="divide-y divide-[var(--dash-border)]">{day.blocks.items.map((item,index)=>{
        const hosted=item.kind==="experience"?(trip.hostedDates??[]).find(row=>row.sectionId===day.id&&row.localId===item.localId):undefined;
        const conflict=hosted?tripDateConflict(trip,hosted,day.displayOrder):null;
        return <TripItineraryRow key={item.localId} dayId={day.id} item={item}
          actions={<details className="relative shrink-0">
            <summary aria-label={"Options for "+tripEntryTitle(item)} className={tripAction+" list-none cursor-pointer"}>
              <span aria-hidden="true">⋯</span>
            </summary>
            <div className={tripPanel+" absolute right-0 top-full z-20 mt-1 grid w-40 gap-2 p-3"}>
              {item.kind==="place"&&<button type="button" disabled={saving} className={tripAction} onClick={()=>setPlaceEditor(item)}>Edit place</button>}
              {index>0&&<button type="button" disabled={saving} className={tripAction} aria-label={"Move entry "+(index+1)+" up"} onClick={()=>{
                const items=[...day.blocks.items];[items[index-1],items[index]]=[items[index],items[index-1]];
                withItems(items);
              }}>Move up</button>}
              <label className="text-sm">Time <input className={tripField} key={String(item.timeLabel)} maxLength={20}
                defaultValue={item.timeLabel??""} disabled={saving}
                onBlur={event=>{
                  const input=event.currentTarget;
                  const timeLabel=normalizeTimeLabel(input.value);
                  if(input.value.trim()&&!timeLabel){input.value=item.timeLabel??"";return;}
                  input.value=timeLabel??"";
                  if(timeLabel!==item.timeLabel)
                  withItems(day.blocks.items.map(row=>row.localId===item.localId?{...row,timeLabel}:row));}}/></label>
              <button type="button" className={tripAction} disabled={saving}
                onClick={()=>withItems(day.blocks.items.filter(row=>row.localId!==item.localId))}>Remove</button>
            </div>
          </details>}>
          {conflict&&item.kind==="experience"&&<div className="mt-2 grid gap-1 rounded-lg border border-amber-400/50 p-2 text-sm">
            <p role="status">Fixed hosted session {conflict==="outside-trip"?"falls outside the Trip dates.":"takes place on a different itinerary day."} Its event time and attendance stay unchanged.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saving} className={tripAction} onClick={()=>{setReplaceLocalId(item.localId);setSource("experiences");setChoices(undefined);setSearch("");}}>Choose replacement</button>
              <button type="button" disabled={saving} className={tripAction} onClick={()=>resolveHostedIdea(item,"idea")}>Keep as idea</button>
              <button type="button" disabled={saving} className={tripAction} onClick={()=>resolveHostedIdea(item,"unlink")}>Remove hosted link</button>
            </div>
          </div>}
        </TripItineraryRow>;
      })}</ol>
      {active&&placeEditor&&<TripEditorDialog title="Edit place" busy={saving} onClose={()=>setPlaceEditor(false)}>
        <TripManualPlaceForm initial={placeEditor.place} initialTime={placeEditor.timeLabel} canEditPhotos={trip.canManage}
          onSave={saveTripPlace} onCancel={()=>setPlaceEditor(false)}/>
      </TripEditorDialog>}
    </>}
    {(addingEntry||replacingEntry)&&<TripEditorDialog title={replacingEntry?"Choose replacement session":"Add to Day "+(day.displayOrder+1)}
      onClose={()=>{if(!saving)closePicker();}}>
      {error&&<p role="alert">Couldn’t update this day. Check the Trip and try again.</p>}
      {addingEntry&&<>
        <section aria-label="Find a mapped place" className="grid gap-2">
          <label>Find a mapped place <input type="search" className={tripField} value={placeSearch} maxLength={120}
            onChange={event=>setPlaceSearch(event.target.value)}/></label>
          <button type="button" className={tripAction+" justify-self-start"} disabled={saving} onClick={()=>setPlaceEditor(null)}>Add manual place</button>
          {placeEditor===null&&<TripManualPlaceForm canEditPhotos={trip.canManage} onSave={saveTripPlace} onCancel={()=>setPlaceEditor(false)}/>}
          {placeSearch.trim()&&places.length===0&&<p role="status">No mapped places match. Add a manual place or coordinates.</p>}
          <ul className="grid gap-2">{places.map(place=><li key={place.placeId} className="flex flex-wrap items-center gap-2">
            <span>{place.name}{place.formattedAddress&&" · "+place.formattedAddress}</span>
            <button type="button" className={tripAction} disabled={saving} onClick={()=>{
              const localId=crypto.randomUUID();
              void saveDay(day.id,{...day.blocks,items:[...day.blocks.items,{kind:"place",localId,timeLabel:null,
                place:{localId,placeId:place.placeId,name:place.name,formattedAddress:place.formattedAddress,types:place.types,
                  geometry:place.lat!==null&&place.lng!==null?{location:{lat:place.lat,lng:place.lng}}:null,
                  tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,
                  source:"google",verified:true}}]}).then(saved=>{if(saved)closePicker();});
            }}>Add mapped place</button>
          </li>)}</ul>
        </section>
        <form className="grid gap-2 border-t border-dashboard-border pt-3" onSubmit={event=>{
          event.preventDefault();
          const form=event.currentTarget;
          const data=new FormData(form),text=String(data.get("note")??"").trim(),timeLabel=String(data.get("time")??"")||null;
          if(!text)return;
          const id=crypto.randomUUID();
          const item=data.get("kind")==="place"
            ?{kind:"place" as const,localId:id,timeLabel,place:{localId:id,placeId:id,name:text,formattedAddress:null,
              geometry:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,
              budgetAmount:null,budgetCurrency:null,source:"manual" as const,verified:false}}
            :{kind:"note" as const,localId:id,timeLabel,text};
          void saveDay(day.id,{...day.blocks,items:[...day.blocks.items,item]}).then(saved=>{if(saved)closePicker();});
        }}>
          <label>Entry type <select name="kind" className={tripField}><option value="note">Note</option><option value="place">Place</option></select></label>
          <label>Place name or note <input name="note" required maxLength={500} className={tripField}/></label>
          <label>Time <input name="time" type="time" className={tripField}/></label>
          <button disabled={saving} className={tripAction+" justify-self-start"}>Add itinerary entry</button>
        </form>
      </>}
        <form className="grid gap-2 border-t border-dashboard-border pt-3" onSubmit={async event=>{
          event.preventDefault();
          if(saving)return;
          setSaving(true);
          setError(false);
          setChoices(undefined);
          try{
            const result=await request("trips/"+trip.tripId+"/recommendations?"+new URLSearchParams({query:search.trim(),source}));
            setChoices(result.items);
          }catch{setError(true);}
          finally{setSaving(false);}
        }}>
          <label>Search in <select className={tripField} value={source} disabled={saving||replacingEntry} onChange={event=>{
            setSource(event.target.value as TripSearchSource);setChoices(undefined);
          }}>
            <option value="recommendations">Public recommendations</option>
            <option value="experiences">Hosted experiences</option>
            <option value="saved">My Saved</option>
            <option value="lists">Public lists</option>
          </select></label>
          <label>{source==="recommendations"?"Find a public recommendation":"Find items to add"} <input type="search" className={tripField} value={search} minLength={2} maxLength={120} required
            onChange={event=>{setSearch(event.target.value);setChoices(undefined);}}/></label>
          <button type="submit" className={tripAction+" justify-self-start"} disabled={saving}>{source==="recommendations"?"Search recommendations":"Search"}</button>
        </form>
        {choices?.length===0&&<p role="status">No matching items.</p>}
        {!!choices?.length&&<ul className="grid gap-2">{choices.map(choice=><li key={"recommendationId" in choice?choice.collectionId+":"+choice.recommendationId:choice.targetId}
          className="flex flex-wrap items-center gap-2">
          <span>{choice.title}{" "}
            <span className="text-dashboard-muted">{"recommendationId" in choice
              ? "· "+choice.listTitle+" by @"+choice.handle
              :choice.detail&&"· "+choice.detail}</span>
          </span>
          {replaceLocalId&&"targetId" in choice&&choice.kind==="experience"
            ?<button type="button" className={tripAction} disabled={saving} onClick={()=>void replaceHostedLink(replaceLocalId,choice)}>Replace hosted session</button>
            :<button type="button" className={tripAction} disabled={saving} onClick={()=>void addRecommendation(choice)}>Add to day</button>}
        </li>)}</ul>}
      <button type="button" className={tripAction} disabled={saving} onClick={closePicker}>Close</button>
    </TripEditorDialog>}
      {panel==="checklists"&&(["packingList","preTasks"] as const).map(key=><section key={key}>
        <h4>{key==="packingList"?"Packing list":"Before the Trip"}</h4>
        <ul>{day.blocks[key].items.map(item=><li key={item.localId}><label>
          <input type="checkbox" checked={item.done} disabled={saving} onChange={event=>void saveDay(day.id,{...day.blocks,
            [key]:{items:day.blocks[key].items.map(row=>row.localId===item.localId?{...row,done:event.target.checked}:row)}})}/>
          {item.label}
        </label></li>)}</ul>
        <form onSubmit={event=>{
          event.preventDefault();
          const form=event.currentTarget,label=String(new FormData(form).get("label")??"").trim();
          if(label)void saveDay(day.id,{...day.blocks,[key]:{items:[...day.blocks[key].items,{localId:crypto.randomUUID(),label,done:false}]}})
            .then(saved=>{if(saved)form.reset();});
        }}><input name="label" aria-label={key==="packingList"?"Packing item":"Pre-trip task"} required maxLength={500}/>
          <button disabled={saving}>Add</button>
        </form>
      </section>)}
      {panel!=="itinerary"&&panel!=="checklists"&&<GuidePracticalDay section={panel} day={day}
        heading={"Day "+(day.displayOrder+1)} readOnly={false} allowDayTips
        allowStandaloneExpenses={import.meta.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES==="true"} stayDays={stayDays} saveDay={saveDay}/>}
  </div>;
}
