import {useState} from "react";
import {tripAction,tripField} from "./TripWorkspacePresentation";
import type {GuideDayPlace} from "../../../../tunes/shared/explorersGuideContract";
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from "./components/destinationCoordinates";

export default function TripManualPlaceForm({initial,onSave,onCancel}:{initial?:GuideDayPlace;onSave:(place:GuideDayPlace)=>Promise<boolean>;onCancel:()=>void}){
 const [name,setName]=useState(initial?.name??""),[address,setAddress]=useState(initial?.formattedAddress??"");
 const [coordinates,setCoordinates]=useState(initial?.geometry?formatDestinationCoordinates(initial.geometry.location):"");
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const save=async()=>{
  const point=parseDestinationCoordinates(coordinates);
  if(!name.trim()){setMessage("Enter a place name.");return;}
  if(coordinates.trim()&&!point){setMessage("Enter coordinates as latitude, longitude.");return;}
  setBusy(true);setMessage("");
  try{
   const place:GuideDayPlace=initial?{...initial,name:name.trim(),formattedAddress:address.trim()||null,geometry:point?{location:point}:null}:
    {localId:crypto.randomUUID(),placeId:crypto.randomUUID(),name:name.trim(),formattedAddress:address.trim()||null,geometry:point?{location:point}:null,
     types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false};
   if(await onSave(place))onCancel();else setMessage("Couldn’t save this place. Refresh the Trip and try again.");
  }catch{setMessage("Couldn’t save this place. Refresh the Trip and try again.");}
  finally{setBusy(false);}
 };
 return <section aria-label={initial?"Edit place":"Manual place"} className="grid gap-2 rounded-lg border border-dashboard p-3">
  <label>Place name <input className={tripField} value={name} onChange={event=>setName(event.currentTarget.value)} maxLength={500}/></label>
  <label>Address (optional) <input className={tripField} value={address} onChange={event=>setAddress(event.currentTarget.value)} maxLength={1000}/></label>
  <label>Coordinates (optional) <input className={tripField} value={coordinates} onChange={event=>setCoordinates(event.currentTarget.value)} placeholder="Latitude, longitude"/></label>
  <button type="button" className={tripAction} disabled={busy} onClick={async()=>{setMessage("");try{const point=await requestCurrentCoordinates();setCoordinates(formatDestinationCoordinates(point));}catch{setMessage("Could not get your location. Check browser permission or enter coordinates.");}}}>Use my current location</button>
  {message&&<p role="alert">{message}</p>}
  <div className="flex gap-2"><button type="button" className={tripAction} disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className={tripAction} disabled={busy} onClick={()=>void save()}>{busy?"Saving…":initial?"Save place":"Add place"}</button></div>
 </section>;
}
