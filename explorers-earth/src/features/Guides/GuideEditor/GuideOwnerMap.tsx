import {useMemo} from 'react';
import {useTranslation} from 'react-i18next';
import type {GuidePlanSection} from '../../../../../tunes/shared/explorersGuideContract';
import {guidePoint} from '../../PublicHome/utils/guideStops';
import {OwnerItineraryMap, type OwnerMapStop} from '../TripOwnerMap';

export function guideMapStops(sections:readonly GuidePlanSection[],label:(index:number)=>string):OwnerMapStop[]{
 return sections.flatMap((section,index)=>section.blocks.items.flatMap(item=>{
  if(item.kind==='place'){
   const point=guidePoint(item.place.geometry);
   return point?[{...point,dayId:section.id,dayOrder:index,dayTitle:label(index),localId:item.localId,name:item.place.name,tips:item.place.tips}]:[];
  }
  if(item.kind==='listItem'&&item.ref.category==='places'){
   const point=guidePoint(item.snapshot.geometry);
   return point?[{...point,dayId:section.id,dayOrder:index,dayTitle:label(index),localId:item.localId,name:item.snapshot.title,tips:null}]:[];
  }
  return [];
 }));
}

type Props={stops:OwnerMapStop[];sections:readonly GuidePlanSection[];label:(index:number)=>string;selectedDay:string;theme:boolean;
 onSelectDay:(id:string)=>void;onViewInPlan:(dayId:string,localId:string)=>void;onBackToPlan:()=>void};

export default function GuideOwnerMap({stops,sections,label,selectedDay,theme,onSelectDay,onViewInPlan,onBackToPlan}:Props){
 const {t}=useTranslation();
 const selected=sections.some(section=>section.id===selectedDay)?selectedDay:'';
 const visible=useMemo(()=>selected?stops.filter(stop=>stop.dayId===selected):stops,[stops,selected]);
 if(stops.length===0)return <section className="mt-4 grid gap-2 rounded-xl border border-dashboard p-4">
  <p>Add a mapped place to the itinerary to see it here.</p>
  <button className="min-h-11 justify-self-start underline" type="button" onClick={onBackToPlan}>Back to Plan</button>
 </section>;
 return <div className="mt-4 grid gap-3">
  <OwnerItineraryMap stops={visible} onViewInPlan={onViewInPlan}
   mapLabel={t('dashboard.wp9.guideMap',{defaultValue:'Guide map'})} stopsLabel={t('dashboard.wp9.guideMapStops',{defaultValue:'Mapped Guide stops'})}
   filter={sections.length>1?{
    label:theme?t('dashboard.wp9.mapSectionFilter',{defaultValue:'Filter map by section'}):t('dashboard.wp9.mapDay',{defaultValue:'Filter map by day'}),
    allLabel:theme?t('dashboard.wp9.allMapSections',{defaultValue:'All sections'}):t('dashboard.wp9.allMapDays',{defaultValue:'All days'}),
    value:selected,options:sections.map((section,index)=>({id:section.id,label:label(index)})),onChange:onSelectDay,
   }:undefined}/>
 </div>;
}
