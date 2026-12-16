import {guideReadableBlocksSchema,type GuidePlanSection} from "../../../../tunes/shared/explorersGuideContract";
import PlanDetails from "./GuideEditor/PlanDetails";
import {useGooglePlaceResults} from "./GuideEditor/GooglePlaceResults";
import {QRCodeSVG} from "qrcode.react";
import {SharePanel} from "../Phase1/SharePanel";
import {ParticipationPanel} from "../Participation/ParticipationPanel";
import type {TripSummary} from "./PublicTrip";
import {ScheduledStart} from "../shared/ScheduledStart";
import {useEffect,useRef,useState} from "react";
import {Link,useNavigate,useParams,useSearchParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {explorersApiClient} from "../../lib/explorersApiClient";

import {tripDateConflict,type TripHostedDate} from "../../../../tunes/shared/phase1/trips";

const path="/recommendations/guides/trips";
export const tripsEnabled=()=>import.meta.env.VITE_PHASE1_TRIPS==="true";
type TripPlan={tripId:string;targetId:string;canManage:boolean;title:string;sectionCount:number;nextOrder:number|null;tripRevision:number;collectionRevision:number;startDate:string|null;endDate:string|null;
  sourceCredit?:{title:string;author:string;slug:string;handle:string}|null;
  hostedDates?: (TripHostedDate & {sectionId:string;localId:string})[];
  timeZone:string|null;startsAt?:string|null;departureOffset?:string|null;departureTime?:string|null;sections:{id:string;displayOrder:number;title:string;description:string|null;blocks:GuidePlanSection["blocks"]}[]};

export default function TripsPage(){
  const {tripId}=useParams();
  const [query]=useSearchParams();
  const {t}=useTranslation();
  const navigate=useNavigate();
  const linkedGuideId=query.get("guide");
  const publicGuideId=query.get("source");
  const [publicGuide,setPublicGuide]=useState<{id:string;title:string;expectedRevision:number;expectedLegacyRevision:number}>();
  const [sourceReload,setSourceReload]=useState(0);
  const [selectedGuideId,setSelectedGuideId]=useState("");
  const guideId=linkedGuideId??selectedGuideId;
  const [guideChoices,setGuideChoices]=useState<{id:string;title:string}[]>([]);
  const [guideListFailed,setGuideListFailed]=useState(false);
  const [showGuidePicker,setShowGuidePicker]=useState(false);
  const [showSavedPicker,setShowSavedPicker]=useState(false);
  const [savedChoices,setSavedChoices]=useState<{targetId:string;title:string;detail:string}[]>([]);
  const [savedOffset,setSavedOffset]=useState<number|null>(null);
  const [savedLoaded,setSavedLoaded]=useState(false);
  const [loadingSaved,setLoadingSaved]=useState(false);
  const [savedPageFailed,setSavedPageFailed]=useState(false);
  const [savedSelection,setSavedSelection]=useState<string[]>([]);
  const [sourceFailed,setSourceFailed]=useState(false);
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
    if(!showGuidePicker||linkedGuideId||publicGuideId||tripId)return;
    const controller=new AbortController();
    setGuideListFailed(false);
    explorersApiClient.getAllMyCollections({category:"guides",status:"active",limit:50},controller.signal)
      .then(result=>{
        if(controller.signal.aborted)return;
        setGuideChoices(result.items.filter(guide=>!guide.isSample));
      },()=>{if(!controller.signal.aborted)setGuideListFailed(true);});
    return ()=>controller.abort();
  },[showGuidePicker,linkedGuideId,publicGuideId,tripId]);

  useEffect(()=>{
    if(tripId||(!publicGuideId&&!showSavedPicker))return;
    let current=true;
    setSourceFailed(false);
    setPublicGuide(undefined);
    setSavedChoices([]);
    setSavedSelection([]);
    setSavedOffset(null);
    setSavedLoaded(false);
    setSavedPageFailed(false);
    request("trips/sources/"+encodeURIComponent(publicGuideId??"saved")).then(data=>{
      if(!current)return;
      if(publicGuideId)setPublicGuide({...data,id:publicGuideId});
      else{
        setSavedChoices(data.items);
        setSavedOffset(data.nextOffset);
        setSavedLoaded(true);
      }
    },()=>{if(current)setSourceFailed(true);});
    return ()=>{current=false;};
  },[publicGuideId,showSavedPicker,tripId,sourceReload]);

  const publicSource=publicGuide?.id===publicGuideId?publicGuide:undefined;
  const canCreate=(!publicGuideId||!!publicSource)&&(!showSavedPicker||savedSelection.length>0);

  async function moreSaved(){
    if(savedOffset===null||loadingSaved)return;
    setLoadingSaved(true);
    setSavedPageFailed(false);
    try{
      const data=await request("trips/sources/saved?offset="+savedOffset);
      setSavedChoices(current=>{
        const known=new Set(current.map(choice=>choice.targetId));
        return [...current,...data.items.filter((choice:{targetId:string})=>!known.has(choice.targetId))];
      });
      setSavedOffset(data.nextOffset);
    }catch{
      setSavedPageFailed(true);
    }finally{
      setLoadingSaved(false);
    }
  }

  async function create(){
    if(busy||!title.trim()||!canCreate)return;
    setBusy(true);
    setFailed(false);
    try {
      const form=JSON.stringify([title.trim(),start,end,zone,guideId,publicSource,savedSelection]);
      if(attempt.current?.form!==form){
        const guide=guideId?await explorersApiClient.readMyGuidePlan(guideId):null;
        const source=publicSource?{kind:"guide",guideId:publicSource.id,expectedRevision:publicSource.expectedRevision,
          expectedLegacyRevision:publicSource.expectedLegacyRevision}
          :guide?{kind:"guide",guideId:guide.collectionId,expectedRevision:guide.collectionRevision,
            expectedLegacyRevision:guide.legacyRevision}
          :showSavedPicker?{kind:"saved",targetIds:savedSelection}:{kind:"blank"};
        const payload={title:title.trim(),source,...(start&&{startDate:start,endDate:end,timeZone:zone.trim()})};
        attempt.current={payload,key:crypto.randomUUID(),form};
      }
      const {payload,key}=attempt.current;
      const result=await request("trips",payload,undefined,"POST",key);
      navigate(path+"/"+result.tripId);
    }catch(error){
      const status=(error as {status?:number}).status;
      if(status===409||status===404){
        attempt.current=undefined;
        if(publicGuideId||showSavedPicker)setSourceReload(value=>value+1);
      }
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
        ?{...current,nextOrder:next.nextOrder,hostedDates:[...(current.hostedDates??[]),...(next.hostedDates??[])],
          sections:[...current.sections,...next.sections]}:current);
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

  async function changeDay(trip:TripPlan,dayId:string,change:"add"|"up"|"remove"){
    if(busy)return;
    setBusy(true);
    setFailed(false);
    const path="trips/"+trip.tripId;
    try{
      await request(path+"/days/"+dayId+"/order",{expectedRevision:trip.tripRevision,
        expectedPlanRevision:trip.collectionRevision,change});
      setPlan(await request(path+"/plan"));
    }catch{
      setFailed(true);
    }finally{
      setBusy(false);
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
      {plan.sourceCredit&&<Link className="underline" to={"/"+encodeURIComponent(plan.sourceCredit.handle)+"/guides/"+encodeURIComponent(plan.sourceCredit.slug)}>
        {t("guides.sourceCredit",{defaultValue:"Based on {{title}} by {{author}}",...plan.sourceCredit})}
      </Link>}
      {plan.startDate&&<p>{plan.startDate} – {plan.endDate} · {plan.timeZone}</p>}
      {plan.startsAt&&plan.timeZone&&<ScheduledStart instant={plan.startsAt} eventZone={plan.timeZone} offset={plan.departureOffset??undefined}/>}
      {plan.canManage&&<TripAccess key={plan.targetId} targetId={plan.targetId} timed={!!plan.startsAt}
        onChanged={()=>void request("trips/"+plan.tripId+"/plan").then(setPlan,()=>setFailed(true))}/> }
      {plan.canManage&&<TripSchedule key={plan.tripId+":"+plan.tripRevision} trip={plan} onSaved={setPlan}/>}
      {plan.canManage&&import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"&&
        <button type="button" disabled={busy} className="underline" onClick={()=>void exportGuide(plan)}>
          {t("trips.exportGuide","Save itinerary as a new Guide")}
        </button>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{t("trips.itinerary","Itinerary")}</h2>
        {plan.sectionCount<60&&<button className="min-h-11 underline" type="button" disabled={busy}
          onClick={()=>void changeDay(plan,plan.tripId,"add")}>Add day</button>}
      </div>
      <ol className="space-y-3">{plan.sections.map(day=><li key={day.id} className="rounded-xl border border-dashboard p-4">
        <h3 className="font-semibold">{day.title||t("trips.day","Day {{day}}",{day:day.displayOrder+1})}</h3>
        {day.description&&<p>{day.description}</p>}
        {(plan.hostedDates??[]).filter(hosted=>hosted.sectionId===day.id).map(hosted=>{
          const conflict=tripDateConflict(plan,hosted,day.displayOrder);
          return conflict&&<p key={hosted.localId} role="status" className="my-2 rounded-lg border p-2">
            {hosted.title} {conflict==="outside-trip"?"falls outside the Trip dates.":"takes place on a different itinerary day."}
          </p>;
        })}
        <TripDayEditor key={plan.collectionRevision+":"+day.id} trip={plan} day={day} onSaved={setPlan}/>
        <TripDayContent trip={plan} day={day} onSaved={setPlan}/>
        <details><summary>Day options</summary>
          <button type="button" disabled={busy||day.displayOrder===0} onClick={()=>void changeDay(plan,day.id,"up")}>Move day up</button>
          {" "}<button type="button" disabled={busy||plan.sectionCount<=1} onClick={()=>{if(window.confirm("Remove this day from the Trip?"))void changeDay(plan,day.id,"remove");}}>Remove day</button>
        </details>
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
      {(guideId||publicSource)&&<p>{publicSource
        ?t("trips.independentNamedCopy","Start with an independent copy of {{title}}.",{title:publicSource.title})
        :t("trips.independentCopy","Start with an independent copy of this Guide.")}</p>}
      {sourceFailed&&<div role="alert">
        <p>{t("trips.sourceUnavailable","Couldn’t load the Trip source.")}</p>
        <button type="button" className="underline" onClick={()=>setSourceReload(value=>value+1)}>{t("trips.retrySource","Retry")}</button>
      </div>}
      <form className="grid gap-4" onSubmit={event=>{event.preventDefault();void create();}}>
        <label>{t("trips.title","Trip title")}<input className="block w-full rounded border border-dashboard p-2" value={title} onChange={event=>setTitle(event.target.value)} required maxLength={200}/></label>
        {!linkedGuideId&&!publicGuideId&&<div className="grid gap-2">
          <label>
            <input type="checkbox" checked={showGuidePicker} onChange={event=>{
              setShowGuidePicker(event.target.checked);
              setShowSavedPicker(false);
              setSavedSelection([]);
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
          {import.meta.env.VITE_PHASE1_SAVED==="true"&&<label>
            <input type="checkbox" checked={showSavedPicker} disabled={loadingSaved} onChange={event=>{
              setShowSavedPicker(event.target.checked);
              setShowGuidePicker(false);
              setSelectedGuideId("");
              setSavedSelection([]);
            }}/>
            {" "}{t("trips.useSaved","Start from Saved")}
          </label>}
          {showSavedPicker&&savedChoices.length>0&&<fieldset className="grid gap-2">
            <legend>{t("trips.selectSaved","Choose Saved items")}</legend>
            {savedChoices.map(choice=><label key={choice.targetId}>
              <input type="checkbox" checked={savedSelection.includes(choice.targetId)}
                disabled={savedSelection.length>=120&&!savedSelection.includes(choice.targetId)} onChange={event=>{
                setSavedSelection(current=>event.target.checked?[...current,choice.targetId]:current.filter(id=>id!==choice.targetId));
              }}/>
              {" "}{choice.title}{choice.detail&&<span className="text-sm"> · {choice.detail}</span>}
            </label>)}
          </fieldset>}
          {showSavedPicker&&savedOffset!==null&&<button type="button" className="justify-self-start underline"
            disabled={loadingSaved||busy} onClick={()=>void moreSaved()}>{t("trips.moreSaved","Load more Saved items")}</button>}
          {showSavedPicker&&savedLoaded&&!savedChoices.length&&<p>{t("trips.noSaved","No available Saved items.")}</p>}
          {showSavedPicker&&savedPageFailed&&<p role="alert">{t("trips.savedPageError","Couldn’t load more Saved items. Try again.")}</p>}
        </div>}
        <label>{t("trips.start","Start date")}<input className="block rounded border border-dashboard p-2" type="date" value={start} onChange={event=>setStart(event.target.value)}/></label>
        {!!start&&<>
          <label>{t("trips.end","End date")}<input className="block rounded border border-dashboard p-2" type="date" min={start} value={end} onChange={event=>setEnd(event.target.value)} required/></label>
          <label>{t("trips.zone","Time zone")}<input className="block rounded border border-dashboard p-2" value={zone} onChange={event=>setZone(event.target.value)} placeholder="Asia/Makassar" required/></label>
        </>}
        <button disabled={busy||!canCreate} className="justify-self-start rounded-lg bg-blue-700 px-4 py-2 text-white" type="submit">{t("trips.create","Create trip")}</button>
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
  const [confirmChange,setConfirmChange]=useState(false);
  const [date,setDate]=useState(trip.startDate??"");
  const [end,setEnd]=useState(trip.endDate??"");
  const [zone,setZone]=useState(trip.timeZone??"");
  const [time,setTime]=useState(trip.departureTime??"");
  const [offset,setOffset]=useState(trip.departureOffset??"");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);
  const conflicts=(trip.hostedDates??[]).filter(hosted=>tripDateConflict({startDate:date,endDate:end,timeZone:zone},hosted));
  async function save(){
    setBusy(true);setError("");
    try{
      const schedule=date?{startDate:date,endDate:end,timeZone:zone,
        ...(time&&{departure:{date,time,zone,offset:offset||undefined}})}:null;
      const access=confirmChange?await request("trips/targets/"+trip.targetId):undefined;
      const payload={title:trip.title,expectedTripRevision:trip.tripRevision,
        ...(access?{expectedAccessRevision:access.accessRevision,confirmScheduleChange:true}:{}),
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
    {conflicts.length>0&&<div role="status" className="rounded-lg border p-3">
      <p>These hosted experiences fall outside the proposed Trip dates. Extend the date range or adjust the itinerary.</p>
      <ul>{[...new Set(conflicts.map(hosted=>hosted.title))].map(title=><li key={title}>{title}</li>)}</ul>
    </div>}
    {!!error&&<p role="alert">{error}</p>}
    {trip.startsAt&&<label><input type="checkbox" checked={confirmChange} onChange={event=>setConfirmChange(event.target.checked)}/> Keep existing places and notify participants if the schedule changes</label>}
    <div className="flex gap-4">
      <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white">{t("trips.saveSchedule","Save schedule")}</button>
      <button type="button" disabled={busy} onClick={()=>setEditing(false)}>{t("trips.cancel","Cancel")}</button>
    </div>
  </form>;
}

function TripAccess({targetId,timed,onChanged}:{targetId:string;timed:boolean;onChanged:()=>void}){
  const [tab,setTab]=useState<"overview"|"people"|"share"|"manage">("overview");
  const [confirmCancel,setConfirmCancel]=useState(false);
  const [summary,setSummary]=useState<TripSummary>();
  const [revision,refresh]=useState(0);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let current=true;
    request("trips/targets/"+targetId).then(value=>{if(current)setSummary(value);},()=>{if(current)setError(true);});
    return ()=>{current=false;};
  },[targetId,timed,revision]);
  return <section className="grid gap-4 rounded-xl border border-dashboard p-4" aria-label="Trip management">
    <nav className="flex flex-wrap gap-4" aria-label="Trip sections">
      {([["overview","Overview"],["people","Manage people"],["share","Share"],["manage","Manage"]] as const).map(([id,label])=>
        <button key={id} type="button" className="min-h-11 underline-offset-4" aria-pressed={id===tab} onClick={()=>setTab(id)}>{label}</button>)}
    </nav>
    {error&&<p role="alert">Couldn’t update this trip. Refresh and try again.</p>}
    {summary?.cancelled&&<p role="status">This trip was cancelled.</p>}
    {tab==="manage"&&summary&&!summary.cancelled&&<div className="grid gap-3">
      {confirmCancel&&<p>Cancel this departure and notify everyone with a confirmed place or pending request?</p>}
      <button type="button" className="justify-self-start underline" disabled={busy} onClick={async()=>{
        if(!confirmCancel){setConfirmCancel(true);return;}
        setBusy(true);
        setError(false);
        try{
          setSummary(await request("trips/targets/"+targetId+"/cancel",{
            expectedRevision:summary.revision,expectedAccessRevision:summary.accessRevision,confirm:true,
          }));
          setConfirmCancel(false);
          onChanged();
        }catch{setError(true);}
        finally{setBusy(false);}
      }}>{confirmCancel?"Confirm cancellation":"Cancel trip"}</button>
      {confirmCancel&&<button type="button" onClick={()=>setConfirmCancel(false)}>Keep trip</button>}
    </div>}
    {tab==="people"&&!summary?.cancelled&&(timed&&summary?<div className="grid gap-4">
      <form className="grid gap-3" key={summary.revision} onSubmit={async event=>{
        event.preventDefault();
        if(busy)return;
        const form=new FormData(event.currentTarget);
        const capacity=String(form.get("capacity")??"").trim();
        setBusy(true);
        setError(false);
        try{
          setSummary(await request("trips/targets/"+targetId+"/participation",{
            expectedRevision:summary.revision,expectedAccessRevision:summary.accessRevision,mode:form.get("mode"),
            capacity:capacity?Number(capacity):null,
          },undefined,"PATCH"));
          onChanged();
        }catch{setError(true);}
        finally{setBusy(false);}
      }}>
        <label>Participation <select name="mode" defaultValue={summary.mode}>
          <option value="view">View only</option><option value="instant">Join</option><option value="request">Request to join</option>
        </select></label>
        <label>Capacity <input name="capacity" type="number" min="1" max="10000" defaultValue={summary.capacity??""}/></label>
        <button className="justify-self-start underline" disabled={busy}>Save participation</button>
      </form>
      <ParticipationPanel key={summary.revision+":"+summary.accessRevision} targetId={targetId} trip/>
    </div>:<p>Set a departure time and time zone to enable participation.</p>)}
    {tab==="share"&&summary&&<SharePanel key={summary.accessRevision} data={{
      targetId,revision:summary.accessRevision,audience:summary.audience,published:summary.published,
    }} reload={()=>refresh(value=>value+1)} allowPublic subject="trip">
      {summary.audience==="public"&&summary.published&&summary.handle&&<div className="grid gap-2">
        <a className="underline" href={"/"+encodeURIComponent(summary.handle)+"/guides/trips/"+targetId}>Open public Trip</a>
        <QRCodeSVG value={location.origin+"/"+encodeURIComponent(summary.handle)+"/guides/trips/"+targetId} size={144}/>
      </div>}
    </SharePanel>}
  </section>;
}

function TripDayEditor({trip,day,onSaved}:{trip:TripPlan;day:TripPlan["sections"][number];onSaved:(plan:TripPlan)=>void}){
  const [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  if(!editing)return <button className="underline" type="button" onClick={()=>setEditing(true)}>Edit day</button>;
  return <form className="grid gap-2" onSubmit={async event=>{
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    const path="trips/"+trip.tripId;
    try{
      const saved=await request(path+"/days/"+day.id,{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,
        title:String(form.get("title")??"").trim(),description:String(form.get("description")??"").trim()||null,
      },undefined,"PATCH");
      const title=String(form.get("title")??"").trim();
      const description=String(form.get("description")??"").trim()||null;
      onSaved({...trip,collectionRevision:saved.collectionRevision,
        sections:trip.sections.map(row=>row.id===day.id?{...row,title,description}:row)});
    }catch{setFailed(true);}
    finally{setBusy(false);}
  }}>
    <label>Day title <input name="title" defaultValue={day.title} maxLength={200}/></label>
    <label>Day notes <textarea name="description" defaultValue={day.description??""} maxLength={20000}/></label>
    {failed&&<p role="alert">Couldn’t save this day. Refresh and try again.</p>}
    <button disabled={busy}>Save day</button>
    <button type="button" onClick={()=>setEditing(false)}>Close</button>
  </form>;
}

type TripSearchSource="recommendations"|"experiences"|"saved"|"lists";
type TripChoice={title:string}&({collectionId:string;recommendationId:string;listTitle:string;handle:string}|
  {targetId:string;detail:string|null;kind:"catalogItem"|"experience"|"list"});

function TripDayContent({trip,day,onSaved}:{trip:TripPlan;day:TripPlan["sections"][number];onSaved:(plan:TripPlan)=>void}){
  const [panel,setPanel]=useState<"itinerary"|"stay"|"transport"|"budget"|"tips"|"checklists">("itinerary");
  const [error,setError]=useState(false);
  const [saving,setSaving]=useState(false);
  const [search,setSearch]=useState("");
  const [placeSearch,setPlaceSearch]=useState("");
  const places=useGooglePlaceResults(placeSearch);
  const [source,setSource]=useState<TripSearchSource>("recommendations");
  const [choices,setChoices]=useState<TripChoice[]>();
  async function addRecommendation(choice:TripChoice){
    const selection="recommendationId" in choice
      ?{collectionId:choice.collectionId,recommendationId:choice.recommendationId}
      :{targetId:choice.targetId,fromSaved:source==="saved"};
    if(saving)return;
    setSaving(true);
    setError(false);
    const path="trips/"+trip.tripId;
    try{
      const receipt=await request(path+"/days/"+day.id+"/recommendations",{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,
        ...selection,
      });
      const query=day.displayOrder>0?"?"+new URLSearchParams({afterOrder:String(day.displayOrder-1),
        tripRevision:String(trip.tripRevision),collectionRevision:String(receipt.collectionRevision)}):"";
      const updated:TripPlan=await request(path+"/plan"+query);
      const changed=updated.sections.find(section=>section.id===day.id);
      if(!changed)throw Error("Trip day changed");
      onSaved({...trip,collectionRevision:updated.collectionRevision,
        hostedDates:[...(trip.hostedDates??[]).filter(hosted=>hosted.sectionId!==day.id),
          ...(updated.hostedDates??[]).filter(hosted=>hosted.sectionId===day.id)],
        sections:trip.sections.map(section=>section.id===day.id?changed:section)});
      setChoices(undefined);
      setSearch("");
    }catch{setError(true);}
    finally{setSaving(false);}
  }
  async function saveDay(_id:string,blocks:unknown){
    if(saving)return false;
    setSaving(true);
    setError(false);
    try{
      const parsed=guideReadableBlocksSchema.parse(blocks);
      const receipt=await request("trips/"+trip.tripId+"/days/"+day.id+"/blocks",{
        expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision,blocks:parsed,
      },undefined,"PUT");
      onSaved({...trip,collectionRevision:receipt.collectionRevision,
        hostedDates:trip.hostedDates?.filter(hosted=>hosted.sectionId!==day.id||parsed.items.some(item=>item.localId===hosted.localId)),
        sections:trip.sections.map(row=>row.id===day.id?{...row,blocks:parsed}:row)});
      return true;
    }catch{
      setError(true);
      return false;
    }finally{setSaving(false);}
  }
  function withItems(items:GuidePlanSection["blocks"]["items"]){
    const ids=new Set([...items,...day.blocks.stay.accommodations,...day.blocks.activities.activities,
      ...day.blocks.packingList.items,...day.blocks.preTasks.items].map(item=>item.localId));
    void saveDay(day.id,{...day.blocks,items,budget:{...day.blocks.budget,entries:day.blocks.budget.entries.filter(row=>ids.has(row.localId))},
      transport:{segments:day.blocks.transport.segments.filter(leg=>ids.has(leg.fromLocalId)&&ids.has(leg.toLocalId))}});
  }
  return <details className="mt-3">
    <summary className="cursor-pointer">Edit itinerary details</summary>
    <div className="grid gap-3 py-3">
      <div className="flex flex-wrap gap-3">{(["itinerary","stay","transport","budget","tips","checklists"] as const).map(tab=>
        <button type="button" key={tab} aria-pressed={tab===panel} className="min-h-11 capitalize underline" onClick={()=>setPanel(tab)}>{tab}</button>)}</div>
      {error&&<p role="alert">Couldn’t save these changes. Refresh the Trip and try again.</p>}
      {panel==="itinerary"&&<>
        <ol className="grid gap-2">{day.blocks.items.map((item,index)=><li key={item.localId} className="flex flex-wrap items-center gap-2">
          <span>{item.timeLabel&&item.timeLabel+" · "}{item.kind==="note"?item.text:item.kind==="place"?item.place.name:item.snapshot.title}</span>
          {index>0&&<button type="button" disabled={saving} aria-label={"Move entry "+(index+1)+" up"} onClick={()=>{
            const items=[...day.blocks.items];[items[index-1],items[index]]=[items[index],items[index-1]];
            withItems(items);
          }}>Move up</button>}
          <label>Time <input type="time" key={String(item.timeLabel)} defaultValue={item.timeLabel??""} disabled={saving}
            onBlur={event=>{const timeLabel=event.target.value||null;if(timeLabel!==item.timeLabel)
              withItems(day.blocks.items.map(row=>row.localId===item.localId?{...row,timeLabel}:row));}}/></label>
          <button type="button" disabled={saving} onClick={()=>withItems(day.blocks.items.filter(row=>row.localId!==item.localId))}>Remove</button>
        </li>)}</ol>
        <form className="grid gap-2" onSubmit={event=>{
          event.preventDefault();
          const form=event.currentTarget;
          const data=new FormData(form),text=String(data.get("note")??"").trim(),timeLabel=String(data.get("time")??"")||null;
          if(!text)return;
          const id=crypto.randomUUID();
          const item=data.get("kind")==="place"
            ?{kind:"place" as const,localId:id,timeLabel,place:{localId:id,placeId:id,name:text,formattedAddress:null,
              geometry:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,
              budgetAmount:null,budgetCurrency:null,source:"manual" as const,verified:false}}
            :{kind:"note" as const,localId:id,timeLabel,text};
          void saveDay(day.id,{...day.blocks,items:[...day.blocks.items,item]}).then(saved=>{if(saved)form.reset();});
        }}>
          <label>Entry type <select name="kind"><option value="note">Note</option><option value="place">Place</option></select></label>
          <label>Place name or note <input name="note" required maxLength={500}/></label>
          <label>Time <input name="time" type="time"/></label>
          <button disabled={saving} className="justify-self-start underline">Add itinerary entry</button>
        </form>
      </>}
      {panel==="itinerary"&&<>
        <section aria-label="Find a mapped place">
          <label>Find a mapped place <input type="search" value={placeSearch} maxLength={120}
            onChange={event=>setPlaceSearch(event.target.value)}/></label>
          <ul className="grid gap-2">{places.map(place=><li key={place.placeId} className="flex flex-wrap items-center gap-2">
            <span>{place.name}{place.formattedAddress&&" · "+place.formattedAddress}</span>
            <button type="button" disabled={saving} onClick={()=>{
              const localId=crypto.randomUUID();
              void saveDay(day.id,{...day.blocks,items:[...day.blocks.items,{kind:"place",localId,timeLabel:null,
                place:{localId,placeId:place.placeId,name:place.name,formattedAddress:place.formattedAddress,types:place.types,
                  geometry:place.lat!==null&&place.lng!==null?{location:{lat:place.lat,lng:place.lng}}:null,
                  tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,
                  source:"google",verified:true}}]}).then(saved=>{if(saved)setPlaceSearch("");});
            }}>Add mapped place</button>
          </li>)}</ul>
        </section>
        <form className="flex flex-wrap gap-3" onSubmit={async event=>{
          event.preventDefault();
          if(saving)return;
          setSaving(true);
          setError(false);
          setChoices(undefined);
          try{
            const result=await request("trips/"+trip.tripId+"/recommendations?"+new URLSearchParams({query:search.trim(),source}));
            setChoices(result.items);
          }catch{setError(true);}
          finally{setSaving(false);}
        }}>
          <label>Search in <select value={source} disabled={saving} onChange={event=>{
            setSource(event.target.value as TripSearchSource);setChoices(undefined);
          }}>
            <option value="recommendations">Public recommendations</option>
            <option value="experiences">Hosted experiences</option>
            <option value="saved">My Saved</option>
            <option value="lists">Public lists</option>
          </select></label>
          <label>{source==="recommendations"?"Find a public recommendation":"Find items to add"} <input type="search" value={search} minLength={2} maxLength={120} required
            onChange={event=>{setSearch(event.target.value);setChoices(undefined);}}/></label>
          <button type="submit" disabled={saving}>{source==="recommendations"?"Search recommendations":"Search"}</button>
        </form>
        {choices?.length===0&&<p role="status">No matching items.</p>}
        {!!choices?.length&&<ul className="grid gap-2">{choices.map(choice=><li key={"recommendationId" in choice?choice.collectionId+":"+choice.recommendationId:choice.targetId}
          className="flex flex-wrap items-center gap-2">
          <span>{choice.title}{" "}
            <span className="text-dashboard-muted">{"recommendationId" in choice
              ? "· "+choice.listTitle+" by @"+choice.handle
              :choice.detail&&"· "+choice.detail}</span>
          </span>
          <button type="button" disabled={saving} onClick={()=>void addRecommendation(choice)}>Add to day</button>
        </li>)}</ul>}
      </>}
      {panel==="checklists"&&(["packingList","preTasks"] as const).map(key=><section key={key}>
        <h4>{key==="packingList"?"Packing list":"Before the Trip"}</h4>
        <ul>{day.blocks[key].items.map(item=><li key={item.localId}><label>
          <input type="checkbox" checked={item.done} disabled={saving} onChange={event=>void saveDay(day.id,{...day.blocks,
            [key]:{items:day.blocks[key].items.map(row=>row.localId===item.localId?{...row,done:event.target.checked}:row)}})}/>
          {item.label}
        </label></li>)}</ul>
        <form onSubmit={event=>{
          event.preventDefault();
          const form=event.currentTarget,label=String(new FormData(form).get("label")??"").trim();
          if(label)void saveDay(day.id,{...day.blocks,[key]:{items:[...day.blocks[key].items,{localId:crypto.randomUUID(),label,done:false}]}})
            .then(saved=>{if(saved)form.reset();});
        }}><input name="label" aria-label={key==="packingList"?"Packing item":"Pre-trip task"} required maxLength={500}/>
          <button disabled={saving}>Add</button>
        </form>
      </section>)}
      {panel!=="itinerary"&&panel!=="checklists"&&<PlanDetails section={panel} day={day} allowStandaloneExpenses={import.meta.env.VITE_PHASE1_GUIDE_STANDALONE_EXPENSES==="true"} saveDay={saveDay}/>}
    </div>
  </details>;
}
