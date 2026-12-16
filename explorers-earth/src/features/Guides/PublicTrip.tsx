import {useEffect,useState} from "react";
import {useParams} from "react-router-dom";
import {request} from "../Phase1/shareEntry";
import {ParticipationPanel} from "../Participation/ParticipationPanel";
import {ScheduledStart} from "../shared/ScheduledStart";

export type TripSummary={
  title:string;handle:string;targetId:string;revision:number;accessRevision:number;owner:boolean;
  startDate:string|null;endDate:string|null;startsAt:string|null;timeZone:string|null;departureOffset:string|null;
  audience:"public"|"private"|"invited"|"link";published:boolean;mode:"view"|"instant"|"request";
  capacity:number|null;cancelled:boolean;openForParticipation:boolean;items:{id:string;title:string}[];
};

export default function PublicTrip(){
  const {username,targetId}=useParams();
  const [state,setState]=useState<{key:string;trip?:TripSummary}>();
  const key=username+":"+targetId;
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
    <h2 className="text-xl font-medium">Itinerary</h2>
    <ol className="grid gap-2">{trip.items.map(day=><li key={day.id} className="rounded-lg border border-dashboard p-3">{day.title}</li>)}</ol>
    {trip.startsAt&&!trip.cancelled&&<ParticipationPanel trip targetId={trip.targetId}
      publicAction={open&&trip.mode!=="view"?(trip.mode==="instant"?"join":"request"):undefined}/>}
  </main>;
}
