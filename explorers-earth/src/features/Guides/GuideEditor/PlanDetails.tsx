import {isKnownCurrency} from "../../../../../tunes/shared/currency";
import {sumCosts} from "../../../../../tunes/shared/phase1/planBudget";
import {useRef,useState,type FormEvent} from "react";
import {guideBudgetTierSchema,guideCollectionDetailsSchema,guideReadableBlocksSchema,guideStandaloneExpenseSchema,travelModeSchema,type GuideStandaloneExpense,type GuideCollectionDetails,type GuideDayPlace,type GuidePlanSection} from "../../../../../tunes/shared/explorersGuideContract";
import type {PlanSection} from "./PlanChips";
import {tripAction,tripPanel} from "../TripWorkspacePresentation";

type Props={
 section:Exclude<PlanSection,"itinerary">;
 day?:Pick<GuidePlanSection,"id"|"blocks"|"title">;
 presentation?:"overview"|"day";
 themed?:boolean;
 details?:GuideCollectionDetails;
 readOnly?:boolean;
 allowStandaloneExpenses?:boolean;
 publicVisible?:boolean;
 publicVisibilityBusy?:boolean;
 onPublicVisibilityChange?:(visible:boolean)=>void;
 saveDay:(id:string,blocks:GuidePlanSection["blocks"])=>Promise<boolean>;
 saveDetails?:(details:GuideCollectionDetails)=>Promise<boolean>;
};
const control="min-h-[40px] rounded-md border border-dashboard bg-transparent px-2 py-1";
const button="min-h-[40px] rounded-md border border-dashboard px-3 text-sm";
const budgetTierNames={backpacker:"Backpacker",budget:"Budget","mid-range":"Mid-range",luxury:"Luxury","ultra-luxury":"Ultra-luxury"};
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

