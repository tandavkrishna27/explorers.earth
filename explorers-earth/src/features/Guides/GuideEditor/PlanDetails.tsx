import {sumCosts} from "../../../../../tunes/shared/phase1/planBudget";
import {useState,type FormEvent} from "react";
import {guideReadableBlocksSchema,travelModeSchema,type GuideCollectionDetails,type GuideDayPlace,type GuidePlanSection} from "../../../../../tunes/shared/explorersGuideContract";
import type {PlanSection} from "./PlanChips";

type Props={
 section:Exclude<PlanSection,"itinerary">;
 day?:Pick<GuidePlanSection,"id"|"blocks"|"title">;
 details?:GuideCollectionDetails;
 readOnly?:boolean;
 saveDay:(id:string,blocks:GuidePlanSection["blocks"])=>Promise<boolean>;
 saveDetails?:(details:GuideCollectionDetails)=>Promise<boolean>;
};
const control="min-h-[40px] rounded-md border border-dashboard bg-transparent px-2 py-1";
const button="min-h-[40px] rounded-md border border-dashboard px-3 text-sm";
const emptyBudget={priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null};

function nameOf(item:GuidePlanSection["blocks"]["items"][number]){
 return item.kind==="place"?item.place.name:item.kind==="note"?item.text:item.snapshot.title;
}

function plainAdvice(value:unknown):string {
 if(typeof value==="string") return value;
 if(Array.isArray(value)) return value.map(plainAdvice).filter(Boolean).join("\n");
 if(!value||typeof value!=="object") return "";
 if("text" in value&&typeof value.text==="string") return value.text;
 if("children" in value&&Array.isArray(value.children)) return value.children.map(plainAdvice).join("");
 return "";
}

