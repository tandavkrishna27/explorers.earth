import {ScheduledStart} from "../shared/ScheduledStart";
import {useEffect,useRef,useState} from "react";
import {Link,useNavigate,useParams,useSearchParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {explorersApiClient} from "../../lib/explorersApiClient";

const path="/recommendations/guides/trips";
export const tripsEnabled=()=>import.meta.env.VITE_PHASE1_TRIPS==="true";
type TripPlan={tripId:string;title:string;sectionCount:number;nextOrder:number|null;tripRevision:number;collectionRevision:number;startDate:string|null;endDate:string|null;
  timeZone:string|null;startsAt?:string|null;departureOffset?:string|null;departureTime?:string|null;sections:{id:string;displayOrder:number;title:string;description:string|null}[]};

export default function TripsPage(){
  const {tripId}=useParams();
  const [query]=useSearchParams();
  const {t}=useTranslation();
  const navigate=useNavigate();
  const linkedGuideId=query.get("guide");
  const [selectedGuideId,setSelectedGuideId]=useState("");
  const guideId=linkedGuideId??selectedGuideId;
  const [guideChoices,setGuideChoices]=useState<{id:string;title:string}[]>([]);
  const [guideListFailed,setGuideListFailed]=useState(false);
  const [showGuidePicker,setShowGuidePicker]=useState(false);
  const [title,setTitle]=useState("");
  const [start,setStart]=useState("");
  const [end,setEnd]=useState("");
  const [zone,setZone]=useState("");
  const [plan,setPlan]=useState<TripPlan>();
  const [items,setItems]=useState<Pick<TripPlan,"tripId"|"title"|"startDate"|"endDate">[]>([]);
  const [busy,setBusy]=useState(false);
  const [loadingDays,setLoadingDays]=useState(false);
  const [dayNotice,setDayNotice]=useState<"error"|"changed">();
  const exportAttempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  const [failed,setFailed]=useState(false);
  const attempt=useRef<{payload:unknown;key:string;form:string}|undefined>(undefined);

  useEffect(()=>{
    let current=true;
    setPlan(undefined);
    setFailed(false);
    request(tripId?"trips/"+encodeURIComponent(tripId)+"/plan":"trips").then(data=>{
      if(current){
        if(tripId)setPlan(data);
        else setItems(data.items);
      }
    },()=>{if(current)setFailed(true);});
    return ()=>{current=false;};
  },[tripId]);

  useEffect(()=>{
    if(!showGuidePicker||linkedGuideId||tripId)return;
    const controller=new AbortController();
    setGuideListFailed(false);
    explorersApiClient.getAllMyCollections({category:"guides",status:"active",limit:50},controller.signal)
      .then(result=>{
        if(controller.signal.aborted)return;
        setGuideChoices(result.items.filter(guide=>!guide.isSample));
      },()=>{if(!controller.signal.aborted)setGuideListFailed(true);});
    return ()=>controller.abort();
  },[showGuidePicker,linkedGuideId,tripId]);

  async function create(){
    if(busy||!title.trim())return;
    setBusy(true);
    setFailed(false);
    try {
      const form=JSON.stringify([title.trim(),start,end,zone,guideId]);
      if(attempt.current?.form!==form){
        const guide=guideId?await explorersApiClient.readMyGuidePlan(guideId):null;
        const source=guide?{kind:"guide",guideId:guide.collectionId,expectedRevision:guide.collectionRevision,
          expectedLegacyRevision:guide.legacyRevision}:{kind:"blank"};
        const payload={title:title.trim(),source,...(start&&{startDate:start,endDate:end,timeZone:zone.trim()})};
        attempt.current={payload,key:crypto.randomUUID(),form};
      }
      const {payload,key}=attempt.current;
      const result=await request("trips",payload,undefined,"POST",key);
      navigate(path+"/"+result.tripId);
    }catch(error){
      if((error as {status?:number}).status===409)attempt.current=undefined;
      setFailed(true);
    }finally{setBusy(false);}
  }

  async function loadDays(trip:TripPlan){
    if(loadingDays||trip.nextOrder===null)return;
    setLoadingDays(true);
    setDayNotice(undefined);
    const query=new URLSearchParams({
      afterOrder:String(trip.nextOrder),tripRevision:String(trip.tripRevision),collectionRevision:String(trip.collectionRevision),
    });
    try{
      const next:TripPlan=await request("trips/"+trip.tripId+"/plan?"+query);
      setPlan(current=>current?.tripId===trip.tripId&&current.tripRevision===trip.tripRevision&&
        current.collectionRevision===trip.collectionRevision&&current.nextOrder===trip.nextOrder
        ?{...current,nextOrder:next.nextOrder,sections:[...current.sections,...next.sections]}:current);
    }catch(error){
      if((error as {status?:number}).status===409){
        try{
          const fresh:TripPlan=await request("trips/"+trip.tripId+"/plan");
          setPlan(current=>current?.tripId===fresh.tripId?fresh:current);
          setDayNotice("changed");
        }catch{
          setDayNotice("error");
        }
      }else setDayNotice("error");
    }finally{
      setLoadingDays(false);
    }
  }

  async function exportGuide(trip:TripPlan){
    if(busy)return;
    setBusy(true);
    setFailed(false);
    const input={sourceKind:"trip",sourceId:trip.tripId,revision:trip.tripRevision,planRevision:trip.collectionRevision};
    const fingerprint=JSON.stringify(input);
    if(exportAttempt.current?.fingerprint!==fingerprint)exportAttempt.current={fingerprint,key:crypto.randomUUID()};
    try{
      const {draftId}=await request("copies",input,undefined,"POST",exportAttempt.current.key);
      navigate("/recommendations/guides/"+draftId);
    }catch{
      setFailed(true);
    }finally{
      setBusy(false);
    }
  }

  if(!tripsEnabled())return null;
  return <main className="mx-auto max-w-3xl space-y-5 p-5 pb-28 md:pb-24 text-dashboard">
    <Link to="/recommendations/guides" className="underline">{t("trips.back","Guides and Trips")}</Link>
    {failed&&<p role="alert">{t("trips.unavailable","Couldn’t load or save this trip. Check access and try again.")}</p>}
    {tripId ? plan ? <>
      <h1 className="text-2xl font-semibold">{plan.title}</h1>
      {plan.startDate&&<p>{plan.startDate} – {plan.endDate} · {plan.timeZone}</p>}
      {plan.startsAt&&plan.timeZone&&<ScheduledStart instant={plan.startsAt} eventZone={plan.timeZone} offset={plan.departureOffset??undefined}/>}
      <TripSchedule key={plan.tripId+":"+plan.tripRevision} trip={plan} onSaved={setPlan}/>
      {import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"&&
        <button type="button" disabled={busy} className="underline" onClick={()=>void exportGuide(plan)}>
          {t("trips.exportGuide","Save itinerary as a new Guide")}
        </button>}
      <h2 className="text-lg font-medium">{t("trips.itinerary","Itinerary")}</h2>
      <ol className="space-y-3">{plan.sections.map(day=><li key={day.id} className="rounded-xl border border-dashboard p-4">
        <h3 className="font-semibold">{day.title||t("trips.day","Day {{day}}",{day:day.displayOrder+1})}</h3>
        {day.description&&<p>{day.description}</p>}
        {tripDayOutsideSchedule(plan,day.displayOrder)&&
          <span className="text-sm">{t("trips.unscheduled","Unscheduled")}</span>}
      </li>)}</ol>
      {plan.nextOrder!==null&&<>
        <p role="status">{t("trips.daysShown","Showing {{count}} of {{total}} days",{count:plan.sections.length,total:plan.sectionCount})}</p>
        <button className="underline" type="button" disabled={loadingDays} onClick={()=>void loadDays(plan)}>
          {t("trips.moreDays","Load more days")}
        </button>
      </>}
      {dayNotice==="error"&&<p role="alert">{t("trips.loadDayError","Couldn’t load more days. Try again.")}</p>}
      {dayNotice==="changed"&&<p role="status">{t("trips.daysChanged","This itinerary changed. The first page has been reloaded.")}</p>}
    </> : !failed&&<p role="status">{t("trips.loading","Loading trip…")}</p> : <>
      <h1 className="text-2xl font-semibold">{t("trips.trips","Trips")}</h1>
      {!!items.length&&<ul className="space-y-2">{items.map(item=><li key={item.tripId}>
        <Link className="underline" to={path+"/"+item.tripId}>{item.title}</Link>
        {item.startDate&&<p>{item.startDate} – {item.endDate}</p>}
      </li>)}</ul>}
      <h2 className="text-lg font-semibold">{t("trips.create","Create trip")}</h2>
      {guideId&&<p>{t("trips.independentCopy","Start with an independent copy of this Guide.")}</p>}
      <form className="grid gap-4" onSubmit={event=>{event.preventDefault();void create();}}>
        <label>{t("trips.title","Trip title")}<input className="block w-full rounded border border-dashboard p-2" value={title} onChange={event=>setTitle(event.target.value)} required maxLength={200}/></label>
        {!linkedGuideId&&<div className="grid gap-2">
          <label>
            <input type="checkbox" checked={showGuidePicker} onChange={event=>{
              setShowGuidePicker(event.target.checked);
              if(!event.target.checked)setSelectedGuideId("");
            }}/>
            {" "}{t("trips.useMyGuide","Start from one of my Guides")}
          </label>
          {showGuidePicker&&<label>{t("trips.chooseGuide","Choose a Guide")}
            <select className="block w-full rounded border border-dashboard p-2" value={selectedGuideId} required
              onChange={event=>setSelectedGuideId(event.target.value)}>
              <option value="">{t("trips.selectGuide","Select a Guide")}</option>
              {guideChoices.map(guide=><option key={guide.id} value={guide.id}>{guide.title}</option>)}
            </select>
          </label>}
          {showGuidePicker&&guideListFailed&&<p role="alert">{t("trips.guideListError","Couldn’t load your Guides. Close and reopen the picker to try again.")}</p>}
        </div>}
        <label>{t("trips.start","Start date")}<input className="block rounded border border-dashboard p-2" type="date" value={start} onChange={event=>setStart(event.target.value)}/></label>
        {!!start&&<>
          <label>{t("trips.end","End date")}<input className="block rounded border border-dashboard p-2" type="date" min={start} value={end} onChange={event=>setEnd(event.target.value)} required/></label>
          <label>{t("trips.zone","Time zone")}<input className="block rounded border border-dashboard p-2" value={zone} onChange={event=>setZone(event.target.value)} placeholder="Asia/Makassar" required/></label>
        </>}
        <button disabled={busy} className="justify-self-start rounded-lg bg-blue-700 px-4 py-2 text-white" type="submit">{t("trips.create","Create trip")}</button>
      </form>
    </>}
  </main>;
}

function tripDayOutsideSchedule(trip:TripPlan,order:number){
  if(!trip.endDate||!trip.startDate)return false;
  const utc=(value:string)=>Date.parse(value+"T00:00:00Z");
  return order>(utc(trip.endDate)-utc(trip.startDate))/86400000;
}

function TripSchedule({trip,onSaved}:{trip:TripPlan;onSaved:(trip:TripPlan)=>void}){
  const {t}=useTranslation();
  const [editing,setEditing]=useState(false);
  const [date,setDate]=useState(trip.startDate??"");
  const [end,setEnd]=useState(trip.endDate??"");
  const [zone,setZone]=useState(trip.timeZone??"");
  const [time,setTime]=useState(trip.departureTime??"");
  const [offset,setOffset]=useState(trip.departureOffset??"");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  async function save(){
    setBusy(true);setError("");
    try{
      const schedule=date?{startDate:date,endDate:end,timeZone:zone,
        ...(time&&{departure:{date,time,zone,offset:offset||undefined}})}:null;
      const payload={title:trip.title,expectedTripRevision:trip.tripRevision,
        expectedCollectionRevision:trip.collectionRevision,schedule};
      const fingerprint=JSON.stringify(payload);
      if(attempt.current?.fingerprint!==fingerprint) attempt.current={fingerprint,key:crypto.randomUUID()};
      await request("trips/"+trip.tripId,payload,undefined,"PATCH",attempt.current.key);
      onSaved(await request("trips/"+trip.tripId+"/plan"));
      setEditing(false);
    }catch{
      setError(t("trips.scheduleError","Couldn’t save the schedule. Check the dates, time zone and UTC offset, then try again."));
    }finally{setBusy(false);}
  }
  if(!editing)return <button type="button" className="underline" onClick={()=>setEditing(true)}>{t("trips.editSchedule","Edit schedule")}</button>;
  return <form className="grid gap-3 rounded-xl border border-dashboard p-4" onSubmit={event=>{event.preventDefault();void save();}}>
    <label>{t("trips.start","Start date")} <input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>
    {date&&<>
      <label>{t("trips.end","End date")} <input type="date" min={date} value={end} required onChange={event=>setEnd(event.target.value)}/></label>
      <label>{t("trips.zone","Time zone")} <input value={zone} required onChange={event=>{setZone(event.target.value);setOffset("");}}/></label>
      <label>{t("trips.departure","Departure time (optional)")} <input type="time" value={time} onChange={event=>{setTime(event.target.value);setOffset("");}}/></label>
      {time&&<label>{t("trips.offset","UTC offset for repeated local times")} <input placeholder="+08:00" value={offset} onChange={event=>setOffset(event.target.value)}/></label>}
    </>}
    {!!error&&<p role="alert">{error}</p>}
    <div className="flex gap-4">
      <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white">{t("trips.saveSchedule","Save schedule")}</button>
      <button type="button" disabled={busy} onClick={()=>setEditing(false)}>{t("trips.cancel","Cancel")}</button>
    </div>
  </form>;
}
