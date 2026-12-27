import {isKnownCurrency} from "../../../../../tunes/shared/currency";
import {sumCosts} from "../../../../../tunes/shared/phase1/planBudget";
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import {guideBudgetTierSchema,guideCollectionDetailsSchema,guideReadableBlocksSchema,guideStandaloneExpenseSchema,travelModeSchema,type GuideStandaloneExpense,type GuideCollectionDetails,type GuideDayPlace,type GuideDayTip,type GuidePlanSection} from "../../../../../tunes/shared/explorersGuideContract";
import type {PlanSection} from "./PlanChips";
import {tripAction,tripField,tripPanel,WorkspaceEditorDialog} from "../TripWorkspacePresentation";

type StayDay={id:string;label:string};
type Props={
 section:Exclude<PlanSection,"itinerary">;
 day?:Pick<GuidePlanSection,"id"|"blocks"|"title">;
 presentation?:"overview"|"day";
 themed?:boolean;
 details?:GuideCollectionDetails;
 readOnly?:boolean;
 allowStandaloneExpenses?:boolean;
 allowDayTips?:boolean;
 stayDays?:readonly StayDay[];
 publicVisible?:boolean;
 publicVisibilityBusy?:boolean;
 onPublicVisibilityChange?:(visible:boolean)=>void;
 dialog?:{title:string;onClose:()=>void};
 saveDay:(id:string,blocks:GuidePlanSection["blocks"])=>Promise<boolean>;
 saveDetails?:(details:GuideCollectionDetails)=>Promise<boolean>;
};
type GuideTransportLeg=GuidePlanSection["blocks"]["transport"]["segments"][number];
const control=tripField;
const button=tripAction;
const formStack="grid gap-2";
const formGroup="grid gap-3 rounded-xl border border-dashboard-border p-3";
const budgetTierNames={backpacker:"Backpacker",budget:"Budget","mid-range":"Mid-range",luxury:"Luxury","ultra-luxury":"Ultra-luxury"};
const emptyBudget={priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null};

function nameOf(item:GuidePlanSection["blocks"]["items"][number]){
 return item.kind==="place"?item.place.name:item.kind==="note"?item.text:item.snapshot.title;
}

function travelStopNames(items:GuidePlanSection["blocks"]["items"]){
 const visits=items.filter(item=>item.kind!=="note");
 const counts=new Map<string,number>();
 for(const visit of visits){
  const name=nameOf(visit);
  counts.set(name,(counts.get(name)??0)+1);
 }
 return new Map(visits.map((visit,index)=>{
  const name=nameOf(visit);
  return [visit.localId,(counts.get(name)??0)>1?name+" · Stop "+(index+1):name];
 }));
}

function sameLeg(first:Pick<GuideTransportLeg,"fromLocalId"|"toLocalId">,second:Pick<GuideTransportLeg,"fromLocalId"|"toLocalId">){
 return first.fromLocalId===second.fromLocalId&&first.toLocalId===second.toLocalId;
}

function plainAdvice(value:unknown):string {
 if(typeof value==="string") return value;
 if(Array.isArray(value)) return value.map(plainAdvice).filter(Boolean).join("\n");
 if(!value||typeof value!=="object") return "";
 if("text" in value&&typeof value.text==="string") return value.text;
 if("children" in value&&Array.isArray(value.children)) return value.children.map(plainAdvice).join("");
 return "";
}

