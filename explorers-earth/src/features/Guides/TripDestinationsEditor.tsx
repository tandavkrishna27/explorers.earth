import {useRef,useState} from "react";
import {maxTripDestinations} from "../../../../tunes/shared/phase1/trips";
import {useGooglePlaceResults} from "./GuideEditor/GooglePlaceResults";
import {parseDestinationCoordinates} from "./components/destinationCoordinates";
import {tripField} from "./TripWorkspacePresentation";

export type TripDestinationStop={id:number;name:string};

function DestinationNameInput({name,index,onChange,busy}:{name:string;index:number;onChange:(name:string)=>void;busy:boolean}){
  const [searching,setSearching]=useState(false);
  const places=useGooglePlaceResults(searching&&!busy&&!parseDestinationCoordinates(name)?name:"");
  return <div className="grid gap-1">
    <label className="grid gap-1 text-sm">Destination {index+1}
      <input value={name} maxLength={500} disabled={busy} onChange={event=>{onChange(event.currentTarget.value);setSearching(true);}}
        placeholder="Search or enter a place name" className={tripField}/>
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

export function TripDestinationFields({stops,onChange,busy}:{stops:TripDestinationStop[];onChange:(next:TripDestinationStop[])=>void;busy:boolean}){
  const nextId=useRef(stops.length);
  return <fieldset className="grid min-w-0 gap-2" disabled={busy}>
    <legend className="mb-1 font-medium">Destinations</legend>
    <p className="text-sm text-dashboard-muted">These names appear on the Trip cover in this order.</p>
    {stops.length>0&&<ol className="grid gap-2" aria-label="Ordered destinations">{stops.map((stop,index)=>
      <li key={stop.id} className="space-y-1 rounded-lg border border-dashboard p-2">
        <DestinationNameInput name={stop.name} index={index} busy={busy}
          onChange={name=>onChange(stops.map(item=>item.id===stop.id?{...item,name}:item))}/>
        <div className="flex flex-wrap gap-x-3">
          {([-1,1] as const).map(delta=>{
            const target=index+delta;
            const direction=delta===-1?"up":"down";
            return <button type="button" key={direction} className="min-h-11 underline disabled:opacity-50"
              aria-label={`Move destination ${index+1} ${direction}`} disabled={target<0||target>=stops.length} onClick={()=>{
                const next=[...stops];
                [next[index],next[target]]=[next[target],next[index]];
                onChange(next);
              }}>Move {direction}</button>;
          })}
          <button type="button" className="min-h-11 underline" aria-label={`Remove destination ${index+1}`}
            onClick={()=>onChange(stops.filter(item=>item.id!==stop.id))}>Remove</button>
        </div>
      </li>)}</ol>}
    <button type="button" className="min-h-11 justify-self-start underline" disabled={stops.length>=maxTripDestinations}
      onClick={()=>{
        nextId.current=Math.max(nextId.current,...stops.map(stop=>stop.id))+1;
        onChange([...stops,{id:nextId.current,name:""}]);
      }}>Add destination</button>
  </fieldset>;
}