export default function PlanDetails({section,day,details,presentation,readOnly,themed=false,allowStandaloneExpenses=true,publicVisible,publicVisibilityBusy=false,
 onPublicVisibilityChange,saveDay,saveDetails}:Props){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const pendingExpenseId=useRef<string|null>(null);
 const blocks=day?.blocks;
 const chooseSection=themed?"Add an item to continue.":"Choose a day to continue.";
 const items=blocks?.items.filter(item=>item.kind!=="note")??[];
 const stays=blocks?.stay.accommodations??[];
 const charges=[
  ...items.flatMap(item=>item.kind==="place"?[{...item.place,kind:"visit"}]:[]),
  ...stays.map(place=>({...place,kind:"stay"})),
 ];
 const standalone=blocks?.budget.standalone??[];
 const entries=[...(blocks?.budget.entries??[]),...standalone].map(entry=>({amount:entry.budgetAmount,currency:entry.budgetCurrency}));
 const supported=entries.filter(entry=>{
  try {sumCosts([entry]);return true;} catch {return false;}
 });
 const totals=sumCosts(supported);
 const stopIds=items.map(item=>item.localId);
 const lookup=new Map([...items.map(item=>[item.localId,nameOf(item)] as const),...stays.map(place=>[place.localId,place.name] as const)]);
 const run=async(work:()=>Promise<boolean>)=>{
  if(readOnly||busy) return false;
  setBusy(true);
  setMessage("");
  try {
   if(await work()) return true;
   setMessage("Unable to save. Your edits are still here.");
  } catch {
   setMessage("Unable to save. Your edits are still here.");
  } finally {setBusy(false);}
  return false;
 };
 const update=(next:unknown)=>{
  const checked=guideReadableBlocksSchema.safeParse(next);
  if(!day||!checked.success){
   setMessage(checked.success?(themed?chooseSection:"Choose a day first."):checked.error.issues[0]?.message??"Check your entries.");
   return Promise.resolve(false);
  }
  return run(()=>saveDay(day.id,checked.data));
 };
 const submit=(event:FormEvent<HTMLFormElement>,apply:(data:FormData)=>void)=>{
  event.preventDefault();
  apply(new FormData(event.currentTarget));
 };
 const read=(data:FormData,key:string)=>String(data.get(key)??"").trim();
 const number=(data:FormData,key:string)=>read(data,key)===""?null:Number(read(data,key));
 const saveExpense=async(event:FormEvent<HTMLFormElement>,expense?:GuideStandaloneExpense)=>{
  event.preventDefault();
  if(!blocks||busy||readOnly||!allowStandaloneExpenses) return;
  const form=event.currentTarget;
  const data=new FormData(form);
  const amount=read(data,"amount");
  const localId=expense?.localId??(pendingExpenseId.current??=crypto.randomUUID());
  const result=guideStandaloneExpenseSchema.safeParse({
   localId,name:read(data,"name"),budgetAmount:amount||null,
   budgetCurrency:amount?read(data,"currency").toUpperCase()||null:null,
  });
  if(!result.success){
   setMessage(result.error.issues[0]?.message??"Check your entries.");
   return;
  }
  const next=standalone.some(prior=>prior.localId===localId)
   ?standalone.map(prior=>prior.localId===localId?result.data:prior)
   :[...standalone,result.data];
  if(await update({...blocks,budget:{...blocks.budget,standalone:next}})&&!expense){
   pendingExpenseId.current=null;
   form.reset();
  }
 };
 const expenseForm=(expense?:GuideStandaloneExpense)=><form key={expense?"expense-"+expense.localId:"new-expense"}
  className="flex flex-wrap items-end gap-2" onSubmit={event=>void saveExpense(event,expense)}>
  <label className="grid">{expense?expense.name+" name":"Expense name"} <input required name="name" maxLength={500} defaultValue={expense?.name??""} className={control}/></label>
  <label className="grid">{expense?expense.name+" amount":"Expense amount"} <input name="amount" inputMode="decimal" defaultValue={expense?.budgetAmount??""} className={control}/></label>
  <label className="grid">{expense?expense.name+" currency":"Expense currency"} <input name="currency" maxLength={3} defaultValue={expense?.budgetCurrency??""} className={control}/></label>
  <button className={button}>{expense?"Save expense":"Add expense"}</button>
  {expense&&blocks&&<button type="button" className={button} aria-label={"Remove expense "+expense.name}
   onClick={()=>void update({...blocks,budget:{...blocks.budget,standalone:standalone.filter(prior=>prior.localId!==expense.localId)}})}>Remove expense</button>}
 </form>;
 const title={stay:"Stay",transport:"Transport",budget:"Budget",tips:"Tips"}[section];
 const visibilityKey=section==="stay"?"stay":section==="transport"?"transport":section==="tips"?"tips":null;
 const saveVisibility=(key:"transport"|"stay"|"tips",visible:boolean)=>{
  if(!details||!saveDetails)return;
  const next=guideCollectionDetailsSchema.safeParse({...details,publicSections:{...details.publicSections,[key]:visible}});
  if(!next.success){setMessage("Unable to save visibility.");return;}
  void run(()=>saveDetails(next.data));
 };

 return <section aria-label={presentation==="day"?undefined:title} className={presentation==="day"?"mt-3 border-t border-dashboard-border pt-3":"space-y-4 p-4 sm:p-5 "+tripPanel}>
  {presentation!=="day"&&<div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{title}</h2>
   {visibilityKey&&(onPublicVisibilityChange||(details&&saveDetails))&&<label className="flex min-h-[40px] items-center gap-2 text-sm">
    <input type="checkbox" checked={publicVisible??details?.publicSections[visibilityKey]??true} disabled={busy||readOnly||publicVisibilityBusy}
     onChange={event=>onPublicVisibilityChange?onPublicVisibilityChange(event.currentTarget.checked):saveVisibility(visibilityKey,event.currentTarget.checked)} />Show on public page</label>}</div>}
  {!presentation&&section!=="tips"&&day&&<p className="text-sm text-dashboard-muted">{day.title}</p>}
  {!presentation&&section!=="tips"&&!day&&<p>{chooseSection}</p>}
  <fieldset disabled={busy||readOnly} className="min-w-0 space-y-4">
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
    {Object.keys(totals).length>0&&<p>{themed?"Subtotal":"Day subtotal"} · {Object.entries(totals).map(([code,amount])=>code+" "+amount).join(" · ")}</p>}
    {details&&saveDetails&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>submit(e,data=>{
     const estimatedBudget=read(data,"estimate")||null;
     const budgetCurrency=estimatedBudget?read(data,"currency").toUpperCase()||null:null;
     const next=guideCollectionDetailsSchema.safeParse({...details,estimatedBudget,budgetCurrency,
      budgetType:estimatedBudget?read(data,"basis")||null:null,budgetTier:read(data,"tier")||null});
     if(!next.success){
      setMessage(next.error.issues[0]?.message??"Check your estimate.");
      return;
     }
     if(budgetCurrency&&!isKnownCurrency(budgetCurrency)){
      setMessage("Enter a supported currency.");
      return;
     }
     void run(()=>saveDetails(next.data));
    })}>
     <label className="grid">Guide estimate <input name="estimate" inputMode="decimal" defaultValue={details.estimatedBudget??""} className={control}/></label>
     <label className="grid">Estimate currency <input name="currency" maxLength={3} defaultValue={details.budgetCurrency??""} className={control}/></label>
     <label className="grid">Estimate basis <select name="basis" defaultValue={details.budgetType??""} className={control}>
      <option value="">Unspecified</option><option value="total">Whole plan</option><option value="per-person">Per person</option>
     </select></label>
     <label className="grid">Budget tier <select name="tier" defaultValue={details.budgetTier??""} className={control}>
      <option value="">Unspecified</option>{guideBudgetTierSchema.options.map(tier=>
       <option key={tier} value={tier}>{budgetTierNames[tier]}</option>)}
     </select></label>
     <button className={button}>Save estimate</button>
    </form>}
    {details&&saveDetails&&<label className="flex min-h-[40px] items-center gap-2 text-sm">
     <input type="checkbox" checked={details.budgetEstimatePublic} disabled={busy||readOnly}
      onChange={event=>{
       const next=guideCollectionDetailsSchema.safeParse({...details,budgetEstimatePublic:event.currentTarget.checked});
       if(!next.success){setMessage("Unable to save estimate visibility.");return;}
       void run(()=>saveDetails(next.data));
      }} />Show estimate on public page</label>}
    {blocks&&charges.map(charge=>{
     const existing=blocks.budget.entries.find(entry=>entry.localId===charge.localId);
     const label=charges.some(other=>other.name===charge.name&&other.kind!==charge.kind)
      ? charge.name+" "+charge.kind
      : charge.name;
     return <form key={charge.localId} className="flex flex-wrap items-end gap-2" onSubmit={e=>submit(e,data=>{
      const amount=read(data,"amount");
      const cost={...emptyBudget,...existing,localId:charge.localId,placeId:charge.placeId,name:charge.name,
       budgetAmount:amount||null,budgetCurrency:amount?read(data,"currency").toUpperCase()||null:null};
      if(cost.budgetCurrency&&!isKnownCurrency(cost.budgetCurrency)){
       setMessage("Enter a supported currency.");
       return;
      }
      void update({...blocks,budget:{...blocks.budget,entries:[...blocks.budget.entries.filter(entry=>entry.localId!==cost.localId),cost]}});
     })}>
      <label className="grid">{label} amount <input name="amount" inputMode="decimal" defaultValue={existing?.budgetAmount??""} className={control}/></label>
      <label className="grid">{label} currency <input name="currency" maxLength={3} defaultValue={existing?.budgetCurrency??""} className={control}/></label>
      <button className={button}>Save cost</button>
     </form>;
    })}
   </>}
   {section==="budget"&&blocks&&<>{allowStandaloneExpenses? <>{standalone.map(expenseForm)}{expenseForm()}</> :
      standalone.map(expense=><p key={expense.localId}>{expense.name} · {expense.budgetAmount===null?"Amount unknown":expense.budgetCurrency+" "+expense.budgetAmount}</p>)}</>}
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

