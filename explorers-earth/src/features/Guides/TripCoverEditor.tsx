import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Trash2} from "lucide-react";
import {explorersApiClient} from "../../lib/explorersApiClient";
import {request} from "../Phase1/shareEntry";
import DialogPanel from "../../components/ui/DialogPanel";
import type {TripSummary} from "./PublicTrip";
import TripCoverImage from "./TripCoverImage";
import {TripEditorDialog,tripAction,tripCoverAction,tripPanel} from "./TripWorkspacePresentation";

type Props={
  tripId:string;tripRevision:number;collectionRevision:number;coverMediaId?:string|null;
  restoresSourceCoverOnRemove?:boolean;
  onSaved:(summary:TripSummary)=>void;
};

export default function TripCoverEditor({tripId,tripRevision,collectionRevision,coverMediaId,restoresSourceCoverOnRemove,onSaved}:Props){
  const input=useRef<HTMLInputElement>(null);
  const [busy,setBusy]=useState(false);
  const [removeOpen,setRemoveOpen]=useState(false);
  const [editing,setEditing]=useState(false);
  const [selectedFile,setSelectedFile]=useState<File>();
  const [preview,setPreview]=useState<string>();
  useEffect(()=>{
    if(!selectedFile||typeof URL.createObjectURL!=="function")return;
    const url=URL.createObjectURL(selectedFile);
    setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[selectedFile]);

  function closeEditor(){
    setEditing(false);setSelectedFile(undefined);setPreview(undefined);setRetry(undefined);setError("");
  }
  const [error,setError]=useState("");
  const [retry,setRetry]=useState<{mediaId:string|null;key:string}>();

  async function save(selection:{file:File}|{mediaId:string|null;key:string}){
    if(busy)return;
    setError("");
    setBusy(true);
    setRetry(undefined);
    let prepared:{mediaId:string|null;key:string}|undefined;
    try{
      prepared="file" in selection
        ? {mediaId:(await explorersApiClient.createMedia(selection.file,"collection")).id,key:crypto.randomUUID()}
        : selection;
      const summary:TripSummary=await request("trips/"+tripId+"/cover",{
        expectedTripRevision:tripRevision,expectedCollectionRevision:collectionRevision,mediaId:prepared.mediaId,
      },undefined,"PATCH",prepared.key);
      setRemoveOpen(false);
      closeEditor();
      onSaved(summary);
    }catch(failure){
      if((failure as {status?:number}).status===409){
        setError("The Trip changed. Reload it before editing the cover again.");
      }else{
        setRetry(prepared);
        setError("Couldn’t update the Trip cover. Try again.");
      }
    }finally{setBusy(false);}
  }

  return <>
    <div className="flex flex-wrap justify-end gap-2">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only"
        disabled={busy} aria-label="Choose Trip cover image" onChange={event=>{
          const file=event.currentTarget.files?.[0];
          event.currentTarget.value="";
          if(file){setPreview(undefined);setRetry(undefined);setError("");setSelectedFile(file);setEditing(true);}
        }}/>
      <button type="button" disabled={busy} className={tripCoverAction} aria-label={coverMediaId?"Change Trip cover":"Add Trip cover"} onClick={()=>setEditing(true)}>
        {busy?"Saving cover…":"Cover"}
      </button>
      {coverMediaId&&<button type="button" disabled={busy} className={tripCoverAction}
        aria-label="Remove Trip cover" title="Remove Trip cover"
        onClick={()=>{setError("");setRemoveOpen(true);}}><Trash2 size={16} aria-hidden="true"/></button>}
    </div>
    {editing&&<TripEditorDialog title="Edit Trip cover" onClose={()=>{if(!busy)closeEditor();}}>
      {preview?<img src={preview} alt="Selected Trip cover preview" className="aspect-[3/1] w-full rounded-xl object-cover"/>:<TripCoverImage mediaId={coverMediaId}/> }
      {selectedFile&&<p className="break-all text-sm">{selectedFile.name}</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={tripAction} onClick={()=>input.current?.click()}>Choose image</button>
        {coverMediaId&&<button type="button" disabled={busy} className={tripAction} onClick={()=>{closeEditor();setRemoveOpen(true);}}>Remove current cover</button>}
        <button type="button" disabled={busy} className={tripAction} onClick={closeEditor}>Cancel</button>
        <button type="button" disabled={busy||(!retry&&!selectedFile)} className={tripAction} onClick={()=>{
          if(retry)void save(retry);else if(selectedFile)void save({file:selectedFile});
        }}>{retry?"Retry":"Save cover"}</button>
      </div>
    </TripEditorDialog>}
    {!editing&&!removeOpen&&error&&<p role="alert">{error} {retry&&<button type="button" className="underline" onClick={()=>void save(retry)}>Retry</button>}</p>}
    {removeOpen&&createPortal(<>
      <div className="fixed inset-0 z-[150] bg-black/50"/>
      <DialogPanel ariaLabel="Remove Trip cover" onClose={()=>{if(!busy)setRemoveOpen(false);}}
        className={"fixed inset-x-0 bottom-0 z-[151] mx-auto max-w-md space-y-3 p-5 text-[color:var(--dash-text,#F9FAFB)] md:bottom-auto md:top-32 "+tripPanel}>
        <h2 className="text-lg font-semibold">Remove Trip cover?</h2>
        <p>{restoresSourceCoverOnRemove?"The Trip will use the original Guide cover while it’s available.":"The Trip will display its default cover."}</p>
        {error&&<p role="alert">{error}</p>}
        <div className="flex gap-4">
          <button type="button" disabled={busy} className="min-h-11 underline"
            onClick={()=>void save(retry?.mediaId===null?retry:{mediaId:null,key:crypto.randomUUID()})}>Remove cover</button>
          <button type="button" disabled={busy} className="min-h-11 underline"
            onClick={()=>{setRemoveOpen(false);setRetry(undefined);setError("");}}>Cancel</button>
        </div>
      </DialogPanel>
    </>,document.body)}
  </>;
}
