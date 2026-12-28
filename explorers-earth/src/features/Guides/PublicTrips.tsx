import {useEffect,useState} from "react";
import {useOutletContext,useParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {publicTripDepartureRange} from "../shared/publicJourneyCoverMetadata";
import {readerArticleClass,readerArticleStyle} from "../shared/PublicJourneyReader";
import {PublicJourneyListingCard,publicJourneyListingGrid} from "../shared/PublicJourneyListingCard";
import {type PublicListingHistory,usePublicListingReturn,useRestorePublicListingCard} from "../shared/usePublicListingReturn";
import {PublicJourneyTopPicks} from "../shared/PublicJourneyTopPicks";
import {mediaContentUrl} from "./api/guidesViewModel";

type TripListing={targetId:string;title:string;startDate:string|null;endDate:string|null;
  coverMediaId:string|null;destinationLabels:string[]};
type TripListingPage={items:TripListing[];topPicks?:TripListing[];next:{after:string;day:string|null}|null};
const listingHistory:PublicListingHistory<undefined>={};

function TripListing({username}: {username:string}) {
  const {t,i18n}=useTranslation();
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const {pending,done,remember}=usePublicListingReturn(listingHistory);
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
  const tripPath=(targetId:string)=>`/${encodeURIComponent(username)}/guides/trips/${encodeURIComponent(targetId)}`;
  useRestorePublicListingCard(pending,done,{
    loading,failed:error,loaded:pages.length,loadMore:next?()=>setCursor(next):undefined,
  });

  return <section className={readerArticleClass+" pt-4 pb-28 sm:pt-8"} style={readerArticleStyle} aria-label="Public Trips">
    <h1 className="sr-only">{t("trips.title","Trips")}</h1>
    {!!pages[0]?.topPicks?.length&&<PublicJourneyTopPicks initialPickId={pending?.cardId}
      picks={pages[0].topPicks.map(trip=>({
        id:"trip-top-pick-"+trip.targetId,to:tripPath(trip.targetId),title:trip.title,
        image:trip.coverMediaId?mediaContentUrl(trip.coverMediaId):null,
        metadata:[publicTripDepartureRange(trip.startDate,trip.endDate,i18n.resolvedLanguage)??"Dates to be decided",
          trip.destinationLabels.join(" → ")].filter(Boolean).join(" · "),
        onClick:event=>remember(event,pages.length,undefined),
      }))}/>}
    {!loading&&!error&&items.length===0&&<p>No public Trips yet.</p>}
    {!!items.length&&<ul aria-label="Public Trips" className={publicJourneyListingGrid}>{items.map(trip=><li className="min-w-0" key={trip.targetId}>
      <PublicJourneyListingCard id={"trip-listing-"+trip.targetId} kind="trip"
        to={tripPath(trip.targetId)}
        title={trip.title} coverUrl={trip.coverMediaId?mediaContentUrl(trip.coverMediaId):null}
        label={publicTripDepartureRange(trip.startDate,trip.endDate,i18n.resolvedLanguage)??"Dates to be decided"}
        destinations={trip.destinationLabels} onClick={event=>remember(event,pages.length,undefined)}/>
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
