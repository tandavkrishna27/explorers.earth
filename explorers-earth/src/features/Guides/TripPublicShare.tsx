import {useState} from "react";
import {QRCodeSVG} from "qrcode.react";

export default function TripPublicShare({url}:{url:string}){
 const [status,setStatus]=useState("");
 return <div className="grid gap-2">
  <a className="underline" href={url}>Open public Trip</a>
  <button type="button" className="min-h-11 justify-self-start rounded-xl border border-dashboard px-4" onClick={async()=>{
   try{await navigator.clipboard.writeText(url);setStatus("Copied");}catch{setStatus("Couldn’t copy the link.");}
  }}>Copy link</button>
  <QRCodeSVG value={url} size={144}/>
  {status&&<p role="status">{status}</p>}
 </div>;
}
