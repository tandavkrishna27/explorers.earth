import {useCallback, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {toast} from 'sonner';
import {explorersApiClient, ExplorersApiError} from '../../../lib/explorersApiClient';
import {GuideRefreshRequired, GuidesClient, type GuideObservation} from '../api/guidesClient';
import type {GuidePlanSection, GuideDayItem, GuideDayItemInput, GuideDayPlace, GuideTimeLabel, GuideSectionBlocks, GuideCollectionDetails} from '../../../../../tunes/shared/explorersGuideContract';
import type {GuideEditorItemInput, GuideExperienceChoice} from './dayItems';

type Call = (id: string, revision: number, key: string) => Promise<unknown>;
type Section = GuidePlanSection;
export const guideDetailsRevision=(observation:GuideObservation)=>`${observation.collectionRevision??""}/${observation.legacyRevision}`;
const isV3 = (section: Section | undefined) => section?.blocks.version === 'guide-section-blocks/v3';
const toInput = (item: GuideDayItem): GuideDayItemInput => item.kind === 'place' ? {kind: 'place', timeLabel: item.timeLabel, place: item.place}
 : item.kind === 'note' ? {kind: 'note', timeLabel: item.timeLabel, text: item.text}
 : {kind: 'listItem', timeLabel: item.timeLabel, ref: {recommendationId: item.ref.recommendationId, collectionId: item.ref.collectionId}};

/** A price or a route on the item is not carried back by re-adding or moving it, so Undo would silently lose it. */
export const touchesItemData = (section: Section | undefined, localId: string) => !!section && (
 section.blocks.budget.entries.some((e) => e.localId === localId)
 || section.blocks.transport.segments.some((s) => s.fromLocalId === localId || s.toLocalId === localId));
const withoutItemLinks=(blocks:Section['blocks'],localId:string)=>({
 transport:{segments:blocks.transport.segments.filter(segment=>segment.fromLocalId!==localId&&segment.toLocalId!==localId)},
 budget:{...blocks.budget,entries:blocks.budget.entries.filter(entry=>entry.localId!==localId)},
});
function editPlaceItems<Item extends Section['blocks']['items'][number]>(items:Item[],localId:string,draft:GuideDayPlace,timeLabel?:GuideTimeLabel|null){
 const index=items.findIndex(item=>item.localId===localId);
 const original=items[index];
 if(!original||original.kind!=='place'||original.place.placeId!==draft.placeId)return null;
 const {name,formattedAddress,geometry}=draft;
 const updated=[...items];
 updated[index]={...original,timeLabel:timeLabel===undefined?original.timeLabel:timeLabel,
  place:{...original.place,name,formattedAddress,geometry}};
 return updated;
}
/** The day commands restore a title and items only; anything else on the day would be lost by an Undo. */
const onlyTitleAndItems = (section: Section) => {
 const b = section.blocks;
 return !section.description && b.transport.segments.length === 0 && b.stay.accommodations.length === 0 && b.activities.activities.length === 0
  && b.budget.entries.length === 0 && !b.budget.standalone?.length && !b.dayTips?.length
  && b.mapDetails === null && b.packingList.items.length === 0 && b.preTasks.items.length === 0 && b.tags.length === 0;
};

/**
 * Every plan action is one server command (GD-24..30). Commands run strictly one after another,
 * each against the revision the previous one returned, so fast clicks never 409 each other.
 * A failure keeps the last good guide (the UI snaps back) and offers Retry; a 409 first re-reads
 * the whole guide so Retry runs against the fresh revision. Moves and deletes offer Undo only
 * when Undo can restore everything.
 * It holds the branded observation GuidesClient issues (prepareIntent refuses anything else) and exposes its aggregate as guide.
 */
export function useGuidePlan(initial: GuideObservation) {
 const {t} = useTranslation();
 // send is stable across renders, so it reads the current t through a ref.
 const tr = useRef(t);
 tr.current = t;
 const movedTo = (day: number) => t('dashboard.wp9.movedToDay', {defaultValue: 'Moved to Day {{day}}', day});
 const [observation, setObservation] = useState(initial);
 const [incomplete, setIncomplete] = useState(Boolean(initial.aggregate.nextCursor));
 const current = useRef(initial);
 const refreshRequired=useRef(Boolean(initial.aggregate.nextCursor));
 const queue = useRef<Promise<unknown>>(Promise.resolve());
 const sections = () => current.current.aggregate.sections;
 const dayNumber = (sectionId: string) => sections().findIndex((s) => s.id === sectionId) + 1;
 const replace = useCallback((next: GuideObservation) => {current.current = next; setObservation(next); refreshRequired.current=Boolean(next.aggregate.nextCursor); setIncomplete(refreshRequired.current);}, []);
 const errorMessage=useCallback((failure:unknown)=>{
  if(failure instanceof ExplorersApiError){
   if(failure.code==='MAPPED_STOP_REQUIRED')return tr.current('dashboard.guides.keepMappedStop',{defaultValue:'Keep at least one mapped stop or make this Guide a draft before saving.'});
   if(failure.code==='STAY_CHECKOUT_CONFLICT')return tr.current('dashboard.guides.stayCheckoutConflict',{defaultValue:'Choose or clear the affected checkout in Stay before changing the Guide days.'});
  }
  return tr.current('dashboard.wp9.saveFailed',{defaultValue:"Couldn't save that change"});
 },[]);

 const send = useCallback((call: Call, done?: {message: string; undo?: () => void}, offerRetry=true): Promise<boolean> => {
  const next = queue.current.then(async () => {
   try {
    if(refreshRequired.current) replace(await GuidesClient.observeWholeGuide(current.current.collectionId));
    const updated = await GuidesClient.run(GuidesClient.prepareIntent(current.current), call);
    if(updated.aggregate.nextCursor) throw new ExplorersApiError(409, 'CONFLICT', 'Guide is still loading');
    replace(updated);
    if (done) toast.success(done.message, done.undo ? {action: {label: tr.current('dashboard.wp9.undo', {defaultValue: 'Undo'}), onClick: done.undo}} : undefined);
    return true;
   } catch (failure) {
    if(failure instanceof GuideRefreshRequired){
     refreshRequired.current=true;
     setIncomplete(true);
     const refresh=async()=>{
      try {replace(await GuidesClient.observeWholeGuide(current.current.collectionId));}
      catch {refreshRequired.current=true;setIncomplete(true);}
     };
     toast.error(tr.current('dashboard.guides.savedRefreshFailed',{defaultValue:failure.message}),
      {action:{label:tr.current('dashboard.wp9.retry',{defaultValue:'Retry'}),onClick:()=>void refresh()}});
     return false;
    }
    if (failure instanceof ExplorersApiError && failure.status === 409) {
     try {replace(await GuidesClient.observeWholeGuide(current.current.collectionId));}
     catch {setIncomplete(true);}
    }
    setObservation(current.current);
    toast.error(errorMessage(failure),offerRetry
     ?{action:{label:tr.current('dashboard.wp9.retry',{defaultValue:'Retry'}),onClick:()=>void send(call,done)}}:undefined);
    return false;
   }
  });
  queue.current = next;
  return next;
 }, [replace,errorMessage]);

 const sendPlan = useCallback((change: (live: Section[]) => any[], offerRetry = true) => {
  const next = queue.current.then(async () => {
   try {
    if (refreshRequired.current) replace(await GuidesClient.observeWholeGuide(current.current.collectionId));
    const live = sections();
    const changes = change(live);
    if(!changes.length)return false;
    const updated = await GuidesClient.writePlan(GuidesClient.preparePlanIntent(current.current), changes as never);
    replace(updated);
    return true;
   } catch (failure) {
    if(failure instanceof GuideRefreshRequired){
     refreshRequired.current=true;
     setIncomplete(true);
     const refresh=async()=>{
      try {replace(await GuidesClient.observeWholeGuide(current.current.collectionId));}
      catch {refreshRequired.current=true;setIncomplete(true);}
     };
     toast.error(tr.current('dashboard.guides.savedRefreshFailed',{defaultValue:failure.message}),
      {action:{label:tr.current('dashboard.wp9.retry',{defaultValue:'Retry'}),onClick:()=>void refresh()}});
     return false;
    }
    if (failure instanceof ExplorersApiError && failure.status === 409) {
     try { replace(await GuidesClient.observeWholeGuide(current.current.collectionId)); }
     catch { setIncomplete(true); }
    }
    setObservation(current.current);
    toast.error(errorMessage(failure), offerRetry
     ? {action: {label: tr.current('dashboard.wp9.retry', {defaultValue: 'Retry'}), onClick: () => void sendPlan(change)}} : undefined);
    return false;
   }
  });
  queue.current = next;
  return next;
 }, [replace,errorMessage]);

 const addFirstThemeItem = (item: GuideEditorItemInput) => {
  const input = item.kind==='experience'
   ? {kind:item.kind,targetId:item.targetId,timeLabel:item.timeLabel}
   : item;
  return sendPlan(live => current.current.aggregate.details.guideType==='collection'&&!live.length
   ? [{type:'firstThemeItem',item:input}] : [],false);
 };
 const addDay = (at?: number) => isV3(sections()[0]) ? sendPlan(live => {
  const source=live[0]; if(!source) throw new ExplorersApiError(409,'CONFLICT','Guide has no section template');
  const blocks={...source.blocks,items:[],transport:{segments:[]},stay:{accommodations:[]},activities:{activities:[]},budget:{entries:[],standalone:[]},mapDetails:null,packingList:{items:[]},preTasks:{items:[]},tags:[]};
  const position=at===undefined?live.length:Math.max(0,Math.min(at,live.length));
  const rows:any[]=[...live.slice(0,position),{title:'Day '+(position+1),description:null,blocks},...live.slice(position)];
  return [{type:'sections',sections:rows.map(row=>({...(row.id?{id:row.id}:{}),title:row.title,description:row.description,blocks:row.blocks}))}];
 }) : send((id, revision, key) => explorersApiClient.addMyGuideDay(id, {revision, ...(at === undefined ? {} : {at})}, key));
 const moveDay = (sectionId: string, toIndex: number, fromIndex: number): Promise<boolean> => isV3(sections()[0]) ? sendPlan(live=>{
  const rows=[...live],from=rows.findIndex(row=>row.id===sectionId); if(from<0)return [];
  const [row]=rows.splice(from,1);rows.splice(Math.max(0,Math.min(toIndex,rows.length)),0,row);
  return [{type:'sections',sections:rows.map(item=>({id:item.id,title:item.title,description:item.description,blocks:item.blocks}))}];
 }) : send(
  (id, revision, key) => explorersApiClient.moveMyGuideDay(id, sectionId, {revision, toIndex}, key),
  {message: movedTo(toIndex + 1), undo: () => void moveDay(sectionId, fromIndex, toIndex)});
 const reorderDays = (sourceId:string,targetId:string,kind:'move'|'swap',originalOrder:readonly string[]) => {
  const assertOrder=(live:Section[])=>{
   if(live.length!==originalOrder.length||live.some((row,index)=>row.id!==originalOrder[index]))
    throw new ExplorersApiError(409,'CONFLICT','Review the latest Guide day order before saving.');
  };
  const from=originalOrder.indexOf(sourceId),to=originalOrder.indexOf(targetId);
  if(from<0||to<0||from===to)return Promise.resolve(false);
  if(isV3(sections()[0]))return sendPlan(live=>{
   assertOrder(live);
   const rows=[...live];
   if(kind==='swap') [rows[from],rows[to]]=[rows[to],rows[from]];
   else {
    const [source]=rows.splice(from,1);
    rows.splice(to,0,source);
   }
   return [{type:'sections',sections:rows.map(row=>({id:row.id,title:row.title,description:row.description,blocks:row.blocks}))}];
  },false);
  if(kind==='swap')return send((id,revision,key)=>{
   assertOrder(sections());
   const sectionIds=[...originalOrder];
   [sectionIds[from],sectionIds[to]]=[sectionIds[to],sectionIds[from]];
   return explorersApiClient.reorderMyGuideSections(id,{revision,sectionIds},key);
  },undefined,false);
  return send((id,revision,key)=>{
   assertOrder(sections());
   return explorersApiClient.moveMyGuideDay(id,sourceId,{revision,toIndex:to},key);
  },{message:movedTo(to+1),undo:()=>void moveDay(sourceId,from,to)},false);
 };
 const renameDay = (sectionId:string,title:string):Promise<boolean> => {
  const trimmed=title.trim();
  if(!trimmed)return Promise.resolve(false);
  if(isV3(sections().find(row=>row.id===sectionId)))return sendPlan(live=>{
   const row=live.find(item=>item.id===sectionId);
   return row?[{type:"section",sectionId,section:{title:trimmed,description:row.description,blocks:row.blocks}}]:[];
  });
  return send((id,revision,key)=>{
   const row=sections().find(item=>item.id===sectionId);
   if(!row||row.blocks.version!=="guide-section-blocks/v2")throw new ExplorersApiError(409,"CONFLICT","The day changed. Refresh before renaming it.");
   return explorersApiClient.writeMyGuideSection(id,sectionId,{revision,title:trimmed,description:row.description,blocks:row.blocks},key);
  });
 };
 const duplicateDay = (sectionId: string) => isV3(sections()[0]) ? sendPlan(live=>{const row=live.find(item=>item.id===sectionId);if(!row)return[];const index=live.indexOf(row);return [{type:'sections',sections:[...live.slice(0,index+1).map(item=>({id:item.id,title:item.title,description:item.description,blocks:item.blocks})),{copyFromId:row.id,title:row.title+' (copy)',description:row.description,blocks:row.blocks},...live.slice(index+1).map(item=>({id:item.id,title:item.title,description:item.description,blocks:item.blocks}))]}];}) : send((id, revision, key) => explorersApiClient.duplicateMyGuideDay(id, sectionId, revision, key));
 const clearDay = (sectionId: string) => isV3(sections()[0]) ? sendPlan(live=>{const row=live.find(item=>item.id===sectionId);return row?[{type:'section',sectionId,section:{title:row.title,description:row.description,blocks:{...row.blocks,items:[],transport:{segments:[]},stay:{accommodations:[]},activities:{activities:[]},budget:{entries:[],standalone:[]},mapDetails:null,packingList:{items:[]},preTasks:{items:[]},tags:[]}}}]:[];}) : send((id, revision, key) => explorersApiClient.clearMyGuideDay(id, sectionId, revision, key));
 /** Undo goes through the day commands so numberOfDays stays in step: the day comes back at its index with its title, then its items. */
 const restoreDay = async (index: number, section: Section) => {
  if (section.blocks.version !== 'guide-section-blocks/v2') return;
  if (!await send((id, revision, key) => explorersApiClient.addMyGuideDay(id, {revision, at: index, title: section.title}, key))) return;
  const restored = sections()[index];
  if (!restored) return;
  for (const [at, item] of section.blocks.items.entries()) {
   if (!await send((id, revision, key) => explorersApiClient.addMyGuideDayItem(id, restored.id, {revision, item: toInput(item), at}, key))) return;
  }
 };
 const deleteDay = (sectionId: string) => {
  if(isV3(sections()[0])) return sendPlan(live=>[{type:'sections',sections:live.filter(row=>row.id!==sectionId).map(row=>({id:row.id,title:row.title,description:row.description,blocks:row.blocks}))}]);
  const index = sections().findIndex((s) => s.id === sectionId);
  const section = sections()[index];
  return send((id, revision, key) => explorersApiClient.deleteMyGuideDay(id, sectionId, revision, key), section && {
   message: t('dashboard.wp9.dayDeleted', {defaultValue: 'Day deleted'}), ...(onlyTitleAndItems(section) ? {undo: () => void restoreDay(index, section)} : {})});
 };
 const addItem = (sectionId: string, item: GuideEditorItemInput, at?: number) => {
  if(isV3(sections().find(row=>row.id===sectionId))){
   if(item.kind==='listItem')return sendPlan(live=>live.some(day=>day.id===sectionId&&isV3(day))?[{
    type:'addOwnedListItem',sectionId,...item.ref,timeLabel:item.timeLabel??null,...(at===undefined?{}:{at}),
   }]:[]);
   const localId=crypto.randomUUID();
   const candidate={...item,localId,timeLabel:item.timeLabel??null};
   const entry=item.kind==='place'?{...candidate,place:{...item.place,localId}}:candidate;
   return sendPlan(live=>{
    const row=live.find(day=>day.id===sectionId);
    if(!row||row.blocks.version!=='guide-section-blocks/v3')return [];
    const before=row.blocks.items;
    const index=Math.max(0,Math.min(at??before.length,before.length));
    return [{type:'section',sectionId,section:{title:row.title,description:row.description,
     blocks:{...row.blocks,items:[...before.slice(0,index),entry,...before.slice(index)]}}}];
   });
  }
  if(item.kind==='experience')return Promise.resolve(false);
  return send((id, revision, key) => explorersApiClient.addMyGuideDayItem(id, sectionId, {revision, item, ...(at === undefined ? {} : {at})}, key),
   {message: t('dashboard.wp9.addedToDay', {defaultValue: 'Added to Day {{day}}', day: dayNumber(sectionId)})});
 };
 const replaceExperience = (sectionId:string,localId:string,choice:GuideExperienceChoice) => {
  const original=sections().find(day=>day.id===sectionId);
  const item=original?.blocks.items.find(item=>item.localId===localId);
  if(original?.blocks.version!=='guide-section-blocks/v3'||item?.kind!=='experience'||item.targetId===choice.targetId) return Promise.resolve(false);
  const replacement={kind:'experience' as const,localId:crypto.randomUUID(),targetId:choice.targetId,timeLabel:item.timeLabel,snapshot:{title:choice.title}};
  return sendPlan(live=>{
   const day=live.find(day=>day.id===sectionId);
   if(!day||JSON.stringify(day)!==JSON.stringify(original))throw new ExplorersApiError(409,'CONFLICT','This day changed. Review the latest guide before saving.');
   const blocks={...day.blocks,...withoutItemLinks(day.blocks,localId),items:day.blocks.items.map(entry=>entry.localId===localId?replacement:entry)};
   return [{type:'section',sectionId,section:{title:day.title,description:day.description,blocks}}];
  },false);
 };
 const moveItem = (fromSectionId: string, localId: string, toSectionId: string, toIndex: number, origin: {fromIndex: number}): Promise<boolean> => {
  if (isV3(sections().find(row => row.id === fromSectionId))) return sendPlan(live => {
   const from = live.find(row => row.id === fromSectionId);
   const to = live.find(row => row.id === toSectionId);
   if (!from || !to) return [];
   const item = from.blocks.items.find(row => row.localId === localId);
   if (!item) return [];

   const sameDay = from.id === to.id;
   if (!sameDay && from.blocks.transport.segments.some(segment => segment.fromLocalId === localId || segment.toLocalId === localId)) {
    toast.error(tr.current('dashboard.guides.keepTransportWithDay',{defaultValue:'This item is part of a transport segment. Edit that segment before moving it to another day.'}));
    return [];
   }

   const sourceItems = from.blocks.items.filter(row => row.localId !== localId);
   const destinationItems = sameDay ? sourceItems : [...to.blocks.items];
   destinationItems.splice(Math.max(0, Math.min(toIndex, destinationItems.length)), 0, item);
   const destination = {...to.blocks, items:destinationItems};
   if (sameDay) return [{type:'section',sectionId:to.id,section:{title:to.title,description:to.description,blocks:destination}}];

   const sourceEntries = from.blocks.budget.entries;
   const source = {...from.blocks,items:sourceItems,budget:{...from.blocks.budget,entries:sourceEntries.filter(entry => entry.localId !== localId)}};
   destination.budget = {...to.blocks.budget,entries:[...to.blocks.budget.entries,...sourceEntries.filter(entry => entry.localId === localId)]};
   return [
    {type:'section',sectionId:from.id,section:{title:from.title,description:from.description,blocks:source}},
    {type:'section',sectionId:to.id,section:{title:to.title,description:to.description,blocks:destination}},
   ];
  });
  const lossy = touchesItemData(sections().find((s) => s.id === fromSectionId), localId);
  return send(
   (id, revision, key) => explorersApiClient.moveMyGuideDayItem(id, fromSectionId, localId, {revision, toSectionId, toIndex}, key),
   fromSectionId === toSectionId ? {message: t('dashboard.wp9.orderSaved', {defaultValue: 'Order saved'})} : {message: movedTo(dayNumber(toSectionId)),
    ...(lossy ? {} : {undo: () => void moveItem(toSectionId, localId, fromSectionId, origin.fromIndex, {fromIndex: toIndex})})});
 };
 const setTimeLabel = (sectionId: string, localId: string, timeLabel: GuideTimeLabel | null) => isV3(sections().find(row=>row.id===sectionId)) ? sendPlan(live=>{const row=live.find(item=>item.id===sectionId);if(!row)return[];return [{type:'section',sectionId,section:{title:row.title,description:row.description,blocks:{...row.blocks,items:row.blocks.items.map(item=>item.localId===localId?{...item,timeLabel}:item)}}}];}) :
  send((id, revision, key) => explorersApiClient.setMyGuideTimeLabel(id, sectionId, localId, {revision, timeLabel}, key));
 const setPlace = (sectionId:string,localId:string,place:GuideDayPlace,timeLabel?:GuideTimeLabel|null) => {
  const target=sections().find(section=>section.id===sectionId);
  if(!target)return Promise.resolve(false);
  if(!isV3(target)){
   return send((id,revision,key)=>{
    const row=sections().find(item=>item.id===sectionId);
    const items=row?.blocks.version==='guide-section-blocks/v2'?editPlaceItems(row.blocks.items,localId,place,timeLabel):null;
    if(!row||!items)throw new ExplorersApiError(409,'CONFLICT','This place changed. Review the latest Guide.');
    return explorersApiClient.writeMyGuideSection(id,sectionId,{
     revision,title:row.title,description:row.description,blocks:{...row.blocks,version:'guide-section-blocks/v2',items},
    },key);
   },undefined,false);
  }
  return sendPlan(live=>{
   const row=live.find(item=>item.id===sectionId);
   if(!row||row.blocks.version!=='guide-section-blocks/v3')return [];
   const items=editPlaceItems(row.blocks.items,localId,place,timeLabel);
   if(!items)return [];
   return [{type:'section',sectionId,section:{title:row.title,description:row.description,blocks:{...row.blocks,items}}}];
  },false);
 };
 const setNoteText = (sectionId:string,localId:string,text:string) => {
  if(!isV3(sections().find(row=>row.id===sectionId))){
   return send((id,revision,key)=>explorersApiClient.setMyGuideNoteText(id,sectionId,localId,{revision,text},key),undefined,false);
  }
  return sendPlan(live=>{
   const row=live.find(section=>section.id===sectionId);
   if(!row||row.blocks.version!=='guide-section-blocks/v3')return [];
   const index=row.blocks.items.findIndex(item=>item.localId===localId&&item.kind==='note');
   const original=row.blocks.items[index];
   if(!original||original.kind!=='note')return [];
   const items=[...row.blocks.items];
   items[index]={...original,text};
   return [{type:'section',sectionId,section:{title:row.title,description:row.description,blocks:{...row.blocks,items}}}];
  },false);
 };
 const removeItem = (sectionId:string,localId:string,origin:{index:number;item:GuidePlanSection['blocks']['items'][number]},confirmLinks=false) => {
  const original=sections().find(row=>row.id===sectionId);
  const lossy=touchesItemData(original,localId);
  if(original?.blocks.version==='guide-section-blocks/v3'){
   if(lossy&&!confirmLinks)return Promise.resolve(false);
   return sendPlan(live=>{
    const row=live.find(day=>day.id===sectionId);
    if(!row?.blocks.items.some(item=>item.localId===localId))return [];
    if(JSON.stringify(row)!==JSON.stringify(original))throw new ExplorersApiError(409,'CONFLICT','This day changed. Review the latest guide before removing the item.');
    const blocks={...row.blocks,...withoutItemLinks(row.blocks,localId),items:row.blocks.items.filter(item=>item.localId!==localId)};
    return [{type:'section',sectionId,section:{title:row.title,description:row.description,blocks}}];
   },!lossy);
  }
  return send(
   (id, revision, key) => explorersApiClient.removeMyGuideDayItem(id, sectionId, localId, revision, key),
    {message: t('dashboard.wp9.removedFromGuide', {defaultValue: 'Removed from guide'}), ...(lossy || 'targetId' in origin.item ? {} : {undo: () => void addItem(sectionId, toInput(origin.item as GuideDayItem), origin.index)})});
 };
 const saveSectionBlocks=(sectionId:string,blocks:GuidePlanSection['blocks'])=>{
  const original=sections().find(row=>row.id===sectionId);
  if(!original)return Promise.resolve(false);
  if(isV3(original)) return sendPlan(live=>{const row=live.find(item=>item.id===sectionId);if(!row||JSON.stringify(row)!==JSON.stringify(original))throw new ExplorersApiError(409,'CONFLICT','This day changed. Review your edits before trying again.');return [{type:'section',sectionId,section:{title:row.title,description:row.description,blocks}}];});
  return send((id,revision,key)=>{
   const live=sections().find(row=>row.id===sectionId);
   if(!live||JSON.stringify(live)!==JSON.stringify(original))
    throw new ExplorersApiError(409,"CONFLICT","This day changed. Review your edits before trying again.");
   return explorersApiClient.writeMyGuideSection(id,sectionId,{revision,title:live.title,description:live.description,blocks:blocks as GuideSectionBlocks},key);
  });
 };
 const saveDetails=(details:GuideCollectionDetails,options?:{identity?:{title:string;description:string|null};expectedVersion?:string})=>{
  const original=JSON.stringify(current.current.aggregate.details);
  if(current.current.collectionRevision!==undefined||isV3(sections()[0])) return sendPlan(()=>{
   if((options?.expectedVersion!==undefined&&guideDetailsRevision(current.current)!==options.expectedVersion)
     ||JSON.stringify(current.current.aggregate.details)!==original)
    throw new ExplorersApiError(409,"CONFLICT","Guide details changed. Review your edits before trying again.");
   return [{type:'details',details},...(options?.identity?[{type:'title',...options.identity}]:[])];
  },!options);
  return send((id,revision,key)=>{
   if(JSON.stringify(current.current.aggregate.details)!==original)
    throw new ExplorersApiError(409,"CONFLICT","Guide details changed. Review your edits before trying again.");
   return explorersApiClient.writeMyGuideDetails(id,{revision,details},key);
  },undefined,!options);
 };
 return {guide: observation.aggregate, observation, incomplete, replace, saveSectionBlocks, saveDetails, addFirstThemeItem, addDay, reorderDays, renameDay, duplicateDay, clearDay, deleteDay, addItem, replaceExperience, moveItem, setTimeLabel, setPlace, setNoteText, removeItem};
}