export default function PlanDetails({section,day,details,presentation,readOnly,themed=false,allowStandaloneExpenses=true,allowDayTips=false,stayDays,publicVisible,publicVisibilityBusy=false,
 onPublicVisibilityChange,dialog,saveDay,saveDetails}:Props){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [overviewEdit,setOverviewEdit]=useState(false);
 const [editLeg,setEditLeg]=useState<Pick<GuideTransportLeg,"fromLocalId"|"toLocalId">|null>(null);
 const pendingExpenseId=useRef<string|null>(null);
 const pendingTipId=useRef<string|null>(null);
 const fromInput=useRef<HTMLSelectElement>(null);
 useEffect(()=>{if(editLeg)fromInput.current?.focus({preventScroll:true});},[editLeg]);
 const blocks=day?.blocks;
 const chooseSection=themed?"Add an item to continue.":"Choose a day to continue.";
 const items=blocks?.items.filter(item=>item.kind!=="note")??[];
 const stays=blocks?.stay.accommodations??[];
 const checkoutDays=blocks?.stay.checkoutDays??[];
 const arrivalIndex=stayDays?.findIndex(candidate=>candidate.id===day?.id)??-1;
 const checkoutChoices=arrivalIndex<0?undefined:stayDays?.slice(arrivalIndex);
 const charges=[
  ...items.flatMap(item=>item.kind==="place"?[{...item.place,kind:"visit"}]:[]),
  ...stays.map(place=>({...place,kind:"stay"})),
 ];
 const standalone=blocks?.budget.standalone??[];
 const dayTips=blocks?.dayTips??[];
 const entries=[...(blocks?.budget.entries??[]),...standalone].map(entry=>({amount:entry.budgetAmount,currency:entry.budgetCurrency}));
 const supported=entries.filter(entry=>{
  try {sumCosts([entry]);return true;} catch {return false;}
 });
 const totals=sumCosts(supported);
 const lookup=section==="transport"?travelStopNames(blocks?.items??[]):new Map<string,string>();
 const stopIds=Array.from(lookup.keys());
 const transportName=(id:string)=>lookup.get(id)??stays.find(stay=>stay.localId===id)?.name??
  blocks?.activities.activities.find(activity=>activity.localId===id)?.name??"Itinerary entry";
 const legs=blocks?.transport.segments??[];
 const editingLeg=editLeg&&legs.find(leg=>sameLeg(leg,editLeg));
 const legOptions=(originalId?:string)=>originalId&&!lookup.has(originalId)?[originalId,...stopIds]:stopIds;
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
 const checkoutPicker=(localId?:string)=>{
  if(!checkoutChoices)return null;
  const current=checkoutDays.find(checkout=>checkout.localId===localId)?.sectionId;
  const selected=current&&checkoutChoices.some(choice=>choice.id===current)?current:"";
  return <label className="grid">Checkout day (optional)
   <select className={control} name="checkout" defaultValue={selected}>
    <option value="">Unspecified</option>
    {checkoutChoices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}
   </select>
   {current&&!selected&&<span className="text-sm text-dashboard-muted">Choose a new checkout day or leave it unspecified.</span>}
  </label>;
 };
 const saveStay=async(stay:GuideDayPlace,data:FormData)=>{
  if(!blocks)return false;
  const checkoutId=read(data,"checkout");
  if(checkoutId&&!checkoutChoices?.some(choice=>choice.id===checkoutId)){
   setMessage("Choose a checkout on or after the arrival day.");
   return false;
  }
  const saved={...stay,tips:read(data,"tips")||null};
  const accommodations=stays.some(entry=>entry.localId===stay.localId)
   ?stays.map(entry=>entry.localId===stay.localId?saved:entry):[...stays,saved];
  const retained=checkoutDays.filter(checkout=>checkout.localId!==stay.localId);
  const nextCheckoutDays=checkoutId?[...retained,{localId:stay.localId,sectionId:checkoutId}]:retained;
  return update({...blocks,stay:{...blocks.stay,accommodations,...(checkoutChoices&&{checkoutDays:nextCheckoutDays})}});
 };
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
  className={formGroup} onSubmit={event=>void saveExpense(event,expense)}>
  <label className="grid">{expense?expense.name+" name":"Expense name"} <input data-autofocus required name="name" maxLength={500} defaultValue={expense?.name??""} className={control}/></label>
  <label className="grid">{expense?expense.name+" amount":"Expense amount"} <input name="amount" inputMode="decimal" defaultValue={expense?.budgetAmount??""} className={control}/></label>
  <label className="grid">{expense?expense.name+" currency":"Expense currency"} <input name="currency" maxLength={3} defaultValue={expense?.budgetCurrency??""} className={control}/></label>
  <button className={button}>{expense?"Save expense":"Add expense"}</button>
  {expense&&blocks&&<button type="button" className={button} aria-label={"Remove expense "+expense.name}
   onClick={()=>void update({...blocks,budget:{...blocks.budget,standalone:standalone.filter(prior=>prior.localId!==expense.localId)}})}>Remove expense</button>}
 </form>;
 const saveDayTip=async(event:FormEvent<HTMLFormElement>,tip?:GuideDayTip)=>{
  event.preventDefault();
  if(!blocks||busy||readOnly||!allowDayTips)return;
  const form=event.currentTarget;
  const data=new FormData(form);
  const localId=tip?.localId??(pendingTipId.current??=crypto.randomUUID());
  const nextTip={localId,title:read(data,"title"),scope:read(data,"scope")||null,advice:read(data,"advice")};
  const next=dayTips.some(prior=>prior.localId===localId)
   ?dayTips.map(prior=>prior.localId===localId?nextTip:prior):[...dayTips,nextTip];
  if(await update({...blocks,dayTips:next})&&!tip){
   pendingTipId.current=null;
   form.reset();
  }
 };
 const dayTipForm=(tip?:GuideDayTip)=><form key={tip?.localId??"new-tip"} className={formGroup}
  onSubmit={event=>void saveDayTip(event,tip)}>
  <label className="grid">Tip title<input data-autofocus={!items.some(item=>item.kind==="place")&&!tip||undefined} name="title" required
   maxLength={200} defaultValue={tip?.title??""} className={control}/></label>
  <label className="grid">Applies to (optional)<input name="scope" maxLength={200} defaultValue={tip?.scope??""} className={control}/></label>
  <label className="grid">Tip advice<textarea name="advice" required maxLength={4000} defaultValue={tip?.advice??""} className={control}/></label>
  <div className="flex flex-wrap gap-2"><button className={button}>{tip?"Save day tip":"Add day tip"}</button>
   {tip&&blocks&&<button type="button" className={button} aria-label={"Remove tip "+tip.title}
    onClick={()=>void update({...blocks,dayTips:dayTips.filter(prior=>prior.localId!==tip.localId)})}>Remove tip</button>}
  </div>
 </form>;
 const title={stay:"Stay",transport:"Transport",budget:"Budget",tips:"Tips"}[section];
 const visibilityKey=section==="stay"?"stay":section==="transport"?"transport":section==="tips"?"tips":null;
 const saveVisibility=(key:"transport"|"stay"|"tips",visible:boolean)=>{
  if(!details||!saveDetails)return;
  const next=guideCollectionDetailsSchema.safeParse({...details,publicSections:{...details.publicSections,[key]:visible}});
  if(!next.success){setMessage("Unable to save visibility.");return;}
  void run(()=>saveDetails(next.data));
 };
 const visibility=section==="budget"&&details&&saveDetails?{
  label:"Show estimate on public page",checked:details.budgetEstimatePublic,disabled:busy||readOnly,
  change:(checked:boolean)=>{
   const next=guideCollectionDetailsSchema.safeParse({...details,budgetEstimatePublic:checked});
   if(!next.success){setMessage("Unable to save estimate visibility.");return;}
   void run(()=>saveDetails(next.data));
  },
 }:visibilityKey&&(onPublicVisibilityChange||(details&&saveDetails))?{
  label:"Show on public page",checked:publicVisible??details?.publicSections[visibilityKey]??true,
  disabled:busy||readOnly||publicVisibilityBusy,
  change:(checked:boolean)=>onPublicVisibilityChange?onPublicVisibilityChange(checked):saveVisibility(visibilityKey,checked),
 }:null;
 const closeOverview=()=>{if(!busy){setOverviewEdit(false);setMessage("");}};
 const saveOverview=async(work:()=>Promise<boolean>)=>{
  if(await run(work))setOverviewEdit(false);
 };
 const overviewForm=(heading:string,action:string,summary:string,form:ReactNode)=>presentation!=="overview"?form:
  <div className="space-y-3">
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div><h3 className="font-medium">{heading}</h3><p className="whitespace-pre-wrap break-words text-sm text-dashboard-muted">{summary}</p></div>
    {!readOnly&&<button type="button" aria-haspopup="dialog" className={button}
     onClick={event=>{event.currentTarget.focus({preventScroll:true});setMessage("");setOverviewEdit(true);}}>{action}</button>}
   </div>
   {!readOnly&&overviewEdit&&<WorkspaceEditorDialog title={action} onClose={closeOverview} busy={busy}>
    <fieldset disabled={busy}>{form}</fieldset>
    {message&&<p role="alert">{message}</p>}
   </WorkspaceEditorDialog>}
  </div>;

 const content=<section aria-label={presentation==="day"?undefined:title} className={presentation==="day"?"min-w-0":"space-y-4 p-4 sm:p-5 "+tripPanel}>
  {presentation!=="day"&&<div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{title}</h2>
   {visibility&&<label className="flex min-h-[40px] items-center gap-2 text-sm">
    <input type="checkbox" checked={visibility.checked} disabled={visibility.disabled}
     onChange={event=>visibility.change(event.currentTarget.checked)}/>{visibility.label}</label>}</div>}
  {!presentation&&section!=="tips"&&day&&<p className="text-sm text-dashboard-muted">{day.title}</p>}
  {!presentation&&section!=="tips"&&!day&&<p>{chooseSection}</p>}
  <fieldset disabled={busy||readOnly} className="min-w-0 space-y-4">
   {section==="stay"&&blocks&&<>
    {stays.map(stay=><form className={formGroup} key={stay.localId} onSubmit={e=>submit(e,data=>{
     void saveStay(stay,data);
    })}>
     <h3 className="font-medium">{stay.name}</h3>
     <label className="block">Stay notes<textarea data-autofocus name="tips" defaultValue={stay.tips??""} className={control}/></label>
     {checkoutPicker(stay.localId)}
     <button className={button}>Save stay</button>
    </form>)}
    {items.some(item=>item.kind==="place")?<form onSubmit={e=>submit(e,data=>{
     const item=items.find(item=>item.localId===read(data,"place"));
     if(item?.kind!=="place")return;
     void saveStay({...item.place,localId:crypto.randomUUID()},data);
    })} className={formGroup}>
     <label>Place for this stay <select data-autofocus required name="place" className={control}>
      {items.map(item=>item.kind==="place"&&<option key={item.localId} value={item.localId}>{item.place.name}</option>)}
     </select></label>
     <label>Notes <textarea name="tips" className={control}/></label>
     {checkoutPicker()}
     <button className={button}>Add stay</button>
    </form>:<p>Add the stay location to the itinerary first.</p>}
   </>}
   {section==="transport"&&blocks&&<>
    <ul className="divide-y divide-dashboard-border">{legs.map(leg=><li key={JSON.stringify([leg.fromLocalId,leg.toLocalId])}
     className="flex flex-wrap items-center justify-between gap-2 py-2">
     <div><p>{transportName(leg.fromLocalId)} → {transportName(leg.toLocalId)}</p>
      <p className="text-sm text-dashboard-muted">{[leg.mode.replace(/_/g," "),leg.estimatedMinutes===null?null:leg.estimatedMinutes+" min",
       leg.distanceKm===null?null:leg.distanceKm+" km"].filter(Boolean).join(" · ")}</p></div>
     <div className="flex flex-wrap gap-2">
      <button type="button" className={button} onClick={()=>{
       setMessage("");setEditLeg(leg);
      }}>Edit leg</button>
      <button type="button" className={button} onClick={()=>void update({...blocks,transport:{
       segments:legs.filter(candidate=>!sameLeg(candidate,leg))}}).then(saved=>{
        if(saved&&editLeg&&sameLeg(editLeg,leg))setEditLeg(null);
       })}>Remove leg</button>
     </div>
    </li>)}</ul>
    {(stopIds.length>1||editingLeg)?<form className={formGroup} key={editingLeg?JSON.stringify([editingLeg.fromLocalId,editingLeg.toLocalId]):"add-leg"}
     onSubmit={e=>submit(e,data=>{
     const endpoints={fromLocalId:read(data,"from"),toLocalId:read(data,"to")};
     const fromIndex=stopIds.indexOf(endpoints.fromLocalId);
     const keepingEndpoints=editingLeg&&sameLeg(editingLeg,endpoints);
     if(!keepingEndpoints&&(fromIndex<0||stopIds.indexOf(endpoints.toLocalId)!==fromIndex+1)){
      setMessage("Choose consecutive itinerary stops in travel order.");
      return;
     }
     const mode=travelModeSchema.safeParse(read(data,"mode"));
     if(!mode.success){setMessage("Choose a travel mode.");return;}
     const leg={...endpoints,mode:mode.data,
      distanceKm:number(data,"distance"),estimatedMinutes:number(data,"minutes")};
     if(editingLeg&&!sameLeg(editingLeg,leg)&&legs.some(prior=>sameLeg(prior,leg))){
      setMessage("A leg already connects these stops. Edit that leg instead.");
      return;
     }
     const segments=editingLeg?legs.map(prior=>sameLeg(prior,editingLeg)?leg:prior):[...legs.filter(prior=>!sameLeg(prior,leg)),leg];
     void update({...blocks,transport:{segments}}).then(saved=>{if(saved&&editingLeg)setEditLeg(null);});
    })}>
     <label>From <select ref={fromInput} data-autofocus name="from" defaultValue={editingLeg?.fromLocalId} className={control}>
      {legOptions(editingLeg?.fromLocalId).map(id=><option key={id} value={id}>{transportName(id)}</option>)}</select></label>
     <label>To <select required name="to" defaultValue={editingLeg?.toLocalId??""} className={control}><option value="" disabled>Choose stop</option>
      {legOptions(editingLeg?.toLocalId).map(id=><option key={id} value={id}>{transportName(id)}</option>)}</select></label>
     <label>Mode <select name="mode" defaultValue={editingLeg?.mode} className={control}>{travelModeSchema.options.map(mode=>
      <option key={mode} value={mode}>{mode.replace(/_/g," ")}</option>)}</select></label>
     <label>Minutes <input name="minutes" type="number" min="0" defaultValue={editingLeg?.estimatedMinutes??""} className={control}/></label>
     <label>Distance (km) <input name="distance" type="number" min="0" step="any" defaultValue={editingLeg?.distanceKm??""} className={control}/></label>
     <div className="flex flex-wrap gap-2"><button className={button}>Save leg</button>
      {editingLeg&&<button type="button" className={button} onClick={()=>{setMessage("");setEditLeg(null);}}>Cancel edit</button>}
     </div>
    </form>:<p>Add two itinerary stops to plan a leg.</p>}
   </>}
   {section==="budget"&&<>
    {supported.length<entries.length&&<p role="status">Check legacy currency amounts before including them in a subtotal.</p>}
    {Object.keys(totals).length>0&&<p>{themed?"Subtotal":"Day subtotal"} · {Object.entries(totals).map(([code,amount])=>code+" "+amount).join(" · ")}</p>}
    {details&&saveDetails&&overviewForm("Guide estimate","Edit estimate",details.estimatedBudget===null?"No estimate yet":
     [details.budgetCurrency,details.estimatedBudget,details.budgetType==="per-person"?"per person":details.budgetType==="total"?"whole plan":null].filter(Boolean).join(" "),
     <form className={formStack} onSubmit={e=>submit(e,data=>{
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
     void saveOverview(()=>saveDetails(next.data));
    })}>
     <label className="grid">Guide estimate <input data-autofocus name="estimate" inputMode="decimal" defaultValue={details.estimatedBudget??""} className={control}/></label>
     <label className="grid">Estimate currency <input name="currency" maxLength={3} defaultValue={details.budgetCurrency??""} className={control}/></label>
     <label className="grid">Estimate basis <select name="basis" defaultValue={details.budgetType??""} className={control}>
      <option value="">Unspecified</option><option value="total">Whole plan</option><option value="per-person">Per person</option>
     </select></label>
     <label className="grid">Budget tier <select name="tier" defaultValue={details.budgetTier??""} className={control}>
      <option value="">Unspecified</option>{guideBudgetTierSchema.options.map(tier=>
       <option key={tier} value={tier}>{budgetTierNames[tier]}</option>)}
     </select></label>
     <button className={button}>Save estimate</button>
    </form>)}
    {blocks&&charges.map(charge=>{
     const existing=blocks.budget.entries.find(entry=>entry.localId===charge.localId);
     const label=charges.some(other=>other.name===charge.name&&other.kind!==charge.kind)
      ? charge.name+" "+charge.kind
      : charge.name;
     return <form key={charge.localId} className={formGroup} onSubmit={e=>submit(e,data=>{
      const amount=read(data,"amount");
      const cost={...emptyBudget,...existing,localId:charge.localId,placeId:charge.placeId,name:charge.name,
       budgetAmount:amount||null,budgetCurrency:amount?read(data,"currency").toUpperCase()||null:null};
      if(cost.budgetCurrency&&!isKnownCurrency(cost.budgetCurrency)){
       setMessage("Enter a supported currency.");
       return;
      }
      void update({...blocks,budget:{...blocks.budget,entries:[...blocks.budget.entries.filter(entry=>entry.localId!==cost.localId),cost]}});
     })}>
      <label className="grid">{label} amount <input data-autofocus name="amount" inputMode="decimal" defaultValue={existing?.budgetAmount??""} className={control}/></label>
      <label className="grid">{label} currency <input name="currency" maxLength={3} defaultValue={existing?.budgetCurrency??""} className={control}/></label>
      <button className={button}>Save cost</button>
     </form>;
    })}
   </>}
   {section==="budget"&&blocks&&<>{allowStandaloneExpenses? <>{standalone.map(expenseForm)}{expenseForm()}</> :
      standalone.map(expense=><p key={expense.localId}>{expense.name} · {expense.budgetAmount===null?"Amount unknown":expense.budgetCurrency+" "+expense.budgetAmount}</p>)}</>}
   {section==="tips"&&<>
    {details&&saveDetails&&overviewForm("Guide advice","Edit Guide advice",plainAdvice(details.tipsNotes)||"No Guide advice yet",
     <form className={formStack} onSubmit={e=>submit(e,data=>{
     const advice=read(data,"advice");
     if(advice===plainAdvice(details.tipsNotes).trim()){closeOverview();return;}
     void saveOverview(()=>saveDetails({...details,tipsNotes:advice?[{type:"paragraph",children:[{type:"text",text:advice}]}]:null}));
    })}>
     <label className="grid">Guide advice<textarea data-autofocus name="advice" defaultValue={plainAdvice(details.tipsNotes)} className={control}/></label>
     <button className={button}>Save advice</button>
    </form>)}
    {blocks?.items.map(item=>item.kind==="place"&&<form key={item.localId} className={formGroup} onSubmit={e=>submit(e,data=>{
     update({...blocks,items:blocks.items.map(entry=>entry.kind==="place"&&entry.localId===item.localId?
      {...entry,place:{...entry.place,tips:read(data,"tip")||null}}:entry)});
    })}>
     <label className="grid">{item.place.name} visit tip<textarea data-autofocus name="tip" defaultValue={item.place.tips??""} className={control}/></label>
     <button className={button}>Save visit tip</button>
    </form>)}
    {allowDayTips&&blocks&&<>
     <h3 className="font-medium">Day tips</h3>
     {dayTips.map(tip=>dayTipForm(tip))}
     {dayTips.length<20&&dayTipForm()}
    </>}
   </>}
  </fieldset>
  {message&&!overviewEdit&&<p role="alert">{message}</p>}
 </section>;
 return dialog?<WorkspaceEditorDialog title={dialog.title} onClose={dialog.onClose} busy={busy}>{content}</WorkspaceEditorDialog>:content;
}

