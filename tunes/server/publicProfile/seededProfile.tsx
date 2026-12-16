import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import type {SeedContent,SeedWrite} from "../../shared/admin/seeding";
import {isPublicSeedUrl} from "../../shared/admin/seedEvidence";

type Profile={username:string;profile:SeedWrite["payload"];source:string;unclaimed:boolean;content:SeedContent};
type Item=SeedContent["lists"][number]["items"][number];
export const seedGuestStyle=`
*{box-sizing:border-box}body{margin:0;background:#f5f6f1;color:#152e27;font:16px/1.55 system-ui,sans-serif}
main{margin:auto;max-width:840px;padding:28px 5vw 52px;overflow-wrap:anywhere}nav,footer,.row{display:flex;align-items:center;flex-wrap:wrap;gap:12px 20px}
nav{justify-content:space-between;margin-bottom:36px}h1,h2,h3,p{margin:0 0 12px}h1{font-size:clamp(32px,6vw,50px);letter-spacing:-.04em;line-height:1.13}
a{color:#12634c;text-underline-offset:3px}nav a,.card{text-decoration:none}a:hover{text-decoration:underline}
article,.card,form{display:block;border:1px solid #d6e1d9;background:white;padding:20px;border-radius:18px;margin:14px 0}
small,.muted{color:#51675f}.tag{display:inline-block;border-radius:18px;padding:5px 12px;background:#fae8bd;color:#6e4611;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px}
.grid .card{margin:0}.card strong,.card small{display:block}section,footer{margin-top:32px}label{display:block;margin:16px 0}
button,.primary{background:#145840;color:white;padding:11px 18px;border:0;border-radius:12px;text-decoration:none;font:inherit;cursor:pointer}
input,textarea{display:block;width:100%;font:inherit;padding:10px;border:1px solid #789389;border-radius:8px}
:focus-visible{outline:3px solid #b57915;outline-offset:4px}img{max-width:100%;height:auto}
`;
export function guestDocument(title:string,body:React.ReactNode,canonical?:string){
  return "<!doctype html>"+renderToStaticMarkup(<html lang="en"><head>
    <meta charSet="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>{title+" · explorers.earth"}</title>
    {canonical&&<link rel="canonical" href={canonical}/>}<style>{seedGuestStyle}</style></head>
    <body><main><nav><a href="/hub/discover"><strong>explorers.earth</strong></a><a href="/hub/discover">Discover</a></nav>
    {body}</main></body></html>);
}
function Source({url,attribution}:{url:string;attribution:string}){
  return isPublicSeedUrl(url)?<a href={url} rel="noreferrer nofollow" target="_blank">{attribution}</a>:null;
}
function Recommendation({item}:{item:Item}){
  return <article><h3>{item.entity.kind==="manual"?item.entity.details.title:item.entity.externalId}</h3>
    {item.note&&<p>{item.note}</p>}
    {item.rating&&<p>{item.rating.value}/10 · <Source {...item.rating.evidence}/></p>}
    <small>Source · <Source {...item.evidence}/></small></article>;
}
// Receives an already authorized publication projection. Never spread the DB record into HTML.
export function renderSeedProfile(page:Profile,origin:string,category?:string,slug?:string){
  const {profile,content,username,source,unclaimed}=page;
  const path="/"+username;
  const list=content.lists.find(l=>l.category===category&&l.slug===slug);
  const guide=category==="guides"?content.guides.find(g=>g.slug===slug):undefined;
  if((category||slug)&&!guide&&!list)return null;
  const selected=list??guide;
  const canonical=origin+path+(selected?"/"+category+"/"+selected.slug:"");
  const cards=[...content.lists,...content.guides.map(g=>({...g,category:"guides"}))];
  return guestDocument(selected?.title??profile.name,<>
    {unclaimed&&<p className="tag">Unclaimed · Added by Explorers</p>}
    {selected?<><p><a href={path}>← {profile.name}</a></p><h1>{selected.title}</h1>
      <p>{selected.description}</p></>:<>
      <h1>{profile.name}</h1><p className="muted">@{username} · {profile.accountType}</p>
      {profile.bio&&<p>{profile.bio}</p>}
    </>}
    <div className="row"><Source url={source} attribution="Original profile"/>
      {[...new Set(profile.sources.map(s=>s.url))].filter(u=>u!==source).map((url,i)=>
        <Source key={url} url={url} attribution={"Profile source "+(i+1)}/>)}
      <a href={path+"/qr.png"}>Profile QR code</a>
    </div>
    {!selected&&cards.length>0&&<section><h2>Lists and guides</h2><div className="grid">
      {cards.map(c=><a className="card" key={c.category+"/"+c.slug} href={path+"/"+c.category+"/"+c.slug}>
        <small>{c.category}</small><strong>{c.title}</strong></a>)}</div></section>}
    {list?.items.map(item=><Recommendation key={item.key} item={item}/>)}
    {guide&&<><small>Guide source · <Source {...guide.evidence}/></small>
      {guide.sections.map(section=><section key={section.key}><h2>{section.title}</h2><p>{section.description}</p>
        {section.items.map(stop=>{
          if(stop.kind==="listItem"){
            const item=content.lists.find(l=>l.key===stop.listKey)?.items.find(i=>i.key===stop.itemKey);
            return item?<div key={stop.key}><small>{stop.timeLabel}</small><Recommendation item={item}/></div>:null;
          }
          return <article key={stop.key}><small>{stop.timeLabel}</small>
            {stop.kind==="note"?<p>{stop.text}</p>:<><h3>{stop.place.name}</h3><p>{stop.place.formattedAddress}</p><p>{stop.place.tips}</p></>}
            <small>Source · <Source {...stop.evidence}/></small></article>;
        })}</section>)}</>}
    <footer>{unclaimed&&<a className="primary" href={path+"/help/claim"}>Claim this profile</a>}
      <a href={path+"/help/correction"}>Request correction or removal</a></footer>
  </>,canonical);
}
