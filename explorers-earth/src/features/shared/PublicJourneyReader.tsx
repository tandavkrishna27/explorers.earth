import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";

export const readerBorderClass = "border-[var(--category-border,#374151)]";
const readerFocus = "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--category-focus,#60A5FA)]";

export const readerArticleStyle: CSSProperties = { maxWidth: "74.25rem", gridTemplateColumns: "minmax(0, 1fr)" };
export const readerArticleClass = "mx-auto grid w-full min-w-0 gap-4 px-4 text-[var(--category-text,#F9FAFB)] sm:gap-6 sm:px-6";
export const readerDetailsCardClass = `rounded-2xl border ${readerBorderClass} bg-[var(--category-card,#111827)] p-4 sm:p-6`;
export const readerCoverActionClass = "inline-flex min-h-11 max-w-full items-center justify-center gap-1.5 rounded-full border border-white/30 bg-slate-950/85 px-2.5 text-center text-xs font-medium leading-tight text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:px-3 sm:text-sm";
export const readerStopCardClass = `block w-full min-w-0 overflow-hidden rounded-xl border ${readerBorderClass} bg-[var(--category-card,#111827)] text-left`;
export const readerStopActionClass = `group min-h-11 active:bg-[var(--category-panel,#1F2937)] motion-safe:transition-colors motion-safe:hover:bg-[var(--category-panel,#1F2937)] ${readerFocus}`;

export function PublicJourneyStopPhoto({name, photos}: {name:string; photos:readonly string[]}) {
  const [failed,setFailed]=useState<string[]>([]);
  const photo=photos.find(url=>!failed.includes(url));
  if(!photo)return null;
  return <span className="block overflow-hidden">
    <img key={photo} alt={name} src={photo} loading="lazy"
      className="aspect-video w-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"
      onError={()=>setFailed(previous=>[...previous,photo])}/>
  </span>;
}

export function PublicJourneyStopContent({name,time,photos,children}: {
  name:string;time?:string|null;photos?:readonly string[];children?:ReactNode;
}) {
  return <>
    {photos?.length ? <PublicJourneyStopPhoto name={name} photos={photos}/> : null}
    <span className="grid gap-1 p-3 sm:p-4">
      <span className="break-words font-medium">{name}</span>
      {time&&<time className="text-sm text-[var(--category-muted,#9CA3AF)]">{time}</time>}
      {children}
    </span>
  </>;
}

type CoverProps = {
  kind: "Guide" | "Trip";
  title: string;
  label?: string;
  date?: string;
  metadata?: string;
  image?: ReactNode;
  hosts?: ReactNode;
  actions?: ReactNode;
  notice?: ReactNode;
  coverRef?: Ref<HTMLElement>;
};

export function PublicJourneyCover({ kind, title, label, date, metadata, image, hosts, actions, notice, coverRef }: CoverProps) {
  return <header ref={coverRef} aria-label={`${kind} cover`} data-public-category-artwork
    className={`relative isolate grid min-h-[22rem] min-w-0 content-between gap-10 overflow-hidden rounded-2xl border ${readerBorderClass} bg-[var(--category-card,#111827)] p-3 text-white sm:min-h-[clamp(24rem,43vw,32.5rem)] sm:gap-16 sm:p-6 lg:p-8`}>
    <div className="absolute inset-0 -z-10 overflow-hidden bg-gradient-to-br from-slate-700/40 to-slate-950/80">
      {image}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(3,10,18,.65),transparent_36%,rgba(3,10,18,.3)_53%,rgba(3,10,18,.96))]" />
    </div>
    <div className="flex min-w-0 items-start justify-between gap-2 sm:gap-4">
      <div className="min-w-0 flex-1">{hosts}</div>
      {actions&&<div className="flex min-w-0 max-w-[68%] flex-wrap items-start justify-end gap-1.5 text-right sm:gap-2">{actions}</div>}
    </div>
    <div className="min-w-0">
      {label&&<p className="mb-2 text-sm font-medium text-slate-200">{label}</p>}
      {date&&<p className="mb-3 inline-block rounded-lg bg-slate-100 px-3 py-1.5 text-base font-bold text-slate-950 sm:text-lg">{date}</p>}
      <h1 className="max-w-[22ch] break-words text-[clamp(2.125rem,6vw,4.25rem)] font-semibold leading-[1.04] tracking-tight text-white">{title}</h1>
      {metadata&&<p className="mt-2 max-w-2xl break-words text-sm font-medium text-slate-100 sm:text-base">{metadata}</p>}
      {notice&&<div className="mt-2 break-words text-sm font-medium text-slate-100">{notice}</div>}
    </div>
  </header>;
}