function practicalRows(section:Props["section"],day:NonNullable<Props["day"]>,allowDayTips:boolean,stayDays?:readonly StayDay[]){
 const {blocks}=day;
 if(section==="stay")return blocks.stay.accommodations.map(stay=>{
  const checkout=stayDays&&blocks.stay.checkoutDays?.find(binding=>binding.localId===stay.localId);
  const arrivalIndex=stayDays?.findIndex(candidate=>candidate.id===day.id)??-1;
  const checkoutIndex=stayDays?.findIndex(candidate=>candidate.id===checkout?.sectionId)??-1;
  const checkoutLabel=checkout&&(arrivalIndex>=0&&checkoutIndex>=arrivalIndex
   ?"Check out "+stayDays![checkoutIndex].label:"Checkout day needs review");
  return {id:stay.localId,name:stay.name,detail:[stay.formattedAddress,checkoutLabel,stay.tips].filter(Boolean).join(" · ")};
 });
 if(section==="transport"){
  const names=travelStopNames(blocks.items);
  for(const place of [...blocks.stay.accommodations,...blocks.activities.activities]){
   if(!names.has(place.localId))names.set(place.localId,place.name);
  }
  return blocks.transport.segments.map(leg=>({
   id:JSON.stringify([leg.fromLocalId,leg.toLocalId]),
   name:[names.get(leg.fromLocalId),names.get(leg.toLocalId)].filter(Boolean).join(" → ")||"Itinerary transfer",
   detail:[leg.mode.replace(/_/g," "),leg.estimatedMinutes===null?null:leg.estimatedMinutes+" min",
    leg.distanceKm===null?null:leg.distanceKm+" km"].filter(Boolean).join(" · "),
  }));
 }
 if(section==="tips")return [
  ...(allowDayTips?blocks.dayTips??[]:[]).map(tip=>({
   id:"tip-"+tip.localId,name:tip.title,detail:[tip.scope,tip.advice].filter(Boolean).join(" · "),
  })),
  ...blocks.items.flatMap(item=>item.kind==="place"&&item.place.tips?[
   {id:"visit-"+item.localId,name:item.place.name,detail:item.place.tips},
  ]:[]),
 ];
 return [...blocks.budget.entries,...(blocks.budget.standalone??[])].map(expense=>({
  id:expense.localId,name:expense.name??"Expense",
  detail:expense.budgetAmount===null?"Amount unknown":[expense.budgetCurrency,expense.budgetAmount].filter(Boolean).join(" "),
 }));
}

