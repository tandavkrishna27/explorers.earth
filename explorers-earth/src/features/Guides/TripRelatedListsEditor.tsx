import {useRef,useState} from "react";
import {Link,useLocation} from "react-router-dom";
import {tripReceipt,type PublicTripRelatedList,type TripReceipt,type TripRelatedListBinding,type TripRelatedListInput} from "../../../../tunes/shared/phase1/trips";
import DialogPanel from "../../components/ui/DialogPanel";
import {restoreFocus} from "../../hooks/useDialogA11y";
import {withOrigin} from "../../lib/navigation/originBack";
import {request} from "../Phase1/shareEntry";
import {AttachListPicker} from "../shared/list/AttachListPicker";
import {linkedListPath} from "../shared/list/linkRoles";
import {useAllMyLists} from "../shared/list/useListLinks";
import {publicTripRelatedListPath} from "./tripRelatedListPath";

type Props={tripId:string;tripTitle:string;tripRevision:number;collectionRevision:number;canEdit:boolean;
  lists:PublicTripRelatedList[];bindings?:TripRelatedListBinding[];onSaved:(receipt:TripReceipt)=>Promise<void>};
type Change={action:"add";collectionId:string}|{action:"remove";linkId:string};
type Attempt={payload:TripRelatedListInput;key:string};

export default function TripRelatedListsEditor({tripId,tripTitle,tripRevision,collectionRevision,canEdit,lists,bindings,onSaved}:Props){
  const location=useLocation();
  const addButton=useRef<HTMLButtonElement>(null);
  const [pickerOpen,setPickerOpen]=useState(false);
  const [removing,setRemoving]=useState<TripRelatedListBinding>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState<Attempt>();
  const ownLists=useAllMyLists(pickerOpen&&canEdit);
  const existing=new Set(bindings?.flatMap(binding=>binding.collection?[binding.collection.id]:[]));

  function closePicker(){
    setPickerOpen(false);
    if(addButton.current)restoreFocus(addButton.current);
  }

  async function save(attempt:Attempt){
    if(busy||!canEdit)return;
    setBusy(true);setError("");setRetry(undefined);
    try{
      const receipt=tripReceipt.parse(await request(`trips/${tripId}/related-lists`,attempt.payload,undefined,"PATCH",attempt.key));
      await onSaved(receipt);
      if(removing){setRemoving(undefined);if(addButton.current)restoreFocus(addButton.current);}
    }catch(failure){
      const status=(failure as {status?:number}).status;
      if(status===409)setError("The Trip changed. Refresh it before editing related lists.");
      else if(status===404)setError("That list is unavailable. Refresh the Trip to check related lists.");
      else{setError("Couldn’t update related lists. Try again.");setRetry(attempt);}
    }finally{setBusy(false);}
  }

  function change(value:Change){
    void save({key:crypto.randomUUID(),payload:{...value,expectedTripRevision:tripRevision,expectedCollectionRevision:collectionRevision}});
  }

  if(bindings===undefined&&!lists.length)return null;
  const feedback=error&&<p role="alert">{error} {retry&&<button type="button" className="min-h-11 underline" disabled={busy}
    onClick={()=>void save(retry)}>Retry</button>}</p>;

  return <section aria-label="Related lists" className="grid gap-2 rounded-xl border border-dashboard p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Related lists</h3>
      {canEdit&&<button ref={addButton} type="button" className="min-h-11 underline" disabled={busy} onClick={()=>{
        setRetry(undefined);setError("");setPickerOpen(true);
      }}>Add related list</button>}
    </div>
    {bindings!==undefined?<>
      {!bindings.length&&<p>No related lists yet.</p>}
      <ul className="grid gap-2">{bindings.map(binding=>{
        const list=binding.collection;
        const path=list?.ownerPath?linkedListPath(list.category,list.id):list?.publicPath?
          publicTripRelatedListPath({...list.publicPath,category:list.category}):undefined;
        return <li key={binding.linkId} className="flex flex-wrap items-center justify-between gap-x-3">
          {path&&list?<Link to={path} state={withOrigin(location,tripTitle)} className="content-center min-h-11 underline">{list.title}</Link>
          :<span>Unavailable list</span>}
          {canEdit&&<button type="button" disabled={busy} className="min-h-11 underline" aria-label={`Remove related list ${list?.title??"Unavailable list"}`}
            onClick={()=>{setError("");setRetry(undefined);setRemoving(binding);}}>Remove link</button>}
        </li>;
      })}</ul>
    </>:<ul className="grid gap-2">{lists.map(list=>{
      const path=publicTripRelatedListPath(list);
      return <li key={path}><Link to={path} className="block min-h-11 content-center underline">{list.title}</Link></li>;
    })}</ul>}
    {!removing&&feedback}
    <AttachListPicker open={pickerOpen&&canEdit} onOpenChange={open=>{if(!open)closePicker();}} lists={ownLists}
      isAttachable={list=>!existing.has(list.id)} onPick={list=>{closePicker();change({action:"add",collectionId:list.id});}}/>
    {removing&&canEdit&&<>
      <div className="fixed inset-0 z-[150] bg-black/50"/>
      <DialogPanel ariaLabel="Remove related list" onClose={()=>{if(!busy)setRemoving(undefined);}}
        className="fixed inset-x-0 bottom-0 z-[151] mx-auto max-w-md space-y-3 rounded-t-2xl border border-dashboard bg-dashboard p-5 md:bottom-auto md:top-32 md:rounded-2xl">
        <h2 className="text-lg font-semibold">Remove related list?</h2>
        <p>Remove the link to {removing.collection?.title??"the unavailable list"} from this Trip.</p>
        {feedback}
        <div className="flex gap-3">
          <button type="button" className="min-h-11 underline" disabled={busy} onClick={()=>setRemoving(undefined)}>Cancel</button>
          {!retry&&<button type="button" className="min-h-11 underline" disabled={busy} onClick={()=>change({action:"remove",linkId:removing.linkId})}>Remove link</button>}
        </div>
      </DialogPanel>
    </>}
  </section>;
}
