import {useEffect,useState} from "react";
import {Link,useOutletContext,useParams} from "react-router-dom";
import {request} from "../Phase1/shareEntry";
import {useSessionBootstrap} from "../../lib/sessionBootstrap";
import {ParticipationPanel} from "../Participation/ParticipationPanel";
import {ScheduledStart} from "../shared/ScheduledStart";

export type TripSummary={
  title:string;handle:string;targetId:string;revision:number;accessRevision:number;owner:boolean;
  startDate:string|null;endDate:string|null;startsAt:string|null;timeZone:string|null;departureOffset:string|null;
  audience:"public"|"private"|"invited"|"link";published:boolean;mode:"view"|"instant"|"request";
  capacity:number|null;cancelled:boolean;openForParticipation:boolean;items:{id:string;title:string}[];
};

type PublicDay={id:string;title:string;displayOrder:number;description:string|null;
  items:{localId:string;kind:string;timeLabel:string|null;path?:string;scheduleConflict?:"outside-trip"|"different-day";text?:string;place?:{name:string;tips:string|null;geometry:{location:{lat:number;lng:number}}|null};snapshot?:{title:string}}[];
  stays:{name:string}[];activities:{name:string}[];
  transport:{fromLocalId:string;toLocalId:string;mode:string;estimatedMinutes:number|null}[];
  budget:{localId:string;name:string;budgetAmount:string|null;budgetCurrency:string|null}[];
  packingList:string[];preTasks:string[];
};
type PublicPlan={sections:PublicDay[];nextOrder:number|null;tripRevision:number;collectionRevision:number;
  sourceCredit?:{title:string;author:string;slug:string;handle:string}|null};

function PublicItinerary({targetId}:{targetId:string}){
  const [plan,setPlan]=useState<PublicPlan>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    request("public/trips/"+targetId+"/plan").then(value=>{if(active)setPlan(value);},()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[targetId]);
  async function more(){
    if(!plan||plan.nextOrder===null||busy)return;
    setBusy(true);
    setError(false);
    const query=new URLSearchParams({
      afterOrder:String(plan.nextOrder),tripRevision:String(plan.tripRevision),collectionRevision:String(plan.collectionRevision),
    });
    try{
      const next:PublicPlan=await request("public/trips/"+targetId+"/plan?"+query);
      setPlan({...next,sections:[...plan.sections,...next.sections]});
    }catch{
      setError(true);
    }finally{setBusy(false);}
  }
  return <section className="grid gap-3" aria-label="Itinerary">
    <h2 className="text-xl font-medium">Itinerary</h2>
    {plan?.sourceCredit&&<Link className="underline" to={"/"+encodeURIComponent(plan.sourceCredit.handle)+"/guides/"+encodeURIComponent(plan.sourceCredit.slug)}>
      Based on {plan.sourceCredit.title} by {plan.sourceCredit.author}
    </Link>}
    {!plan&&!error&&<p role="status">Loading itinerary…</p>}
    {error&&<p role="alert">Couldn’t load the itinerary. Refresh the Trip to try again.</p>}
    <ol className="grid gap-3">{plan?.sections.map(day=>{
      const names=new Map(day.items.map(item=>[item.localId,item.place?.name??item.snapshot?.title??item.text]));
      return <li key={day.id}><details open={day.displayOrder===0} className="rounded-xl border border-dashboard p-4">
        <summary className="font-semibold">{day.title||"Day "+(day.displayOrder+1)}</summary>
        {day.description&&<p className="mt-2 whitespace-pre-wrap">{day.description}</p>}
        <ol className="my-2 grid gap-2">{day.items.map(item=><li key={item.localId}>
          {item.timeLabel&&<time className="mr-2 text-dashboard-muted">{item.timeLabel}</time>}
          {item.path?<Link className="underline" to={item.path}>{names.get(item.localId)}</Link>:names.get(item.localId)}
          {item.scheduleConflict&&<p className="text-sm">
            {item.scheduleConflict==="outside-trip"?"The hosted date falls outside this Trip.":"The hosted date is on a different itinerary day."}
          </p>}
          {item.place?.tips&&<p className="text-sm">{item.place.tips}</p>}
          {item.place?.geometry&&<a className="ml-2 underline" href={"https://www.google.com/maps/search/?api=1&query="+
            encodeURIComponent(item.place.geometry.location.lat+","+item.place.geometry.location.lng)}>Open map</a>}
        </li>)}</ol>
        {day.transport.length>0&&<ul aria-label="Transport">{day.transport.map(leg=><li key={leg.fromLocalId+":"+leg.toLocalId}>
          {names.get(leg.fromLocalId)} → {names.get(leg.toLocalId)} · {leg.mode}{leg.estimatedMinutes!==null&&" · "+leg.estimatedMinutes+" min"}
        </li>)}</ul>}
        {day.budget.length>0&&<ul aria-label="Estimated day costs">{day.budget.map(cost=><li key={cost.localId}>
          {cost.name} {cost.budgetAmount&&" · "+cost.budgetCurrency+" "+cost.budgetAmount}
        </li>)}</ul>}
        {([
          ["Stay",day.stays.map(stay=>stay.name)],["Activities",day.activities.map(activity=>activity.name)],
          ["Packing list",day.packingList],["Before the Trip",day.preTasks],
        ] as const).map(([label,values])=>values.length>0&&<div key={label} className="mt-2">
          <h3 className="font-medium">{label}</h3><ul>{values.map((value,index)=><li key={index}>{value}</li>)}</ul>
        </div>)}
      </details></li>;
    })}</ol>
    {plan&&plan.nextOrder!==null&&<button className="justify-self-start underline" type="button" disabled={busy} onClick={()=>void more()}>Load more days</button>}
  </section>;
}

export default function PublicTrip(){
  useSessionBootstrap();
  const {username,targetId}=useParams();
  const [state,setState]=useState<{key:string;trip?:TripSummary}>();
  const key=username+":"+targetId;
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const settled=state?.key===key;
  useEffect(()=>{
    if(settled) outlet?.setIsPageLoaded?.(true);
  },[settled,outlet?.setIsPageLoaded]);
  useEffect(()=>{
    if(!targetId)return;
    let live=true;
    request("public/trips/"+encodeURIComponent(targetId)).then(trip=>{
      if(live)setState({key,trip:trip.handle===username?trip:undefined});
    },()=>{if(live)setState({key});});
    return ()=>{live=false;};
  },[key,username,targetId]);
  if(state?.key!==key)return <p role="status">Loading trip…</p>;
  if(!state.trip)return <p role="alert">This trip is unavailable.</p>;
  const trip=state.trip;
  const open=trip.openForParticipation;
  return <main className="mx-auto grid max-w-3xl gap-5 px-5 py-8 pb-28">
    <h1 className="text-3xl font-semibold">{trip.title}</h1>
    {trip.cancelled&&<p role="status">This trip was cancelled.</p>}
    {trip.startDate&&<p>{trip.startDate} – {trip.endDate} · {trip.timeZone}</p>}
    {trip.startsAt&&trip.timeZone&&<ScheduledStart instant={trip.startsAt} eventZone={trip.timeZone} offset={trip.departureOffset??undefined}/>}
    <PublicItinerary key={trip.targetId} targetId={trip.targetId}/>
    {trip.startsAt&&!trip.cancelled&&<ParticipationPanel trip targetId={trip.targetId}
      publicAction={open&&trip.mode!=="view"?(trip.mode==="instant"?"join":"request"):undefined}/>}
  </main>;
}
