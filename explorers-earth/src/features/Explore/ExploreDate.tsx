import {useEffect,useRef,useState} from "react";
import {Link} from "react-router-dom";
import {useSessionBootstrap} from "../../lib/sessionBootstrap";
import {ParticipationPanel,type ParticipationContinuation} from "../Participation/ParticipationPanel";
import {request} from "../Phase1/shareEntry";
import type {ExploreHistory} from "./exploreHistory";
import {ScheduledStart} from "../shared/ScheduledStart";

export type HostedDateChoice = {
  targetId: string;
  title: string;
  host: {handle: string; displayName: string | null};
  start: {instant: string; zone: string; offset?: string};
};

type HostedDate = HostedDateChoice & {
  summary: string | null;
  publicAction: "join" | "request" | null;
  scheduleRevision: number;
  cancelled: boolean;
};

export function ExploreDate({targetId,returnTo,resume,context,onBack,hasSource}:{
  targetId:string;
  returnTo:string;
  resume?:ParticipationContinuation;
  context?:ExploreHistory;
  onBack:()=>void;
  hasSource:boolean;
}){
  useSessionBootstrap();
  const [date,setDate]=useState<HostedDate|null>();
  const [retry,setRetry]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    let active=true;
    setDate(undefined);
    request("public/hosted/"+encodeURIComponent(targetId)).then(
      value=>{if(active)setDate(value);},
      ()=>{if(active)setDate(null);},
    );
    return ()=>{active=false;};
  },[targetId,retry]);
  useEffect(()=>heading.current?.focus(),[date]);
  return <section className="grid gap-3 py-3" aria-label="Hosted date">
    <button type="button" className="justify-self-start underline" onClick={onBack}>
      {hasSource?"Back to recommendation":"Back to results"}
    </button>
    {date===undefined&&<p role="status">Checking this date…</p>}
    {date===null&&<p role="alert">This date is unavailable.{" "}
      <button type="button" className="underline" onClick={()=>setRetry(value=>value+1)}>Try again</button>
    </p>}
    {date&&<>
      <h2 ref={heading} tabIndex={-1} className="break-words text-xl font-semibold">{date.title}</h2>
      <p>Hosted by {date.host.displayName??date.host.handle}</p>
      <ScheduledStart instant={date.start.instant} eventZone={date.start.zone} offset={date.start.offset}/>
      {date.summary&&<p className="whitespace-pre-line">{date.summary}</p>}
      {date.cancelled?<p role="status">This date has been cancelled.</p>:
        <ParticipationPanel targetId={targetId} publicAction={date.publicAction??undefined} exploreDate={{
          returnTo,scheduleRevision:date.scheduleRevision,resume,context,onScheduleChanged:()=>setRetry(value=>value+1),
        }}/>}
      <Link className="justify-self-start underline"
        to={"/"+encodeURIComponent(date.host.handle)+"/experiences/hosted/"+targetId}>Open full Experience</Link>
    </>}
  </section>;
}
