import {useLayoutEffect,useRef,useState,type MouseEventHandler} from "react";
import {useTranslation} from "react-i18next";
import {Link} from "react-router-dom";

export type PublicJourneyPick={
  id:string;
  to:string;
  title:string;
  image?:string|null;
  description?:string;
  metadata?:string;
  state?:{fromGuideListing:string};
  onClick:MouseEventHandler<HTMLAnchorElement>;
};

export function PublicJourneyTopPicks({picks,initialPickId}:{
  picks:PublicJourneyPick[];
  initialPickId?:string;
}){
  const {t}=useTranslation();
  const rail=useRef<HTMLDivElement>(null);
  const slides=useRef(new Map<string,HTMLAnchorElement>());
  const [activeId,setActiveId]=useState(initialPickId);
  const label=t("dashboard.wp3a.topPicks.title",{defaultValue:"Top Picks"});

  const show=(id:string)=>{
    const track=rail.current;
    const slide=slides.current.get(id);
    if(!track||!slide)return;
    const distance=slide.getBoundingClientRect().left-track.getBoundingClientRect().left;
    if(distance)track.scrollTo({left:track.scrollLeft+distance,behavior:"instant"});
    setActiveId(id);
  };

  useLayoutEffect(()=>{
    if(initialPickId)show(initialPickId);
  },[initialPickId]);

  if(!picks.length)return null;
  const selected=picks.some(pick=>pick.id===activeId)?activeId:picks[0].id;

  return <section aria-label={label} className="relative mb-5 overflow-hidden rounded-2xl bg-slate-950 text-white">
    <h2 className="pointer-events-none absolute start-4 top-4 z-10 flex items-center gap-2 font-bold drop-shadow-lg before:h-4 before:w-1 before:rounded-full before:bg-yellow-400 sm:start-6 sm:top-6">
      {label}
    </h2>
    <div ref={rail} className="flex snap-x snap-mandatory overflow-x-auto scrollbar-hide"
      onScroll={()=>{
        const bounds=rail.current?.getBoundingClientRect();
        if(!bounds)return;
        const visible=picks.find(pick=>{
          const slide=slides.current.get(pick.id)?.getBoundingClientRect();
          return slide&&Math.abs(slide.left-bounds.left)<bounds.width/2;
        });
        if(visible)setActiveId(visible.id);
      }}>
      {picks.map(pick=><Link key={pick.id} id={pick.id} to={pick.to} state={pick.state} onClick={pick.onClick}
        ref={element=>{if(element)slides.current.set(pick.id,element);else slides.current.delete(pick.id);}}
        className="relative isolate flex min-h-64 min-w-0 basis-full shrink-0 snap-start items-end overflow-hidden bg-gradient-to-br from-slate-700 to-slate-950 p-4 pt-16 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white sm:min-h-[clamp(22rem,42vw,31rem)] sm:p-6">
        {pick.image&&<img key={pick.image} src={pick.image} alt="" onError={event=>{event.currentTarget.hidden=true;}}
          className="absolute inset-0 -z-10 size-full object-cover"/>}
        <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-t from-black/95 via-black/40 to-black/60"/>
        <div className="min-w-0 space-y-2">
          <h3 className="break-words text-3xl font-extrabold tracking-tight sm:text-5xl">{pick.title}</h3>
          {pick.metadata&&<p className="break-words text-sm font-medium text-white/90">{pick.metadata}</p>}
          {pick.description&&<p className="line-clamp-2 max-w-xl text-sm text-white/90">{pick.description}</p>}
        </div>
      </Link>)}
    </div>
    {picks.length>1&&<div className="flex flex-wrap justify-end gap-2 p-2 sm:px-4">
      {picks.map((pick,index)=><button key={pick.id} type="button" aria-pressed={pick.id===selected}
        aria-label={t("dashboard.wp3a.topPicks.show",{name:pick.title})} aria-controls={pick.id} onClick={()=>show(pick.id)}
        className="grid h-11 w-16 place-items-center overflow-hidden rounded-md border border-white/40 bg-slate-800 aria-pressed:border-2 aria-pressed:border-white">
        {pick.image&&<img key={pick.image} src={pick.image} alt="" onError={event=>{event.currentTarget.hidden=true;}}
          className="size-full object-cover [grid-area:1/1]"/>}
        <span aria-hidden="true" className="rounded bg-slate-950/80 px-1 text-xs [grid-area:1/1]">{index+1}</span>
      </button>)}
    </div>}
  </section>;
}
