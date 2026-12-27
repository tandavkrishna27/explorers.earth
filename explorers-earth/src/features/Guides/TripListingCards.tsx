import {useState} from "react";
import {Link,useNavigate} from "react-router-dom";
import TopPicksHero from "../shared/topPicks/TopPicksHero";
import {listingCardClass,listingCreateClass,listingGridClass} from "../shared/category/listingPresentation";
import {createTripPath,tripListingPath} from "./GuideTripDashboardActions";
import {GuideTripTopics} from "./GuideTripTopics";
import TripCoverImage from "./TripCoverImage";

export type OwnedTripCard={
  tripId:string;title:string;startDate:string|null;endDate:string|null;
  destinationLabels?:string[];coverMediaId?:string|null;audience?:"public"|"link"|"invited"|"private"|null;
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

export default function TripListingCards({items,loading,error,onRetry}:{
  items:OwnedTripCard[];loading:boolean;error:boolean;onRetry:()=>void;
}){
  const navigate=useNavigate();
  const [topic,setTopic]=useState("");
  const topics=[...new Set(items.flatMap(item=>item.destinationLabels??[]))].sort((a,b)=>a.localeCompare(b));
  const selected=topics.includes(topic)?topic:"";
  const visible=selected?items.filter(item=>item.destinationLabels?.includes(selected)):items;
  const today=new Date().toISOString().slice(0,10);
  const picks=visible.filter(item=>tripStatus(item)==="Public"&&(item.startDate??"")>=today)
    .sort((a,b)=>a.startDate!.localeCompare(b.startDate!)).slice(0,3).map(item=>({
      id:item.tripId,listId:item.tripId,title:item.title,listTitle:item.title,
      subtitle:[...(item.destinationLabels??[]),tripDates(item)].join(" · "),imageUrl:tripImage(item),pinned:false,pinnable:false,
    }));
  if(loading)return <p role="status">Loading Trips…</p>;
  if(error)return <div role="alert" className="rounded-xl border border-dashboard p-4">
    Couldn’t load Trips. <button className="min-h-11 underline" type="button" onClick={onRetry}>Try again</button>
  </div>;
  return <div className="grid gap-3.5">
    <h1 className="sr-only">Trips</h1>
    <TopPicksHero category="guides" variant="trips" state={picks.length?"picks":"empty"} picks={picks}
      onOpenPick={pick=>navigate(tripListingPath+"/"+pick.listId)}/>
    <GuideTripTopics topics={topics} selected={selected} onSelect={setTopic}/>
    <div className={listingGridClass} aria-label="Your Trips">
      <Link to={createTripPath} className={listingCreateClass+" text-dashboard"}><span>＋<br/>Create Trip</span></Link>
      {visible.map(trip=><article className={listingCardClass+" border-white/[.09]"} key={trip.tripId}>
        <div className="flex flex-wrap items-start justify-between gap-1.5">
          <Link className="min-w-0 break-words text-sm font-semibold text-gray-50 after:absolute after:inset-0" to={tripListingPath+"/"+trip.tripId}>{trip.title}</Link>
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-gray-200">{tripStatus(trip)}</span>
        </div>
        {trip.coverMediaId&&<TripCoverImage mediaId={trip.coverMediaId}/>}
        <p className="text-xs text-gray-300">{tripDates(trip)}</p>
        {!!trip.destinationLabels?.length&&<p className="text-xs text-gray-300">{trip.destinationLabels.join(" → ")}</p>}
      </article>)}
    </div>
  </div>;
}
