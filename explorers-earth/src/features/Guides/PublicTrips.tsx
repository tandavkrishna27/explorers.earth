import {useEffect,useState} from "react";
import {Link,useLocation,useNavigationType,useOutletContext,useParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {ArrowRight,CalendarDays,MapPin,Route} from "lucide-react";
import {request} from "../Phase1/shareEntry";
import {publicTripDepartureRange} from "../shared/publicJourneyCoverMetadata";
import {readerArticleClass,readerArticleStyle,readerStopActionClass,readerStopCardClass} from "../shared/PublicJourneyReader";
import TripCoverImage from "./TripCoverImage";

type TripListing={targetId:string;title:string;startDate:string|null;endDate:string|null;
  coverMediaId:string|null;destinationLabels:string[]};
type TripListingPage={items:TripListing[];next:{after:string;day:string|null}|null};
type ListingReturn={entry:string;pathname:string;targetId:string;top:number;pageCount:number};
const cardId=(targetId:string)=>"trip-listing-"+targetId;
// Keep the last exit's position for this browser history entry. The listing data
// is re-read from the server even when returning to the same card.
let lastListingExit:ListingReturn|undefined;

function TripListing({username}: {username:string}) {
  const {t,i18n}=useTranslation();
  const location=useLocation();
  const navigation=useNavigationType();
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const [returnTo,setReturnTo]=useState(()=>navigation==="POP"&&lastListingExit?.entry===location.key&&
    lastListingExit.pathname===location.pathname?lastListingExit:undefined);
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
  useEffect(()=>{
    if(!returnTo||loading||error)return;
    const card=document.getElementById(cardId(returnTo.targetId));
    if(card){
      const frame=requestAnimationFrame(()=>{
        window.scrollTo({top:window.scrollY+card.getBoundingClientRect().top-returnTo.top,behavior:"instant"});
        card.focus({preventScroll:true});
        setReturnTo(undefined);
      });
      return ()=>cancelAnimationFrame(frame);
    }
    if(next&&pages.length<returnTo.pageCount)setCursor(next);
    else setReturnTo(undefined);
  },[returnTo,loading,error,next,pages.length]);

  return <section className={readerArticleClass+" pt-4 pb-28 sm:pt-8"} style={readerArticleStyle} aria-label="Public Trips">
    <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t("trips.title","Trips")}</h1>
    {!loading&&!error&&items.length===0&&<p>No public Trips yet.</p>}
    {!!items.length&&<ul className="grid min-w-0 gap-5 sm:grid-cols-2 sm:gap-6">{items.map(trip=><li className="min-w-0" key={trip.targetId}>
      <Link to={`/${encodeURIComponent(username)}/guides/trips/${encodeURIComponent(trip.targetId)}`}
        id={cardId(trip.targetId)}
        className={readerStopCardClass+" "+readerStopActionClass+" flex h-full flex-col rounded-2xl focus-visible:outline-offset-2"}
        onClick={event=>{
          if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
          lastListingExit={entry:location.key,pathname:location.pathname,targetId:trip.targetId,
            top:event.currentTarget.getBoundingClientRect().top,pageCount:pages.length};
        }}>
        <div className="aspect-video overflow-hidden bg-[var(--category-panel,#1F2937)] motion-safe:[&_img]:transition-transform motion-safe:group-hover:[&_img]:scale-105">
          <TripCoverImage mediaId={trip.coverMediaId} fill alt="" loading="lazy" fallback={
            <div aria-hidden="true" className="grid size-full place-items-center bg-[var(--category-hover,#243047)] text-[var(--category-muted,#9CA3AF)]">
              <Route size={38} strokeWidth={1.25}/>
            </div>
          }/>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-4 p-4 sm:p-5">
          <div className="grid min-w-0 flex-1 justify-items-start gap-2">
            <p className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--category-hover,#243047)] px-2.5 py-1 text-sm font-semibold">
              <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-[var(--category-accent,#60A5FA)]"/>
              {publicTripDepartureRange(trip.startDate,trip.endDate,i18n.resolvedLanguage)??"Dates to be decided"}
            </p>
            <h2 className="min-w-0 max-w-full break-words text-xl font-semibold tracking-tight sm:text-2xl">{trip.title}</h2>
            {!!trip.destinationLabels.length&&<p className="flex min-w-0 items-start gap-1.5 text-sm text-[var(--category-muted,#9CA3AF)]">
              <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0"/>
              <span className="min-w-0 break-words">{trip.destinationLabels.join(" → ")}</span>
            </p>}
          </div>
          <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-[var(--category-muted,#9CA3AF)]"/>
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