export function PublicJourneyOverview({ summary, relatedPost }: { summary?: string | null; relatedPost?: string | null }) {
  const [expanded,setExpanded]=useState(false);
  if(!summary&&!relatedPost)return null;
  return <section aria-label="Overview" className="max-w-prose">
    <h2 className="text-xl font-semibold text-[var(--category-text,#F9FAFB)]">Overview</h2>
    {summary&&<p className={`mt-2 whitespace-pre-line break-words leading-relaxed text-[var(--category-muted,#9CA3AF)] ${!expanded?"line-clamp-3":""}`}>{summary}</p>}
    {summary&&summary.length>300&&<button type="button" aria-expanded={expanded}
      className={`min-h-11 rounded underline ${readerFocus}`} onClick={()=>setExpanded(value=>!value)}>{expanded?"Read Less":"Read More"}</button>}
    {relatedPost&&<a className={`inline-flex min-h-11 items-center rounded underline ${readerFocus}`} href={relatedPost}
      target="_blank" rel="noreferrer">Related post</a>}
  </section>;
}

type RailItem<Id extends string> = { id: Id; label: string; icon?: ReactNode };

export function PublicJourneyNavigation({children}: {children:ReactNode}) {
  return <div data-public-journey-navigation
    className="sticky top-[var(--public-header-reserved-offset,0px)] z-30 grid min-w-0 self-start gap-2 bg-[#111827] py-2"
    style={{background:"var(--public-journey-dock, linear-gradient(var(--category-page,#111827),var(--category-page,#111827)), #111827)"}}>
    {children}
  </div>;
}

export type JourneySearchStop={day:string; visit:string; dayLabel:string; name:string};
export const journeyVisitId=(day:string,visit:string)=>"journey-visit-"+encodeURIComponent(day+":"+visit);

export function useJourneyStopFocus(selectedDay:string,showingJourney:boolean){
  const [target,setTarget]=useState<JourneySearchStop>();
  useEffect(()=>{
    if(!target||!showingJourney||target.day!==selectedDay)return;
    const row=document.getElementById(journeyVisitId(target.day,target.visit));
    if(!row)return;
    row.scrollIntoView?.({block:"start"});
    row.querySelector<HTMLElement>("button,a")?.focus({preventScroll:true});
    setTarget(undefined);
  },[target,selectedDay,showingJourney]);
  return setTarget;
}

