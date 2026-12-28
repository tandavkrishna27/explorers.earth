import {useEffect,useId,useRef,useState} from "react";
import {tripAction,tripField} from "./TripWorkspacePresentation";
import {GUIDE_TIME_LABELS,normalizeTimeLabel,type GuideDayPlace,type GuideTimeLabel} from "../../../../tunes/shared/explorersGuideContract";
import {formatDestinationCoordinates,parseDestinationCoordinates,requestCurrentCoordinates} from "./components/destinationCoordinates";
import {explorersApiClient} from "../../lib/explorersApiClient";
import {mediaContentUrl} from "./api/guidesViewModel";

const photoTypes=["image/jpeg","image/png","image/webp","image/gif"];

export default function TripManualPlaceForm({initial,initialTime,canEditPhotos=false,onSave,onCancel}:{
 initial?:GuideDayPlace;initialTime?:GuideTimeLabel|null;
 canEditPhotos?:boolean;
 onSave:(place:GuideDayPlace,timeLabel?:GuideTimeLabel|null)=>Promise<boolean>;onCancel:()=>void;
}){
 const [name,setName]=useState(initial?.name??""),[address,setAddress]=useState(initial?.formattedAddress??"");
 const [coordinates,setCoordinates]=useState(initial?.geometry?formatDestinationCoordinates(initial.geometry.location):"");
 const [timeDraft,setTimeDraft]=useState(initialTime??"");
 const timeOptions=useId();
 const timeLabel=normalizeTimeLabel(timeDraft);
 const invalidTime=Boolean(initial&&timeDraft.trim()&&timeLabel===null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [photos,setPhotos]=useState(initial?.photos??[]);
 const [file,setFile]=useState<File>();
 const upload=useRef<AbortController|null>(null);
 useEffect(()=>()=>upload.current?.abort(),[]);
 const save=async()=>{
  const point=parseDestinationCoordinates(coordinates);
  if(!name.trim()){setMessage("Enter a place name.");return;}
  if(coordinates.trim()&&!point){setMessage("Enter coordinates as latitude, longitude.");return;}
  if(invalidTime)return;
  setBusy(true);setMessage("");
  let nextPhotos=photos;
  try{
   if(file){
    const controller=new AbortController();
    upload.current=controller;
    try{
     const media=await explorersApiClient.createMedia(file,"guide",controller.signal);
     if(controller.signal.aborted)return;
     nextPhotos=[...photos,{mediaId:media.id,fileName:file.name.slice(0,300),width:null,height:null,aspectRatio:null}];
     setPhotos(nextPhotos);
     setFile(undefined);
    }catch{
     if(!controller.signal.aborted)setMessage("Couldn’t upload this photo. Try again.");
     return;
    }finally{upload.current=null;}
   }
   const place:GuideDayPlace=initial?{...initial,photos:nextPhotos,name:name.trim(),formattedAddress:address.trim()||null,geometry:point?{location:point}:null}:
    {localId:crypto.randomUUID(),placeId:crypto.randomUUID(),name:name.trim(),formattedAddress:address.trim()||null,geometry:point?{location:point}:null,
     types:[],tips:null,photos:nextPhotos,priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false};
   const saved=await (initial?onSave(place,timeLabel):onSave(place));
   if(saved)onCancel();else setMessage("Couldn’t save this place. Refresh the Trip and try again.");
  }catch{setMessage("Couldn’t save this place. Refresh the Trip and try again.");}
  finally{setBusy(false);}
 };
 return <section aria-label={initial?"Edit place":"Manual place"} className="grid gap-2 rounded-lg border border-dashboard p-3">
  <label>Place name <input className={tripField} value={name} onChange={event=>setName(event.currentTarget.value)} maxLength={500}/></label>
  <label>Address (optional) <input className={tripField} value={address} onChange={event=>setAddress(event.currentTarget.value)} maxLength={1000}/></label>
  {initial&&<>
   <label>Time (optional)
    <input className={tripField} list={timeOptions} placeholder="Morning or 9:30" value={timeDraft} maxLength={20}
     aria-invalid={invalidTime||undefined} aria-describedby={invalidTime?timeOptions+"-help":undefined}
     disabled={busy} onChange={event=>setTimeDraft(event.currentTarget.value)}/>
   </label>
   <datalist id={timeOptions}>{GUIDE_TIME_LABELS.map(label=><option key={label} value={label}/>)}</datalist>
   {invalidTime&&<span id={timeOptions+"-help"} className="text-dashboard-danger">Use a time like 9:30 or choose a time of day.</span>}
  </>}
  <label>Coordinates (optional) <input className={tripField} value={coordinates} onChange={event=>setCoordinates(event.currentTarget.value)} placeholder="Latitude, longitude"/></label>
  <button type="button" className={tripAction} disabled={busy} onClick={async()=>{setMessage("");try{const point=await requestCurrentCoordinates();setCoordinates(formatDestinationCoordinates(point));}catch{setMessage("Could not get your location. Check browser permission or enter coordinates.");}}}>Use my current location</button>
  {canEditPhotos&&<fieldset className="grid gap-2" disabled={busy}>
   <legend>Stop photos</legend>
   {!!photos.length&&<ul className="grid gap-2">{photos.map((photo,index)=><li key={photo.mediaId} className="flex flex-wrap items-center gap-2">
    <img src={mediaContentUrl(photo.mediaId)} alt="" className="size-12 rounded object-cover"/>
    <span className="break-all">{photo.fileName}</span>
    {index>0&&<button type="button" className={tripAction} aria-label={"Show "+photo.fileName+" first"}
      onClick={()=>setPhotos([photo,...photos.filter(item=>item!==photo)])}>Show first</button>}
    <button type="button" className={tripAction} aria-label={"Remove "+photo.fileName}
      onClick={()=>setPhotos(photos.filter(item=>item!==photo))}>Remove</button>
   </li>)}</ul>}
   {photos.length<10&&<label>Add a stop photo <input type="file" accept={photoTypes.join(",")} onChange={event=>{
    const selected=event.currentTarget.files?.[0];
    event.currentTarget.value="";
    if(!selected)return;
    if(!photoTypes.includes(selected.type)||!selected.size||selected.size>5*1024*1024){
     setMessage("Choose a JPEG, PNG, WebP, or GIF image up to 5 MB.");
     return;
    }
    setMessage("");
    setFile(selected);
   }}/></label>}
   {file&&<div className="flex items-center gap-2"><span className="break-all">{file.name}</span>
    <button type="button" className={tripAction} onClick={()=>setFile(undefined)}>Clear selected photo</button></div>}
  </fieldset>}
  {message&&<p role="alert">{message}</p>}
  <div className="flex gap-2"><button type="button" className={tripAction} disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className={tripAction} disabled={busy||invalidTime} onClick={()=>void save()}>{busy?"Saving…":initial?"Save place":"Add place"}</button></div>
 </section>;
}
