import {useRef,useState,type FormEvent} from "react";
import {tripDestinationsInput,tripOverviewSchema,tripReceipt,type TripOverview,type TripReceipt,type TripUpdate} from "../../../../tunes/shared/phase1/trips";
import {request} from "../Phase1/shareEntry";
import {TripDestinationFields,type TripDestinationStop} from "./TripDestinationsEditor";
import {TripEditorDialog,tripAction,tripField} from "./TripWorkspacePresentation";

export type TripDetailsSnapshot={
  title:string;
  overview:TripOverview;
  destinations:string[];
  schedule:TripUpdate["schedule"];
  tripRevision:number;
  collectionRevision:number;
};

type Props={
  tripId:string;
  current:TripDetailsSnapshot;
  canEditDestinations:boolean;
  onOverviewSaved:(receipt:TripReceipt,title:string,overview:TripOverview)=>void;
  onDestinationsSaved:(receipt:TripReceipt,destinations:string[])=>void;
  reload:()=>Promise<TripDetailsSnapshot>;
  onClose:()=>void;
};

const destinationStops=(names:string[]):TripDestinationStop[]=>names.map((name,id)=>({id,name}));
const sameRoute=(a:string[],b:string[])=>a.length===b.length&&a.every((name,index)=>name===b[index]);
const revisions=(state:TripDetailsSnapshot)=>({
  expectedTripRevision:state.tripRevision,expectedCollectionRevision:state.collectionRevision,
});

export function TripDetailsEditor({tripId,current,canEditDestinations,onOverviewSaved,onDestinationsSaved,reload,onClose}:Props){
  const [base,setBase]=useState(current);
  const [title,setTitle]=useState(base.title);
  const [summary,setSummary]=useState(base.overview.summary);
  const [relatedPost,setRelatedPost]=useState(base.overview.relatedPostUrl??"");
  const [destinations,setDestinations]=useState(()=>destinationStops(base.destinations));
  const [busy,setBusy]=useState(false);
  const [conflict,setConflict]=useState(false);
  const [error,setError]=useState("");
  const [overviewSaved,setOverviewSaved]=useState(false);
  const attempts=useRef<Partial<Record<"overview"|"destinations",{fingerprint:string;key:string}>>>({});

  const nextTitle=title.trim();
  const nextSummary=summary.trim();
  const nextPost=relatedPost.trim()||null;
  const names=destinations.map(stop=>stop.name.trim());
  const titleChanged=nextTitle!==base.title;
  const summaryChanged=nextSummary!==base.overview.summary;
  const postChanged=nextPost!==base.overview.relatedPostUrl;
  const detailsChanged=titleChanged||summaryChanged||postChanged;
  const routeChanged=canEditDestinations&&!sameRoute(names,base.destinations);
  const stale=conflict||current.tripRevision>base.tripRevision||current.collectionRevision>base.collectionRevision;

  async function send(step:"overview"|"destinations",data:TripUpdate|ReturnType<typeof tripDestinationsInput.parse>){
    const fingerprint=JSON.stringify(data);
    const previous=attempts.current[step];
    const attempt=previous?.fingerprint===fingerprint?previous:{fingerprint,key:crypto.randomUUID()};
    attempts.current[step]=attempt;
    const suffix=step==="destinations"?"/destinations":"";
    return tripReceipt.parse(await request("trips/"+tripId+suffix,data,undefined,"PATCH",attempt.key));
  }

  async function refresh(){
    if(busy)return;
    setError("");setBusy(true);
    try{
      const latest=await reload();
      // Keep the organizer's edits. Bring forward saved values for fields they left untouched.
      if(!titleChanged)setTitle(latest.title);
      if(!summaryChanged)setSummary(latest.overview.summary);
      if(!postChanged)setRelatedPost(latest.overview.relatedPostUrl??"");
      if(!routeChanged)setDestinations(destinationStops(latest.destinations));
      setBase(latest);
      setConflict(false);
    }catch{
      setError("Couldn’t load the latest Trip details. Try again.");
    }finally{
      setBusy(false);
    }
  }

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||stale||!detailsChanged&&!routeChanged)return;
    setError("");
    if(!nextTitle){setError("Enter a Trip title.");return;}
    const overview=tripOverviewSchema.safeParse({...base.overview,summary:nextSummary,relatedPostUrl:nextPost});
    if(!overview.success){setError(overview.error.issues[0]?.message??"Check the Trip overview.");return;}
    const route=tripDestinationsInput.safeParse({...revisions(base),destinations:names});
    if(routeChanged&&!route.success){setError(route.error.issues[0]?.message??"Check the destination names.");return;}

    setBusy(true);
    let saved=base;
    try{
      if(detailsChanged){
        const receipt=await send("overview",{...revisions(base),title:nextTitle,overview:overview.data,schedule:base.schedule});
        saved={...base,tripRevision:receipt.tripRevision,collectionRevision:receipt.collectionRevision,
          title:nextTitle,overview:overview.data};
        setBase(saved);
        setOverviewSaved(true);
        onOverviewSaved(receipt,nextTitle,overview.data);
      }
      if(routeChanged&&route.success){
        const receipt=await send("destinations",{...revisions(saved),destinations:route.data.destinations});
        onDestinationsSaved(receipt,route.data.destinations);
      }
      onClose();
    }catch(failure){
      if((failure as {status?:number}).status===409)setConflict(true);
      else setError(detailsChanged&&saved===base?"Couldn’t save the Trip summary. Try again.":"Couldn’t save the destinations. Try again.");
    }finally{
      setBusy(false);
    }
  }

  return <TripEditorDialog title="Edit Trip details" onClose={()=>{if(!busy)onClose();}}>
    <form className="grid gap-4" onSubmit={event=>void save(event)}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <label>Trip title<input value={title} onChange={event=>setTitle(event.target.value)} maxLength={200} required className={tripField}/></label>
        <label>Overview summary<textarea value={summary} onChange={event=>setSummary(event.target.value)} maxLength={3000} className={tripField+" min-h-24"}/></label>
        {canEditDestinations
          ?<TripDestinationFields stops={destinations} onChange={setDestinations} busy={busy}/>
          :<p className="text-sm text-dashboard-muted">Destinations{base.destinations.length?" · "+base.destinations.join(" → "):" to be decided"}</p>}
        <label>Related post HTTPS URL<input type="url" value={relatedPost} onChange={event=>setRelatedPost(event.target.value)} className={tripField}/></label>
      </fieldset>
      {overviewSaved&&routeChanged&&<p role="status">Trip summary saved. Destinations still need to be saved.</p>}
      {error&&<p role="alert">{error}</p>}
      {stale&&<div className="grid gap-1">
        <p role="alert">The Trip changed. Load the latest saved details to review your remaining edits before saving again.</p>
        <button type="button" disabled={busy} className={tripAction+" justify-self-start"} onClick={()=>void refresh()}>Load latest Trip details</button>
      </div>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} className={tripAction} onClick={onClose}>{overviewSaved?"Close":"Cancel"}</button>
        <button type="submit" disabled={busy||stale||!detailsChanged&&!routeChanged} className={tripAction}>{busy?"Saving…":"Save Trip details"}</button>
      </div>
    </form>
  </TripEditorDialog>;
}
