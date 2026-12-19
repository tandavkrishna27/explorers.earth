import React from "react";
import express from "express";
import type {Pool} from "pg";
import {createHmac,randomUUID,randomBytes} from "node:crypto";
import QRCode from "qrcode";
import type {PublicProfileService} from "../../publicProfile/publicProfileService";
import {rehearsal,readSeedGuest} from "../../application/seedPublication";
import {guestDocument,renderSeedProfile} from "../../publicProfile/seededProfile";
import {SupportError,type createSupport} from "../../application/support";
import {handleRuleViolations} from "../../../shared/explorersReservedHandles";

// Only mounted behind the pilot browser cookie on an isolated test origin.
export function seedGuestRouter(db:Pool,origin:string,support:ReturnType<typeof createSupport>,canonical?:PublicProfileService){
  if(process.env.NODE_ENV!=="test"||!/^https:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error("Pilot only");
  const router=express.Router();
  const key=randomBytes(32);
  const sign=(...fields:string[])=>createHmac("sha256",key).update(JSON.stringify(fields)).digest("hex");
  const readPublished=async(username:string)=>{
    const page=await readSeedGuest(db,username);
    if(!page||!canonical)return page;
    const account=await canonical.shell(username);
    const source=(account?.social_media as Record<string,{link?:string}>|undefined);
    if(!account||account.documentId!==page.accountId||account.username!==page.username||
      account.Account_Name!==page.profile.name||!Object.values(source??{}).some(link=>link?.link===page.source))return null;
    return page;
  };
  const catalog=(q:string)=>rehearsal(db,async client=>(await client.query<{username:string;name:string;unclaimed:boolean}>(`
    SELECT p.username,e.payload->>'name' AS name,p.claimed_at IS NULL AS unclaimed
    FROM ops.seed_publications p JOIN ops.seed_editions e USING(client_id,draft_id,revision)
    WHERE p.withdrawn_at IS NULL AND (NOT $2::boolean OR EXISTS (SELECT FROM public.guest_creator_accounts a WHERE a.id=p.account_id AND a.handle_key=p.username))
      AND position(lower($1) in lower(concat(p.username,' ',e.payload->>'name')))>0
    ORDER BY p.username`,[q,!!canonical])).rows.filter(r=>!handleRuleViolations(r.username).length));
  router.use((_req,res,next)=>{res.set("X-Robots-Tag","noindex, nofollow");next();});
  router.get("/hub/discover",async(req,res)=>{
    const q=typeof req.query.q==="string"?req.query.q.slice(0,100):"";
    const entries=await catalog(q);
    res.send(guestDocument("Discover",<>
      <h1>Discover</h1>
      <form><label>Find a profile<input name="q" type="search" defaultValue={q}/></label><button>Search</button></form>
      {entries.length===0&&<p>No profiles found.</p>}
      {entries.map(r=><a key={r.username} className="card" href={"/"+r.username}>
        <strong>{r.name}</strong><small>@{r.username}{r.unclaimed?" · Unclaimed":""}</small>
      </a>)}
    </>));
  });
  router.get("/sitemap.xml",async(_req,res)=>{
    const entries=await catalog("");
    res.type("application/xml").send('<?xml version="1.0" encoding="UTF-8"?>'+
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+entries.map(
        r=>"<url><loc>"+origin+"/"+r.username+"</loc></url>").join("")+"</urlset>");
  });
  router.get("/:username/qr.png",async(req,res)=>{
    const page=await readPublished(req.params.username);
    if(!page)return res.sendStatus(404);
    res.type("png").send(await QRCode.toBuffer(origin+page.path,{width:360,margin:4}));
  });
  const topics={
    claim:{topic:"account_access",subject:"Claim help",title:"Get help claiming this profile"},
    correction:{topic:"incorrect_content",subject:"Correction or removal",title:"Request correction or removal"},
  };
  const topic=(kind:string)=>kind==="claim"||kind==="correction"?topics[kind]:null;
  router.get("/:username/help/:kind",async(req,res)=>{
    const {username,kind}=req.params;
    const info=topic(kind),page=await readPublished(username);
    if(!info||!page||(kind==="claim"&&!page.unclaimed))return res.sendStatus(404);
    const requestKey=randomUUID();
    const {intent}=await support.context({guest:sign(requestKey)},"contact");
    const proof=sign(username,kind,page.publicationId,requestKey,intent);
    res.send(guestDocument(info.title,<>
      <h1>{info.title}</h1><p>@{username} · This sends a private message to support. It grants no account access.</p>
      <form method="post">
        <input type="hidden" name="requestKey" value={requestKey}/>
        <input type="hidden" name="intent" value={intent}/>
        <input type="hidden" name="proof" value={proof}/>
        <label>Email<input type="email" name="email" required maxLength={254}/></label>
        <label>Message<textarea name="message" required maxLength={1700} rows={6}/></label>
        <button>Send request</button>
      </form>
    </>));
  });
  router.post("/:username/help/:kind",express.urlencoded({extended:false,limit:"16kb"}),async(req,res)=>{
    const {username,kind}=req.params,info=topic(kind);
    const {requestKey,intent,proof,email,message}=req.body??{};
    if(!info||![requestKey,intent,proof,email,message].every(x=>typeof x==="string")||
       !message.trim()||message.length>1700)return res.sendStatus(422);
    try{
      // Hold the exact edition through intake. Only the contact service can write the ticket.
      const receipt=await rehearsal(db,async client=>{
        const {rows:[p]}=await client.query(
          "SELECT draft_id,publication_id,claimed_at FROM ops.seed_publications p WHERE username=$1 AND withdrawn_at IS NULL " +
          "AND (NOT $2::boolean OR EXISTS(SELECT FROM public.guest_creator_accounts g WHERE g.id=p.account_id AND g.handle_key=p.username)) FOR SHARE",
          [username,!!canonical]);
        if(!p||(kind==="claim"&&p.claimed_at)||proof!==sign(username,kind,p.publication_id,requestKey,intent))return null;
        return support.submitTicket({guest:sign(requestKey)},intent,{requestKey,topic:info.topic,
          email,subject:info.subject+" for @"+username,body:message.trim()+"\n\nProfile reference "+p.draft_id+"\nPublication "+p.publication_id,link:"/"+username});
      });
      if(!receipt)return res.status(409).send(guestDocument("Profile changed",<p>This profile changed. Open the profile again before sending a request.</p>));
      res.send(guestDocument("Request received",<><h1>Request received</h1><p>Reference {receipt.reference}</p></>));
    }catch(e){if(e instanceof SupportError)return res.sendStatus(e.status);throw e;}
  });
  router.get(["/:username","/:username/:category/:slug"],async(req,res)=>{
    const {username,category,slug}=req.params as Record<string,string>;
    const page=await readPublished(username);
    const html=page&&renderSeedProfile(page,origin,category,slug);
    if(!html)return res.sendStatus(404);
    res.send(html);
  });
  return router;
}
