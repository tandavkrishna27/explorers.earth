import {useEffect,useState} from "react";
import {Link,useOutletContext,useParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {publicTripDepartureRange} from "../shared/publicJourneyCoverMetadata";
import {readerArticleClass,readerArticleStyle,readerStopActionClass,readerStopCardClass} from "../shared/PublicJourneyReader";
import TripCoverImage from "./TripCoverImage";

type TripListing={targetId:string;title:string;startDate:string|null;endDate:string|null;
  coverMediaId:string|null;destinationLabels:string[]};
type TripListingPage={items:TripListing[];next:{after:string;day:string|null}|null};

function TripListing({username}: {username:string}) {
  const {t,i18n}=useTranslation();
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const [cursor,setCursor]=useState<TripListingPage["next"]>(null);
  const [pages,setPages]=useState<TripListingPage[]>([]);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    const query=new URLSearchParams();
    if(cursor){
      query.set("after",cursor.after);
      if(cursor.day)query.set("day",cursor.day);
    }
    let active=true;
    setLoading(true);
    setError(false);
    request("public/trip-listings/"+encodeURIComponent(username)+(query.size?"?"+query:""))
      .then((page:TripListingPage)=>{if(active)setPages(previous=>cursor?[...previous,page]:[page]);},
        ()=>{if(active)setError(true);})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[username,cursor,attempt]);
  useEffect(()=>{if(!loading)outlet?.setIsPageLoaded?.(true);},[loading,outlet]);
  const items=pages.flatMap(page=>page.items);
  const next=pages[pages.length-1]?.next;
  return <section className={readerArticleClass+" pt-8 pb-28"} style={readerArticleStyle} aria-label="Public Trips">
    <h1 className="text-3xl font-semibold">{t("trips.title","Trips")}</h1>
    {!loading&&!error&&items.length===0&&<p>No public Trips yet.</p>}
    {!!items.length&&<ul className="grid min-w-0 gap-4 sm:grid-cols-2">{items.map(trip=><li key={trip.targetId}>
      <Link to={`/${encodeURIComponent(username)}/guides/trips/${encodeURIComponent(trip.targetId)}`}
        className={readerStopCardClass+" "+readerStopActionClass}>
        {trip.coverMediaId&&<TripCoverImage mediaId={trip.coverMediaId}/>}
        <div className="grid min-w-0 gap-1 p-3 sm:p-4">
          <p className="text-sm font-semibold">{publicTripDepartureRange(trip.startDate,trip.endDate,i18n.resolvedLanguage)??"Dates to be decided"}</p>
          <h2 className="break-words text-lg font-medium">{trip.title}</h2>
          {!!trip.destinationLabels.length&&<p className="break-words text-sm">{trip.destinationLabels.join(" → ")}</p>}
        </div>
      </Link>
    </li>)}</ul>}
    {loading&&<p role="status">Loading Trips…</p>}
    {error&&<div role="alert">Could not load Trips. <button type="button" className="min-h-11 underline"
      onClick={()=>setAttempt(value=>value+1)}>Try again</button></div>}
    {next&&!loading&&!error&&<button type="button" className="min-h-11 justify-self-start underline"
      onClick={()=>setCursor(next)}>Load more Trips</button>}
  </section>;
}

export default function PublicTrips(){
  const {username}=useParams();
  return username?<TripListing key={username} username={username}/>:null;
}
