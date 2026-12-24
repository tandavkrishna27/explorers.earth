import {useGooglePlaceResults} from "./GuideEditor/GooglePlaceResults";
import {parseDestinationCoordinates} from "./components/destinationCoordinates";
import {tripField} from "./TripWorkspacePresentation";

export default function TripMeetingPlacePicker({value,onChange,onPick}:{value:string;onChange:(value:string)=>void;onPick:(place:{name:string;latitude:number|null;longitude:number|null})=>void}){
 const places=useGooglePlaceResults(value),coordinates=parseDestinationCoordinates(value);
 return <div className="grid gap-2">
  <label>Meeting place name or coordinates<input value={value} onChange={event=>onChange(event.currentTarget.value)} maxLength={200} className={tripField}/></label>
  {!!places.length&&<ul aria-label="Meeting place search results" className="grid gap-1">{places.map(place=><li key={place.placeId}>
   <button type="button" className="min-h-11 w-full rounded border border-dashboard px-3 text-left" onClick={()=>onPick({name:place.name,latitude:place.lat,longitude:place.lng})}>
    {place.name}{place.formattedAddress&&<span className="ml-2 text-dashboard-muted">{place.formattedAddress}</span>}
   </button></li>)}</ul>}
  {coordinates&&<button type="button" className="min-h-11 justify-self-start rounded border border-dashboard px-3" onClick={()=>onPick({name:value.trim(),latitude:coordinates.lat,longitude:coordinates.lng})}>Use coordinates</button>}
 </div>;
}
