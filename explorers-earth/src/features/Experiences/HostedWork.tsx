import {useEffect,useState} from "react";
import {useOutletContext,useParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {request} from "../Phase1/shareEntry";
import {useSessionBootstrap} from "../../lib/sessionBootstrap";
import {ParticipationPanel} from "../Participation/ParticipationPanel";
import {ScheduledStart} from "../shared/ScheduledStart";

type HostedDate={
  title:string;
  summary:string|null;
  host:{handle:string;displayName:string|null};
  start:{instant:string;zone:string;offset?:string}|null;
  publicAction?:"join"|"request";
  cancelled:boolean;
};

export default function HostedWork(){
  useSessionBootstrap();
  const {username,targetId}=useParams();
  const {t}=useTranslation();
  const [result,setResult]=useState<{targetId:string;data:HostedDate|null}>();
  const outlet=useOutletContext<{setIsPageLoaded?:(loaded:boolean)=>void}|null>();
  const settled=!!result&&result.targetId===targetId;
  useEffect(()=>{
    if(settled) outlet?.setIsPageLoaded?.(true);
  },[settled,outlet?.setIsPageLoaded]);
  useEffect(()=>{
    if(!targetId) return;
    let active=true;
    async function load(){
      try {
        const data=await request("public/hosted/"+encodeURIComponent(targetId!)) as HostedDate;
        if(active) setResult({targetId:targetId!,data});
      } catch {
        if(active) setResult({targetId:targetId!,data:null});
      }
    }
    void load();
    return ()=>{active=false;};
  },[targetId]);
  if(!targetId||!result||result.targetId!==targetId)
    return <p role="status">{t("hosting.loadingExperience","Loading experience…")}</p>;
  const info=result.data;
  if(!info||info.host.handle.toLowerCase()!==username?.toLowerCase())
    return <p role="status">{t("hosting.unavailableExperience","This experience is unavailable.")}</p>;
  return <article className="mx-auto max-w-3xl space-y-4 px-5 py-10">
    <h1 className="text-3xl font-semibold">{info.title}</h1>
    <p>{t("hosting.hostedBy","Hosted by")} {info.host.displayName??info.host.handle}</p>
    {info.start&&<ScheduledStart instant={info.start.instant} eventZone={info.start.zone} offset={info.start.offset}/>}
    {info.summary&&<p className="whitespace-pre-line">{info.summary}</p>}
    {info.cancelled
      ? <p role="status">{t("hosting.cancelled","Cancelled")}</p>
      : <ParticipationPanel targetId={targetId} publicAction={info.publicAction}/>}
  </article>;
}