const dayEditor = {stay:"Edit stays",transport:"Edit legs",budget:"Edit expenses",tips:"Edit visit tips"};
const dayEmpty = {stay:"No stays planned",transport:"No transport planned",budget:"No expenses recorded",tips:"No visit tips yet"};

export function GuidePracticalDay({section,day,heading,readOnly,allowStandaloneExpenses,allowDayTips=false,stayDays,saveDay}:{
 section:Props["section"];day:NonNullable<Props["day"]>;heading:string;readOnly:boolean;
 allowStandaloneExpenses:boolean;allowDayTips?:boolean;stayDays?:readonly StayDay[];saveDay:Props["saveDay"];
}){
 const rows=practicalRows(section,day,allowDayTips,stayDays);
 const canEditDayTips=section==="tips"&&allowDayTips;
 const action=canEditDayTips?"Edit tips":dayEditor[section];
 const [editing,setEditing]=useState(false);
 return <section aria-label={heading} className={tripPanel+" min-w-0 p-4 sm:p-5"}>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="font-semibold">{heading}{day.title?" · "+day.title:""}</h3>
   {!readOnly&&<button type="button" aria-haspopup="dialog" onClick={event=>{event.currentTarget.focus({preventScroll:true});setEditing(true);}}
    className={tripAction}>{action}</button>}
  </div>
  {rows.length?<ul className="mt-2 divide-y divide-dashboard-border">
   {rows.map(row=><li key={row.id} className="py-2 text-sm">
    <p className="break-words font-medium">{row.name}</p>
    {row.detail&&<p className="break-words text-dashboard-muted">{row.detail}</p>}
   </li>)}
  </ul>:<p className="mt-2 text-sm text-dashboard-muted">{canEditDayTips?"No tips yet":dayEmpty[section]}</p>}
  {!readOnly&&editing&&<PlanDetails section={section} presentation="day" day={day}
   dialog={{title:action+" · "+heading,onClose:()=>setEditing(false)}}
   allowStandaloneExpenses={allowStandaloneExpenses} allowDayTips={allowDayTips} stayDays={stayDays} saveDay={saveDay}/>}
 </section>;
}
