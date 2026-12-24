import {useId,useState} from 'react';
import {useTranslation} from 'react-i18next';

interface Props {
 note:string;
 onSave:(note:string)=>Promise<boolean>;
 onClose:()=>void;
}

export default function GuideNoteEditor({note,onSave,onClose}:Props){
 const {t}=useTranslation();
 const inputId=useId();
 const [draft,setDraft]=useState(note);
 const [saving,setSaving]=useState(false);
 const [failed,setFailed]=useState(false);
 const text=draft.trim();
 const canSave=!!text&&text!==note&&!saving;

 async function save(){
  if(!canSave)return;
  setSaving(true);
  setFailed(false);
  try{
   if(await onSave(text).catch(()=>false))onClose();
   else setFailed(true);
  }finally{
   setSaving(false);
  }
 }

 return <form aria-label={t('dashboard.wp9.editNote',{defaultValue:'Edit note'})}
  className="grid w-full gap-2 rounded-lg border border-white/10 bg-white/5 p-3"
  onSubmit={event=>{event.preventDefault();void save();}}
  onKeyDown={event=>{
   if(event.key!=='Escape')return;
   event.preventDefault();
   event.stopPropagation();
   if(!saving)onClose();
  }}>
  <label htmlFor={inputId} className="text-sm">{t('dashboard.guides.note',{defaultValue:'Note'})}</label>
  <textarea id={inputId} autoFocus rows={3} maxLength={2000} value={draft} disabled={saving}
   className="w-full rounded border border-white/10 bg-transparent px-3 py-2"
   onChange={event=>setDraft(event.currentTarget.value)} />
  {failed&&<p role="alert" className="text-sm text-amber-300">
   {t('dashboard.guides.noteSaveFailed',{defaultValue:'Could not save this note. Try again.'})}
  </p>}
  <div className="flex justify-end gap-2">
   <button type="button" disabled={saving} onClick={onClose} className="min-h-[44px] px-3">
    {t('dashboard.wp9.cancel',{defaultValue:'Cancel'})}
   </button>
   <button type="submit" disabled={!canSave} className="min-h-[44px] rounded-lg border border-white/10 px-3">
    {saving?t('common.saving',{defaultValue:'Saving…'}):t('dashboard.guides.saveNote',{defaultValue:'Save note'})}
   </button>
  </div>
 </form>;
}
