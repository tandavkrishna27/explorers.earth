import {useState} from "react";
import {Link,useNavigate} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {TRIP_TOP_PICKS_LIMIT} from "../../../../tunes/shared/phase1/trips";
import type {TopPickModel} from "../shared/category/models";
import TopPicksManager from "../shared/topPicks/TopPicksManager";
import type {Audience} from "../../../../tunes/shared/phase1/access";
import Switch from "../../components/ui/Switch";
import {SharePanel} from "../Phase1/SharePanel";
import {request} from "../Phase1/shareEntry";
import TopPicksHero from "../shared/topPicks/TopPicksHero";
import ListingCardMenu,{listingMenuItemClass} from "../shared/category/ListingCardMenu";
import {listingCardClass,listingCompactHeaderClass,listingControlsClass,listingCreateClass,listingDraftClass,listingGridClass,
  listingPublicClass,listingStatusClass,listingTitleClass} from "../shared/category/listingPresentation";
import {createTripPath,tripListingPath} from "./GuideTripDashboardActions";
import TripCoverImage from "./TripCoverImage";

export type OwnedTripCard={
  tripId:string;title:string;startDate:string|null;endDate:string|null;
  destinationLabels?:string[]|null;coverMediaId?:string|null;audience?:Audience|null;
  published?:boolean;publiclyVisible?:boolean;cancelled?:boolean;endedEarly?:boolean;archived?:boolean;completed?:boolean;
};

function tripStatus(trip:OwnedTripCard){
  if(trip.archived)return "Archived";
  if(trip.cancelled)return "Cancelled";
  if(trip.endedEarly)return "Ended early";
  if(trip.completed)return "Completed";
  if(!trip.published)return "Draft";
  if(trip.audience==="public")return trip.publiclyVisible?"Public":"Hidden";
  return trip.audience==="link"?"Link only":"Invited only";
}

function tripDates(trip:OwnedTripCard){
  if(!trip.startDate)return "Dates to be decided";
  return trip.endDate&&trip.endDate!==trip.startDate?trip.startDate+" – "+trip.endDate:trip.startDate;
}

function tripImage(trip:OwnedTripCard){
  return trip.coverMediaId?"/api/explorers/v1/media/"+encodeURIComponent(trip.coverMediaId)+"/content":null;
}

type TripCardAccess={
  targetId:string;accessRevision:number;audience:Audience;published:boolean;owner:boolean;archived?:boolean;
};

function TripListingCard({trip,onChanged}:{trip:OwnedTripCard;onChanged:()=>void}){
  const navigate=useNavigate();
  const {t}=useTranslation();
  const [access,setAccess]=useState<{details:TripCardAccess;initialAudience?:Audience}>();
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const path=tripListingPath+"/"+trip.tripId;
  const status=tripStatus(trip);
  const canChangeVisibility=!trip.archived&&trip.audience!=null&&typeof trip.published==="boolean";

  async function openVisibility(publish?:boolean){
    if(loading||access||!canChangeVisibility)return;
    setLoading(true);
    setFailed(false);
    try{
      const plan:{targetId:string}=await request("trips/"+encodeURIComponent(trip.tripId)+"/plan");
      const details:TripCardAccess=await request("trips/targets/"+encodeURIComponent(plan.targetId));
      if(!details.owner||details.archived)throw new Error("Trip visibility is unavailable");
      const initialAudience=publish===undefined?undefined:publish?(details.audience==="invited"?"invited":"public"):"private";
      setAccess({details,initialAudience});
    }catch{
      setFailed(true);
    }finally{setLoading(false);}
  }

  return <article className={listingCardClass+" border-white/[.09]"}>
    <div className={listingCompactHeaderClass}>
      <Link className={listingTitleClass+" col-start-1 row-start-1"} to={path}
        title={trip.title.length>47?trip.title:undefined}>{trip.title}</Link>
      <div className={listingControlsClass}>
        <span className={listingStatusClass+" "+(status==="Public"?listingPublicClass:listingDraftClass)}>{status}</span>
        {canChangeVisibility&&<span className="relative z-10 hidden md:inline-flex"
          onPointerDown={event=>{if(event.target instanceof HTMLElement)event.target.closest("button")?.focus({preventScroll:true});}}>
          <Switch checked={trip.published===true} ariaLabel={"Published: "+trip.title}
            onChange={published=>void openVisibility(published)}/>
        </span>}
      </div>
      <ListingCardMenu className="col-start-2 row-start-1" label={t("dashboard.wp3a.card.more",{name:trip.title})}>{close=><>
        <button role="menuitem" type="button" className={listingMenuItemClass}
          onClick={()=>{close();navigate(path);}}>Open Trip</button>
        {canChangeVisibility&&<button role="menuitem" type="button" className={listingMenuItemClass}
          onClick={()=>{close();void openVisibility();}}>Change visibility</button>}
      </>}</ListingCardMenu>
    </div>
    {trip.coverMediaId?<div className="h-10 w-[60px] overflow-hidden rounded-[5px]">
      <TripCoverImage mediaId={trip.coverMediaId} fill/>
    </div>:
      <div aria-hidden="true" className="h-12 rounded-lg border border-dashed border-white/10"/>}
    <p className="text-[11px] text-gray-400">{tripDates(trip)}</p>
    {!!trip.destinationLabels?.length&&<p className="break-words text-[11px] text-gray-400">{trip.destinationLabels.join(" → ")}</p>}
    {loading&&<p role="status" className="text-xs text-gray-300">Loading Trip visibility…</p>}
    {failed&&<p role="alert" className="text-xs text-red-300">Couldn’t load Trip visibility. Try again.</p>}
    {access&&<SharePanel data={{targetId:access.details.targetId,revision:access.details.accessRevision,
      audience:access.details.audience,published:access.details.published}} allowPublic subject="trip"
      visibilityDialog={{initialAudience:access.initialAudience,onClose:()=>setAccess(undefined)}}
      reload={()=>{setAccess(undefined);onChanged();}}/>}
  </article>;
}