function practicalRows(section:Props["section"],blocks:GuidePlanSection["blocks"]){
 if(section==="stay")return blocks.stay.accommodations.map(stay=>({
  id:stay.localId,name:stay.name,detail:[stay.formattedAddress,stay.tips].filter(Boolean).join(" · "),
 }));
 if(section==="transport"){
  const names=new Map(blocks.items.map(item=>[item.localId,nameOf(item)]));
  return blocks.transport.segments.map(leg=>({
   id:leg.fromLocalId+"-"+leg.toLocalId,
   name:[names.get(leg.fromLocalId),names.get(leg.toLocalId)].filter(Boolean).join(" → ")||"Itinerary transfer",
   detail:[leg.mode.replace(/_/g," "),leg.estimatedMinutes===null?null:leg.estimatedMinutes+" min",
    leg.distanceKm===null?null:leg.distanceKm+" km"].filter(Boolean).join(" · "),
  }));
 }
 if(section==="tips")return blocks.items.flatMap(item=>item.kind==="place"&&item.place.tips?[
  {id:item.localId,name:item.place.name,detail:item.place.tips},
 ]:[]);
 return [...blocks.budget.entries,...(blocks.budget.standalone??[])].map(expense=>({
  id:expense.localId,name:expense.name??"Expense",
  detail:expense.budgetAmount===null?"Amount unknown":[expense.budgetCurrency,expense.budgetAmount].filter(Boolean).join(" "),
 }));
}

const dayEditor = {stay:"Edit stays",transport:"Edit legs",budget:"Edit expenses",tips:"Edit visit tips"};
const dayEmpty = {stay:"No stays planned",transport:"No transport planned",budget:"No expenses recorded",tips:"No visit tips yet"};

export function GuidePracticalDay({section,day,heading,readOnly,allowStandaloneExpenses,saveDay}:{
 section:Props["section"];day:NonNullable<Props["day"]>;heading:string;readOnly:boolean;
 allowStandaloneExpenses:boolean;saveDay:Props["saveDay"];
}){
 const rows=practicalRows(section,day.blocks);
 const [editing,setEditing]=useState(false);
 return <section aria-label={heading} className={tripPanel+" min-w-0 p-4 sm:p-5"}>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="font-semibold">{heading}{day.title?" · "+day.title:""}</h3>
   {!readOnly&&<button type="button" aria-expanded={editing} onClick={()=>setEditing(value=>!value)}
    className={tripAction}>{editing?"Close editor":dayEditor[section]}</button>}
  </div>
  {rows.length?<ul className="mt-2 divide-y divide-dashboard-border">
   {rows.map(row=><li key={row.id} className="py-2 text-sm">
    <p className="break-words font-medium">{row.name}</p>
    {row.detail&&<p className="break-words text-dashboard-muted">{row.detail}</p>}
   </li>)}
  </ul>:<p className="mt-2 text-sm text-dashboard-muted">{dayEmpty[section]}</p>}
  {!readOnly&&editing&&<PlanDetails section={section} presentation="day" day={day}
   allowStandaloneExpenses={allowStandaloneExpenses} saveDay={saveDay}/>}
 </section>;
}
