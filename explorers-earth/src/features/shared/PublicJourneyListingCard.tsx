import {useState,type MouseEventHandler} from "react";
import {Link} from "react-router-dom";
import {ArrowRight,BookOpen,CalendarDays,MapPin,Route} from "lucide-react";
import {readerStopActionClass,readerStopCardClass} from "./PublicJourneyReader";

export const publicJourneyListingGrid="grid min-w-0 gap-5 sm:grid-cols-2 sm:gap-6";
export const publicJourneyListingHeading="text-3xl font-semibold tracking-tight sm:text-4xl";

type Props={
  id:string;
  to:string;
  title:string;
  kind:"guide"|"trip";
  coverUrl?:string|null;
  label?:string;
  destinations:readonly string[];
  rating?:number|null;
  state?:{fromGuideListing:string};
  onClick:MouseEventHandler<HTMLAnchorElement>;
};

export function PublicJourneyListingCard({id,to,title,kind,coverUrl,label,destinations,rating,state,onClick}:Props){
  const [unavailable,setUnavailable]=useState<string>();
  const MetadataIcon=kind==="trip"?CalendarDays:BookOpen;
  return <Link id={id} to={to} state={state} onClick={onClick}
    className={readerStopCardClass+" "+readerStopActionClass+" flex h-full flex-col rounded-2xl focus-visible:outline-offset-2"}>
    <div className="aspect-video overflow-hidden bg-[var(--category-panel,#1F2937)]">
      {coverUrl&&coverUrl!==unavailable
        ?<img alt="" src={coverUrl} loading="lazy" onError={()=>setUnavailable(coverUrl)}
          className="size-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"/>
        :<div aria-hidden="true" className="grid size-full place-items-center bg-[var(--category-hover,#243047)] text-[var(--category-muted,#9CA3AF)]">
          <Route size={38} strokeWidth={1.25}/>
        </div>}
    </div>
    <div className="flex min-w-0 flex-1 items-start gap-4 p-4 sm:p-5">
      <div className="grid min-w-0 flex-1 justify-items-start gap-2">
        {(label||rating!=null)&&<div className="flex flex-wrap items-center gap-2">
          {label&&<p className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--category-hover,#243047)] px-2.5 py-1 text-sm font-semibold">
            <MetadataIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--category-accent,#60A5FA)]"/>{label}
          </p>}
          {rating!=null&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">★ {rating.toFixed(1)}</p>}
        </div>}
        <h2 className="min-w-0 max-w-full break-words text-xl font-semibold tracking-tight sm:text-2xl">{title}</h2>
        {!!destinations.length&&<p className="flex min-w-0 items-start gap-1.5 text-sm text-[var(--category-muted,#9CA3AF)]">
          <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0"/>
          <span className="min-w-0 break-words">{destinations.join(" → ")}</span>
        </p>}
      </div>
      <ArrowRight aria-hidden="true" className="size-5 shrink-0 self-center text-[var(--category-muted,#9CA3AF)]"/>
    </div>
  </Link>;
}