export type OwnedTripPick=OwnedTripCard & {pinnable:boolean};

function topPick(trip:OwnedTripCard,pinned:boolean,pinnable:boolean):TopPickModel{
  return {id:trip.tripId,listId:trip.tripId,title:trip.title,listTitle:trip.title,
    subtitle:[...(trip.destinationLabels??[]),tripDates(trip)].join(" · "),
    imageUrl:tripImage(trip),pinned,pinnable};
}

export default function TripListingCards({items,topPicks=[],loading,refreshing=false,error,onRetry}:{
  items:OwnedTripCard[];topPicks?:OwnedTripPick[];loading:boolean;refreshing?:boolean;error:boolean;onRetry:()=>void;
}){
  const navigate=useNavigate();
  const [manage,setManage]=useState(false);
  const pinned=topPicks.map(trip=>topPick(trip,true,trip.pinnable));
  const picks=pinned.filter(pick=>pick.pinnable);
  const candidates=items.map(trip=>topPick(trip,false,tripStatus(trip)==="Public"));
  if(loading)return <p role="status">Loading Trips…</p>;
  const errorNotice=error&&<div role="alert" className="rounded-xl border border-dashboard p-4">
    Couldn’t load Trips. <button className="min-h-11 underline" type="button" onClick={onRetry}>Try again</button>
  </div>;
  if(error&&!items.length)return errorNotice;
  return <div className="grid gap-3.5">
    <h1 className="sr-only">Trips</h1>
    <TopPicksHero category="guides" variant="trips" state={picks.length?"picks":"empty"} picks={picks}
      onOpenPick={pick=>navigate(tripListingPath+"/"+pick.listId)} onManage={()=>setManage(true)} manageBusy={refreshing||error}/>
    {manage&&<TopPicksManager category="guides" mode="lists" limit={TRIP_TOP_PICKS_LIMIT}
      pinned={pinned} candidates={candidates} variant="trips"
      onClose={()=>setManage(false)} onSaved={()=>{setManage(false);onRetry();}}
      saveOrder={async(previous,ids)=>{await request("trips/top-picks",{previous,ids},undefined,"PATCH");}}
      saveErrorMessage={error=>{
        if((error as {status?:number}).status!==409)return undefined;
        setManage(false);onRetry();
        return "Top Picks changed. Reopen Manage Top Picks to see the latest order.";
      }}/>}
    {errorNotice}
    <div className={listingGridClass} aria-label="Your Trips">
      <Link to={createTripPath} className={listingCreateClass+" text-dashboard"}><span>＋<br/>Create Trip</span></Link>
      {items.map(trip=><TripListingCard key={trip.tripId} trip={trip} onChanged={onRetry}/>)}
    </div>
  </div>;
}
