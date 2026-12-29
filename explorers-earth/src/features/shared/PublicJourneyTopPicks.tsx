import {motion,useReducedMotion,type PanInfo} from "framer-motion";
import {Pause,Play} from "lucide-react";
import {useEffect,useLayoutEffect,useRef,useState,type MouseEventHandler} from "react";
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

const rotationDelay=4000;
const positions=[
  {offset:0,scale:1,opacity:1,zIndex:3},
  {offset:12,scale:.92,opacity:1,zIndex:2},
  {offset:24,scale:.84,opacity:1,zIndex:1},
];
const hiddenPosition={offset:36,scale:.76,opacity:0,zIndex:0};

export function PublicJourneyTopPicks({picks,initialPickId}:{
  picks:PublicJourneyPick[];
  initialPickId?:string;
}){
  const {t,i18n}=useTranslation();
  const reducedMotion=useReducedMotion();
  const rotationButton=useRef<HTMLButtonElement>(null);
  const suppressLinkClick=useRef(false);
  const [activeId,setActiveId]=useState(initialPickId);
  const [paused,setPaused]=useState(false);
  const [hovered,setHovered]=useState(false);
  const [focused,setFocused]=useState(false);
  const [dragging,setDragging]=useState(false);
  const [isVisible,setIsVisible]=useState(()=>!document.hidden);
  const label=t("dashboard.wp3a.topPicks.title",{defaultValue:"Top Picks"});
  const count=picks.length;
  const activeIndex=Math.max(0,picks.findIndex(pick=>pick.id===activeId));
  const selected=picks[activeIndex]?.id;
  const nextId=picks[(activeIndex+1)%count]?.id;
  const direction=i18n.dir?.()==="rtl"?-1:1;

  useLayoutEffect(()=>{
    if(initialPickId)setActiveId(initialPickId);
  },[initialPickId]);

  useEffect(()=>{
    const updateVisibility=()=>setIsVisible(!document.hidden);
    document.addEventListener("visibilitychange",updateVisibility);
    return ()=>document.removeEventListener("visibilitychange",updateVisibility);
  },[]);

  useEffect(()=>{
    if(!nextId||nextId===selected||reducedMotion||paused||hovered||focused||dragging||!isVisible)return;
    const timer=window.setTimeout(()=>setActiveId(nextId),rotationDelay);
    return ()=>window.clearTimeout(timer);
  },[nextId,selected,reducedMotion,paused,hovered,focused,dragging,isVisible]);

  function finishDrag(_event:MouseEvent|TouchEvent|PointerEvent,{offset,velocity}:PanInfo){
    setDragging(false);
    const distance=Math.abs(offset.x)>=50?offset.x:Math.abs(velocity.x)>=300?velocity.x:0;
    if(!distance)return;
    const step=distance*direction<0?1:-1;
    setActiveId(picks[(activeIndex+step+count)%count].id);
  }

  if(!count)return null;

  return <section aria-label={label} className="relative mb-6 min-w-0"
    onPointerEnter={event=>{if(event.pointerType==="mouse")setHovered(true);}}
    onPointerLeave={event=>{if(event.pointerType==="mouse")setHovered(false);}}
    onFocus={event=>setFocused(event.target!==rotationButton.current)}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(false);}}>
    <div data-journey-picks-stack className="relative isolate h-[clamp(28rem,65svh,40rem)] overflow-hidden sm:h-[clamp(26rem,62svh,39rem)] lg:h-[clamp(27rem,55svh,38rem)]">
      <h2 className="pointer-events-none absolute start-4 top-4 z-10 flex items-center gap-2 font-bold text-white drop-shadow-lg before:h-4 before:w-1 before:rounded-full before:bg-yellow-400 sm:start-6 sm:top-6">
        {label}
      </h2>
      <div className={"absolute inset-y-0 start-0 "+(count>1?"end-[clamp(2.75rem,11vw,6rem)]":"end-0")}>
        {picks.map((pick,index)=>{
          const position=(index-activeIndex+count)%count;
          const active=position===0;
          const {offset,...layout}=positions[position]??hiddenPosition;
          return <motion.div key={pick.id} data-journey-pick data-position={position} aria-hidden={active?undefined:true}
            initial={false} animate={{...layout,x:(offset*direction)+"%"}}
            transition={{duration:reducedMotion?0:.45,ease:[.32,.72,0,1],zIndex:{duration:0}}}
            drag={active&&count>1?"x":false} dragConstraints={{left:0,right:0}} dragElastic={.65} dragMomentum={false}
            onPointerDownCapture={()=>{suppressLinkClick.current=false;}}
            onDragStart={()=>{suppressLinkClick.current=true;setDragging(true);}}
            onDragEnd={finishDrag}
            onClickCapture={event=>{
              if(event.detail!==0&&suppressLinkClick.current){event.preventDefault();event.stopPropagation();}
            }}
            className={"absolute inset-0 isolate overflow-hidden rounded-2xl border border-white/15 bg-[var(--category-card,#111827)] shadow-lg "+
              (active?(count>1?"touch-pan-y cursor-grab active:cursor-grabbing":""):"pointer-events-none")}>
            <Link id={pick.id} to={pick.to} state={pick.state} onClick={pick.onClick} draggable={false}
              tabIndex={active?undefined:-1} data-public-category-artwork={active?true:undefined}
              className="relative flex size-full items-end overflow-hidden p-5 pt-16 text-white focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white sm:p-8">
              {pick.image&&<img key={pick.image} src={pick.image} alt="" draggable={false}
                onError={event=>{event.currentTarget.hidden=true;}} className="pointer-events-none absolute inset-0 -z-10 size-full select-none object-cover"/>}
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-black/95 via-black/40 to-black/60"/>
              <div className="w-full min-w-0 space-y-2">
                <h3 className="break-words text-3xl font-extrabold tracking-tight sm:text-5xl">{pick.title}</h3>
                {pick.metadata&&<p className="break-words text-sm font-medium text-white/90">{pick.metadata}</p>}
                {pick.description&&<p className="line-clamp-2 max-w-xl text-sm text-white/90">{pick.description}</p>}
                <span className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[var(--category-accent,#60A5FA)] px-6 text-sm font-semibold text-[var(--category-accent-ink,#111827)] sm:w-auto">
                  {t("dashboard.wp3a.topPicks.seeDetails","See details")}
                </span>
              </div>
            </Link>
          </motion.div>;
        })}
      </div>
    </div>
    {count>1&&<div className="flex flex-wrap items-center justify-center text-[var(--category-text,#F9FAFB)]">
      {picks.map(pick=><button key={pick.id} type="button" aria-pressed={pick.id===selected}
        aria-label={t("dashboard.wp3a.topPicks.show",{name:pick.title})} aria-controls={pick.id} onClick={()=>setActiveId(pick.id)}
        className="group grid size-11 place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-[var(--category-focus,#60A5FA)]">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current opacity-50 group-aria-pressed:w-5 group-aria-pressed:bg-[var(--category-accent,#60A5FA)] group-aria-pressed:opacity-100"/>
      </button>)}
      {!reducedMotion&&<button ref={rotationButton} type="button"
        aria-label={paused?t("dashboard.wp3a.topPicks.playCarousel","Play Top Picks"):t("dashboard.wp3a.topPicks.pauseCarousel","Pause Top Picks")}
        onClick={()=>setPaused(value=>!value)}
        className="grid size-11 place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-[var(--category-focus,#60A5FA)]">
        {paused?<Play size={16} aria-hidden="true"/>:<Pause size={16} aria-hidden="true"/>}
      </button>}
    </div>}
  </section>;
}
