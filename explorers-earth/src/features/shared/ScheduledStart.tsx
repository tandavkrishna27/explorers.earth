import {useEffect,useState} from "react";
import {useTranslation} from "react-i18next";

type Props={instant:string;eventZone:string;offset?:string;getViewerZone?:()=>string|undefined};
const browserZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;

function format(instant:string,zone:string,locale:string){
  return new Intl.DateTimeFormat(locale,{
    timeZone:zone,year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",
  }).format(new Date(instant));
}

export function ScheduledStart({instant,eventZone,offset,getViewerZone=browserZone}:Props){
  const {t,i18n}=useTranslation();
  const [viewerZone,setViewerZone]=useState<string>();
  useEffect(()=>{
    const update=()=>{
      try {setViewerZone(getViewerZone());} catch {setViewerZone(undefined);}
    };
    update();
    window.addEventListener("pageshow",update);
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    return ()=>{
      window.removeEventListener("pageshow",update);
      window.removeEventListener("focus",update);
      document.removeEventListener("visibilitychange",update);
    };
  },[getViewerZone]);
  if(!Number.isFinite(Date.parse(instant))) return null;
  const locale=i18n.resolvedLanguage??i18n.language??"en";
  let eventTime=instant;
  let localTime:string|undefined;
  try {eventTime=format(instant,eventZone,locale);} catch {/* Keep the supplied instant. */}
  if(viewerZone&&viewerZone!==eventZone){
    try {localTime=format(instant,viewerZone,locale);} catch {/* Browser zone is unavailable. */}
  }
  return <span>
    <time dateTime={instant}>{eventTime}</time> <span>{eventZone}{offset ? " · UTC"+offset : ""}</span>
    {localTime && <span className="block">{t("hosting.yourTime","Your time")} · <time dateTime={instant}>{localTime}</time></span>}
  </span>;
}
