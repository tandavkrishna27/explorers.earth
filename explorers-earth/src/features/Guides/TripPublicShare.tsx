import {useRef,useState} from "react";
import {QRCodeSVG} from "qrcode.react";
import {exportElementPng,savePng} from "../../utils/exportElementPng";
import {tripAction,tripField,workspaceLine} from "./TripWorkspacePresentation";

export default function TripPublicShare({url}:{url:string}){
 const qr=useRef<HTMLDivElement>(null);
 const [status,setStatus]=useState("");
 const [downloading,setDownloading]=useState(false);

 async function download(){
  if(downloading)return;
  setDownloading(true);
  setStatus("");
  try{
   savePng(await exportElementPng(qr.current,{}),"trip-qr.png");
  }catch{
   setStatus("Couldn’t download the QR code. Try again.");
  }finally{
   setDownloading(false);
  }
 }

 return <div className={"grid min-w-0 justify-items-start gap-3 border-t pt-4 sm:grid-cols-[auto_1fr] "+workspaceLine}>
  <label className="grid w-full min-w-0 gap-1 text-sm font-semibold sm:col-span-2">
   Trip URL
   <input type="url" className={tripField+" min-w-0 font-normal"}
    value={url} readOnly/>
  </label>
  <button type="button" className={tripAction+" bg-blue-700 text-white"} onClick={async()=>{
   try{await navigator.clipboard.writeText(url);setStatus("Copied");}catch{setStatus("Couldn’t copy the link.");}
  }}>Copy link</button>
  <a className={tripAction} href={url}>Open public Trip</a>
  <div ref={qr} className="w-fit rounded-lg bg-white p-3 sm:col-span-2">
   <QRCodeSVG value={url} size={144} title="Public Trip link QR code"/>
  </div>
  <button type="button" className={tripAction}
   onClick={()=>void download()} disabled={downloading}>Download QR</button>
  {status&&<p role="status" className="sm:col-span-2">{status}</p>}
 </div>;
}