export function PublicJourneyFindStop({stops,onSelect,more,loading,error}:{
  stops:readonly JourneySearchStop[];onSelect:(stop:JourneySearchStop)=>void;
  more?:()=>void;loading?:boolean;error?:boolean;
}) {
  const [open,setOpen]=useState(false),[query,setQuery]=useState("");
  const id=useId(), trigger=useRef<HTMLButtonElement>(null);
  const term=query.trim().toLocaleLowerCase();
  const results=term?stops.filter(stop=>stop.name.toLocaleLowerCase().includes(term)):[];
  return <div className="relative shrink-0" onKeyDown={event=>{
    if(event.key==="Escape"&&open){event.stopPropagation();setOpen(false);trigger.current?.focus();}
  }}>
    <button ref={trigger} type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)}
      className={`min-h-11 whitespace-nowrap rounded-lg border ${readerBorderClass} px-2 text-sm ${readerFocus}`}>Find a stop</button>
    {open&&<div id={id} role="search" aria-label="Itinerary stops"
      className={`absolute right-0 top-full z-10 mt-2 grid max-h-[45vh] w-[min(19rem,80vw)] gap-2 overflow-y-auto rounded-xl border ${readerBorderClass} bg-[var(--category-panel,#111827)] p-3 shadow-lg`}>
      <label className="grid gap-1 text-sm">Stop name
        <input autoFocus type="search" value={query} maxLength={120} onChange={event=>setQuery(event.currentTarget.value)}
          className={`min-h-11 min-w-0 rounded-lg border ${readerBorderClass} bg-transparent px-2 ${readerFocus}`}/>
      </label>
      {!!results.length&&<ul className="grid gap-1">{results.map(stop=><li key={journeyVisitId(stop.day,stop.visit)}>
        <button type="button" onClick={()=>{setOpen(false);onSelect(stop);}}
          className={`min-h-11 w-full rounded text-left hover:underline ${readerFocus}`}>{stop.name} <span className="text-sm opacity-80">· {stop.dayLabel}</span></button>
      </li>)}</ul>}
      {term&&!results.length&&<p role="status" className="text-sm">{more?"No matches in the loaded days.":"No stops match."}</p>}
      {error&&<p role="alert" className="text-sm">Could not load more days.</p>}
      {more&&<button type="button" onClick={more} disabled={loading} className="min-h-11 text-left text-sm underline">
        {loading?"Loading days…":"Search more days"}
      </button>}
    </div>}
  </div>;
}

export function PublicJourneySectionRail<Id extends string>({ label, items, selected, onSelect }: {
  label: string; items: readonly RailItem<Id>[]; selected: Id; onSelect: (id: Id) => void;
}) {
  return <nav aria-label={label} className={`min-w-0 overflow-x-auto border-b ${readerBorderClass} scrollbar-hide`}>
    <div className="mx-auto flex w-max max-w-none gap-1 px-1 sm:gap-3">
      {items.map(item=><button key={item.id} type="button" aria-pressed={item.id===selected} onClick={()=>onSelect(item.id)}
        className={`flex min-h-14 min-w-12 shrink-0 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-t-lg border-b-2 border-transparent px-2 text-xs font-medium text-[var(--category-muted,#9CA3AF)] hover:text-[var(--category-text,#F9FAFB)] aria-pressed:border-[var(--category-accent,#60A5FA)] aria-pressed:text-[var(--category-text,#F9FAFB)] sm:min-w-[4.5rem] sm:px-3 ${readerFocus}`}>
        {item.icon&&<span aria-hidden="true" className="grid size-5 place-items-center [&_svg]:size-5">{item.icon}</span>}
        <span>{item.label}</span>
      </button>)}
    </div>
  </nav>;
}

export function PublicJourneyDayRail({ items, selected, onSelect, scrollRef, children }: {
  items: readonly RailItem<string>[]; selected: string; onSelect: (id: string) => void;
  scrollRef?: Ref<HTMLDivElement>; children?: ReactNode;
}) {
  return <div ref={scrollRef} className={`mx-auto w-max max-w-full snap-x overflow-x-auto rounded-xl border ${readerBorderClass} bg-[var(--category-card,#111827)] scrollbar-hide`}>
    <div className="flex w-max gap-1 p-1">
      {[{ id: "overview", label: "Overview" },...items].map(item=><button key={item.id} type="button" data-reader-day={item.id}
        aria-pressed={item.id===selected} onClick={()=>onSelect(item.id)}
        className={`min-h-11 shrink-0 snap-start whitespace-nowrap rounded-lg px-3 text-sm font-medium text-[var(--category-muted,#9CA3AF)] hover:bg-[var(--category-hover,#1F2937)] aria-pressed:bg-[var(--category-accent,#374151)] aria-pressed:text-[var(--category-accent-ink,#FFFFFF)] ${readerFocus}`}>
        {item.label}
      </button>)}
      {children}
    </div>
  </div>;
}
