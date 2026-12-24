import {useRef,useState,type FormEvent} from "react";
import {maxTripDestinations,tripDestinationsInput,tripReceipt,type TripReceipt} from "../../../../tunes/shared/phase1/trips";
import DialogPanel from "../../components/ui/DialogPanel";
import {request} from "../Phase1/shareEntry";
import {useGooglePlaceResults} from "./GuideEditor/GooglePlaceResults";
import {parseDestinationCoordinates} from "./components/destinationCoordinates";

type Stop={id:number;name:string};
type Draft={stops:Stop[];initialNames:string[];tripRevision:number;collectionRevision:number};
type Props={
  tripId:string;tripRevision:number;collectionRevision:number;destinations:string[];readOnly?:boolean;actionOnly?:boolean;
  onSaved:(receipt:TripReceipt,destinations:string[])=>void;
};

function DestinationNameInput({name,index,onChange,busy}:{name:string;index:number;onChange:(name:string)=>void;busy:boolean}){
  const [searching,setSearching]=useState(false);
  const places=useGooglePlaceResults(searching&&!busy&&!parseDestinationCoordinates(name)?name:"");
  return <div className="grid gap-1">
    <label className="grid gap-1 text-sm">Destination {index+1}
      <input value={name} maxLength={500} disabled={busy} onChange={event=>{onChange(event.currentTarget.value);setSearching(true);}}
        placeholder="Search or enter a place name" className="min-h-11 w-full rounded border border-dashboard bg-dashboard-input px-3"/>
    </label>
    {searching&&!busy&&places.length>0&&<ul aria-label={`Search results for destination ${index+1}`} className="grid gap-1">
      {places.map(place=><li key={place.placeId}>
        <button type="button" aria-label={place.formattedAddress?`${place.name}, ${place.formattedAddress}`:place.name}
          className="min-h-11 w-full rounded border border-dashboard px-2 text-left" onClick={()=>{
          onChange(place.name);setSearching(false);
        }}>{place.name}{place.formattedAddress&&<span className="ml-2 text-dashboard-muted">{place.formattedAddress}</span>}</button>
      </li>)}
    </ul>}
  </div>;
}

export default function TripDestinationsEditor({tripId,tripRevision,collectionRevision,destinations,readOnly,actionOnly,onSaved}:Props){
  const [draft,setDraft]=useState<Draft>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const nextId=useRef(0);
  const attempt=useRef<{fingerprint:string;key:string}|undefined>(undefined);

  function open(){
    setError("");
    setDraft({stops:destinations.map(name=>({id:nextId.current++,name})),initialNames:destinations,tripRevision,collectionRevision});
  }

  function updateStops(stops:Stop[]){
    if(draft){setDraft({...draft,stops});setError("");}
  }

  const names=draft?.stops.map(stop=>stop.name)??[];
  const changed=!!draft&&(names.length!==draft.initialNames.length||names.some((name,index)=>name.trim()!==draft.initialNames[index]));
  const stale=!!draft&&(draft.tripRevision!==tripRevision||draft.collectionRevision!==collectionRevision);

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!draft||!changed||busy||readOnly||stale)return;
    const validation=tripDestinationsInput.safeParse({
      expectedTripRevision:draft.tripRevision,expectedCollectionRevision:draft.collectionRevision,destinations:names,
    });
    if(!validation.success){setError(validation.error.issues[0]?.message??"Check the destination names.");return;}

    const payload=validation.data;
    const fingerprint=JSON.stringify(payload);
    if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
    setBusy(true);setError("");
    try{
      const receipt=tripReceipt.parse(await request(`trips/${tripId}/destinations`,payload,undefined,"PATCH",attempt.current.key));
      setDraft(undefined);
      onSaved(receipt,payload.destinations);
    }catch(failure){
      const conflict=(failure as {status?:number}).status===409;
      setError(conflict?"The Trip changed. Reload it before saving destinations again.":"Couldn’t save the Trip destinations. Try again.");
    }finally{setBusy(false);}
  }

  return <section aria-label="Itinerary destinations" className="grid gap-2">
    {!actionOnly&&<>
      <h2 className="font-semibold">Itinerary destinations</h2>
      <p>{destinations.length?destinations.join(" → "):"No destinations added."}</p>
    </>}
    {!readOnly&&<button type="button" className="min-h-11 justify-self-start underline" onClick={open}>Edit itinerary destinations</button>}
    {draft&&<>
      <div className="fixed inset-0 z-[150] bg-black/50"/>
      <DialogPanel ariaLabel="Edit itinerary destinations" onClose={()=>{if(!busy)setDraft(undefined);}}
        className="fixed inset-x-0 bottom-0 z-[151] mx-auto max-h-[90dvh] max-w-xl overflow-y-auto rounded-t-2xl border border-dashboard bg-dashboard p-5 md:bottom-auto md:top-[5dvh] md:rounded-2xl">
        <h2 className="text-lg font-semibold">Edit itinerary destinations</h2>
        <p className="text-sm text-dashboard-muted">These names appear on the Trip cover in this order.</p>
        <form className="mt-3 space-y-3" onSubmit={event=>void save(event)}>
          <ol className="grid gap-2" aria-label="Ordered destinations">
            {draft.stops.map((stop,index)=><li key={stop.id} className="space-y-2 rounded border border-dashboard p-2">
              <DestinationNameInput name={stop.name} index={index} busy={busy} onChange={name=>updateStops(draft.stops.map(item=>item.id===stop.id?{...item,name}:item))}/>
              <div className="flex flex-wrap gap-x-3">
                {([-1,1] as const).map(delta=>{
                  const target=index+delta;
                  const direction=delta===-1?"up":"down";
                  return <button type="button" key={direction} className="min-h-11 underline disabled:opacity-50"
                    aria-label={`Move destination ${index+1} ${direction}`} disabled={busy||target<0||target>=draft.stops.length} onClick={()=>{
                      const next=[...draft.stops];[next[index],next[target]]=[next[target],next[index]];updateStops(next);
                    }}>Move {direction}</button>;
                })}
                <button type="button" className="min-h-11 underline" aria-label={`Remove destination ${index+1}`} disabled={busy}
                  onClick={()=>updateStops(draft.stops.filter(item=>item.id!==stop.id))}>Remove</button>
              </div>
            </li>)}
          </ol>
          <button type="button" className="min-h-11 underline" disabled={busy||draft.stops.length>=maxTripDestinations}
            onClick={()=>updateStops([...draft.stops,{id:nextId.current++,name:""}])}>Add destination</button>
          {(stale||error)&&<p role="alert">{stale?"The Trip changed. Reopen this editor to use the latest destinations.":error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" className="min-h-11 px-3" disabled={busy} onClick={()=>setDraft(undefined)}>Cancel</button>
            <button type="submit" className="min-h-11 rounded border border-dashboard px-3" disabled={busy||readOnly||!changed||stale}>
              {busy?"Saving…":"Save destinations"}
            </button>
          </div>
        </form>
      </DialogPanel>
    </>}
  </section>;
}