export default function PlanDetails({section,day,details,readOnly,saveDay,saveDetails}:Props){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const blocks=day?.blocks;
 const items=blocks?.items.filter(item=>item.kind!=="note")??[];
 const stays=blocks?.stay.accommodations??[];
 const charges=[...items.map(item=>({localId:item.localId,name:nameOf(item),placeId:item.kind==="place"?item.place.placeId:null})),
  ...stays.map(place=>({localId:place.localId,name:place.name,placeId:place.placeId}))].filter(item=>item.placeId);
 const entries=(blocks?.budget.entries??[]).map(entry=>({amount:entry.budgetAmount,currency:entry.budgetCurrency}));
 const supported=entries.filter(entry=>{
  try {sumCosts([entry]);return true;} catch {return false;}
 });
 const totals=sumCosts(supported);
 const stopIds=items.map(item=>item.localId);
 const lookup=new Map([...items.map(item=>[item.localId,nameOf(item)] as const),...stays.map(place=>[place.localId,place.name] as const)]);
 const run=async(work:()=>Promise<boolean>)=>{
  if(readOnly||busy) return;
  setBusy(true);
  setMessage("");
  try {
   if(!await work()) setMessage("Unable to save. Your edits are still here.");
  } catch {
   setMessage("Unable to save. Your edits are still here.");
  } finally {setBusy(false);}
 };
 const update=(next:unknown)=>{
  const checked=guideReadableBlocksSchema.safeParse(next);
  if(!day||!checked.success){
   setMessage(checked.success?"Choose a day first.":checked.error.issues[0]?.message??"Check your entries.");
   return;
  }
  void run(()=>saveDay(day.id,checked.data));
 };
 const submit=(event:FormEvent<HTMLFormElement>,apply:(data:FormData)=>void)=>{
  event.preventDefault();
  apply(new FormData(event.currentTarget));
 };
 const read=(data:FormData,key:string)=>String(data.get(key)??"").trim();
 const number=(data:FormData,key:string)=>read(data,key)===""?null:Number(read(data,key));
 const title={stay:"Stay",transport:"Transport",budget:"Budget",tips:"Tips"}[section];

 return <section aria-label={title} className="space-y-4 rounded-xl border border-dashboard p-4">
  <h2 className="text-lg font-semibold">{title}</h2>
  {section!=="tips"&&day&&<p className="text-sm text-dashboard-muted">{day.title}</p>}
  {section!=="tips"&&!day&&<p>Choose a day to continue.</p>}
  <fieldset disabled={busy||readOnly} className="space-y-4">
   {section==="stay"&&blocks&&<>
    {stays.map(stay=><form className="space-y-2" key={stay.localId} onSubmit={e=>submit(e,data=>{
     const stayNext={...stay,tips:read(data,"tips")||null};
     update({...blocks,stay:{accommodations:stays.map(s=>s.localId===stay.localId?stayNext:s)}});
    })}>
     <h3 className="font-medium">{stay.name}</h3>
     <label className="block">Stay notes<textarea name="tips" defaultValue={stay.tips??""} className={control}/></label>
     <button className={button}>Save stay</button>
    </form>)}
    {items.some(item=>item.kind==="place")?<form onSubmit={e=>submit(e,data=>{
     const item=items.find(item=>item.localId===read(data,"place"));
     if(item?.kind!=="place")return;
     const stay:GuideDayPlace={...item.place,localId:crypto.randomUUID(),tips:read(data,"tips")||null};
     update({...blocks,stay:{accommodations:[...stays,stay]}});
    })} className="grid gap-2">
     <label>Place for this stay <select required name="place" className={control}>
      {items.map(item=>item.kind==="place"&&<option key={item.localId} value={item.localId}>{item.place.name}</option>)}
     </select></label>
     <label>Notes <textarea name="tips" className={control}/></label>
     <button className={button}>Add stay</button>
    </form>:<p>Add the stay location to the itinerary first.</p>}
   </>}
   {section==="transport"&&blocks&&<>
    <ul>{blocks.transport.segments.map(leg=><li key={leg.fromLocalId+"-"+leg.toLocalId}>
     {lookup.get(leg.fromLocalId)} → {lookup.get(leg.toLocalId)} · {leg.mode.replace(/_/g," ")}
     {leg.estimatedMinutes!==null&&" · "+leg.estimatedMinutes+" min"}
     <button type="button" className={button} onClick={()=>update({...blocks,transport:{
      segments:blocks.transport.segments.filter(candidate=>candidate!==leg)}})}>Remove leg</button>
    </li>)}</ul>
    {stopIds.length>1?<form className="grid gap-2" onSubmit={e=>submit(e,data=>{
     const fromLocalId=read(data,"from"),toLocalId=read(data,"to");
     if(stopIds.indexOf(fromLocalId)+1!==stopIds.indexOf(toLocalId)){
      setMessage("Choose consecutive itinerary stops in travel order.");
      return;
     }
     const leg={fromLocalId,toLocalId,mode:travelModeSchema.parse(read(data,"mode")),
      distanceKm:number(data,"distance"),estimatedMinutes:number(data,"minutes")};
     update({...blocks,transport:{segments:[...blocks.transport.segments.filter(prior=>
      prior.fromLocalId!==fromLocalId||prior.toLocalId!==toLocalId),leg]}});
    })}>
     <label>From <select name="from" className={control}>{stopIds.map(id=><option key={id} value={id}>{lookup.get(id)}</option>)}</select></label>
     <label>To <select required name="to" defaultValue="" className={control}><option value="" disabled>Choose stop</option>
      {stopIds.map(id=><option key={id} value={id}>{lookup.get(id)}</option>)}</select></label>
     <label>Mode <select name="mode" className={control}>{travelModeSchema.options.map(mode=>
      <option key={mode} value={mode}>{mode.replace(/_/g," ")}</option>)}</select></label>
     <label>Minutes <input name="minutes" type="number" min="0" className={control}/></label>
     <label>Distance (km) <input name="distance" type="number" min="0" step="any" className={control}/></label>
     <button className={button}>Save leg</button>
    </form>:<p>Add two itinerary stops to plan a leg.</p>}
   </>}
   {section==="budget"&&<>
    {supported.length<entries.length&&<p role="status">Check legacy currency amounts before including them in a subtotal.</p>}
    {Object.keys(totals).length>0&&<p>Day subtotal · {Object.entries(totals).map(([code,amount])=>code+" "+amount).join(" · ")}</p>}
    {details&&saveDetails&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>submit(e,data=>void run(()=>saveDetails({...details,
     estimatedBudget:read(data,"estimate")||null,budgetCurrency:read(data,"currency").toUpperCase()||null,
     budgetType:(read(data,"basis")||null) as GuideCollectionDetails["budgetType"]})))}>
     <label className="grid">Guide estimate <input name="estimate" inputMode="decimal" defaultValue={details.estimatedBudget??""} className={control}/></label>
     <label className="grid">Estimate currency <input name="currency" maxLength={3} defaultValue={details.budgetCurrency??""} className={control}/></label>
     <label className="grid">Estimate basis <select name="basis" defaultValue={details.budgetType??""} className={control}>
      <option value="">Unspecified</option><option value="total">Whole plan</option><option value="per-person">Per person</option>
     </select></label>
     <button className={button}>Save estimate</button>
    </form>}
    {blocks&&charges.map(charge=>{
     const existing=blocks.budget.entries.find(entry=>entry.localId===charge.localId);
     return <form key={charge.localId} className="flex flex-wrap items-end gap-2" onSubmit={e=>submit(e,data=>{
      const amount=read(data,"amount");
      const cost={...emptyBudget,...existing,localId:charge.localId,placeId:charge.placeId!,name:charge.name,
       budgetAmount:amount||null,budgetCurrency:amount?read(data,"currency").toUpperCase():null};
      update({...blocks,budget:{entries:[...blocks.budget.entries.filter(entry=>entry.localId!==cost.localId),cost]}});
     })}>
      <label className="grid">{charge.name} amount <input name="amount" inputMode="decimal" defaultValue={existing?.budgetAmount??""} className={control}/></label>
      <label className="grid">{charge.name} currency <input name="currency" maxLength={3} defaultValue={existing?.budgetCurrency??""} className={control}/></label>
      <button className={button}>Save cost</button>
     </form>;
    })}
   </>}
   {section==="tips"&&<>
    {details&&saveDetails&&<form onSubmit={e=>submit(e,data=>{
     const advice=read(data,"advice");
     if(advice===plainAdvice(details.tipsNotes).trim())return;
     void run(()=>saveDetails({...details,tipsNotes:advice?[{type:"paragraph",children:[{type:"text",text:advice}]}]:null}));
    })}>
     <label className="grid">Guide advice<textarea name="advice" defaultValue={plainAdvice(details.tipsNotes)} className={control}/></label>
     <button className={button}>Save advice</button>
    </form>}
    {blocks?.items.map(item=>item.kind==="place"&&<form key={item.localId} onSubmit={e=>submit(e,data=>{
     update({...blocks,items:blocks.items.map(entry=>entry.kind==="place"&&entry.localId===item.localId?
      {...entry,place:{...entry.place,tips:read(data,"tip")||null}}:entry)});
    })}>
     <label className="grid">{item.place.name} visit tip<textarea name="tip" defaultValue={item.place.tips??""} className={control}/></label>
     <button className={button}>Save visit tip</button>
    </form>)}
   </>}
  </fieldset>
  {message&&<p role="alert">{message}</p>}
 </section>;
}
