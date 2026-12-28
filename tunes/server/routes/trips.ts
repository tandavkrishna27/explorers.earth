import {searchTripRecommendations} from "../repositories/phase1ExploreRepository";
import {readTrip} from "../application/phase1/tripCopy";
import {changeTripRelatedList,changeTripLifecycle,configureTripParticipation,editTripDay,endTripEarly,searchTripLinks,setTripCover,setTripDestinations,tripSummary,updateTrip} from "../application/phase1/trips";
import type {Express} from "express";
import type {Pool} from "pg";
import {rateLimit} from "express-rate-limit";
import {z} from "zod";
import {tripBlocksInput,tripDestinationsInput,tripEndEarlyInput,tripInput,tripLifecycleInput,tripParticipationInput,tripPlanPageQuery,tripRelatedListBody,tripRelatedListInput,tripReplaceLinkInput,tripTopPicksInput,tripUpdate} from "../../shared/phase1/trips";
import {createTrip,listTrips,presentTripPlan,publicTripPlan,tripGuideSource,tripSavedSources} from "../application/phase1/tripCopy";
import {CommandError} from "../application/phase1/command";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";
import {requestIdFor} from "../http/requestId";
import {sendActorError} from "../middleware/explorersPrincipal";
import {requireViewer} from "../middleware/viewer";

export function setupTrips(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,allowStandaloneExpenses=false){
  const limit=rateLimit({windowMs:60000,limit:30,standardHeaders:"draft-7",legacyHeaders:false});
  const readLimit=rateLimit({windowMs:60000,limit:90,standardHeaders:"draft-7",legacyHeaders:false});
  const discoveryLimit=rateLimit({windowMs:60000,limit:90,standardHeaders:"draft-7",legacyHeaders:false});
  const params=z.strictObject({id:z.uuid().toLowerCase()});
  const profileParams=z.strictObject({handle:z.string().min(1).max(63).regex(/^[a-z0-9_-]+$/i)});
  const listingCursor=z.strictObject({after:z.uuid().optional(),day:z.iso.date().optional()})
    .refine(value=>!value.day||!!value.after);
  app.get("/api/explorers/v1/trip-profile/eligible-count",discoveryLimit,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const actor=await requireViewer(req,auth,pool);
      if(actor.viewer.state!=="publisher")throw new CommandError("NOT_FOUND");
      const {rows:[row]}=await pool.query<{count:number|null}>(
        "SELECT public.phase1_own_eligible_trip_count($1) AS count",[actor.sessionId]);
      if(row?.count==null)throw new CommandError("NOT_FOUND");
      res.json({count:row.count});
    }catch(error){
      if(error instanceof CommandError)return void res.status(error.status).json({error:{code:error.code}});
      sendActorError(req,res,error);
    }
  });
  app.get("/api/explorers/v1/public/trip-listings/:handle",discoveryLimit,async(req,res)=>{
    res.set("Cache-Control","no-store");
    if(!enabled)return void res.status(404).json({error:{code:"NOT_FOUND"}});
    const handle=profileParams.safeParse(req.params),cursor=listingCursor.safeParse(req.query);
    if(!handle.success||!cursor.success)return void res.status(422).json({error:{code:"INVALID_INPUT"}});
    try{
      const {rows:[result]}=await pool.query(`SELECT
        coalesce((SELECT jsonb_agg(listing ORDER BY listing.day NULLS LAST,listing.id) FROM (
          SELECT id,start_date::text AS day,summary FROM public.phase1_public_trip_listing($1,$2,$3)
        ) listing),'[]') AS listings,
        CASE WHEN $3::uuid IS NULL THEN public.phase1_public_trip_top_picks($1) END AS picks`,
        [handle.data.handle,cursor.data.day??null,cursor.data.after??null]);
      const rows=result.listings as Array<{id:string;day:string|null;summary?:{
        targetId:string;title:string;startDate:string|null;endDate:string|null;coverMediaId?:string;destinationLabels?:string[];
      }}>;
      const page=rows.slice(0,12),last=page.at(-1);
      res.json({items:page.flatMap(({summary})=>summary?[{targetId:summary.targetId,title:summary.title,
        startDate:summary.startDate,endDate:summary.endDate,coverMediaId:summary.coverMediaId??null,
        destinationLabels:summary.destinationLabels??[]}]:[]),
        ...(result.picks&&{topPicks:result.picks}),
        next:rows.length>12&&last?{after:last.id,day:last.day}:null});
    }catch(error){sendActorError(req,res,error);}
  });
  app.patch("/api/explorers/v1/trips/top-picks",limit,phase1Command({
    pool,auth,config,enabled,params:z.strictObject({}),body:tripTopPicksInput,
    async execute({actor,body}){
      try{
        const {rows:[row]}=await pool.query("SELECT public.phase1_set_trip_top_picks($1,$2,$3) AS ids",
          [actor.sessionId,body.previous,body.ids]);
        return {ids:row.ids};
      }catch(error){
        const code=(error as {code?:string})?.code;
        if(code==="42501")throw new CommandError("NOT_FOUND");
        if(code==="40001")throw new CommandError("CONFLICT");
        if(code==="23514"||code==="23503")throw new CommandError("INVALID_INPUT");
        throw error;
      }
    }
  }));
  app.post("/api/explorers/v1/trips",limit,phase1Command({
    pool,auth,config,enabled,params:z.strictObject({}),body:tripInput,
    execute:({actor,body,requestId})=>createTrip(pool,actor,body,requestId)
  }));
  app.patch("/api/explorers/v1/trips/:id/cover",limit,phase1Command({
    pool,auth,config,enabled,params,body:z.strictObject({
      expectedTripRevision:z.int().positive(),expectedCollectionRevision:z.int().positive(),
      mediaId:z.uuid().toLowerCase().nullable(),
    }),
    execute:({actor,params,body,requestId})=>setTripCover(pool,actor,params.id,body,requestId)
  }));
  app.patch("/api/explorers/v1/trips/:id/destinations",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripDestinationsInput,
    execute:({actor,params,body,requestId})=>setTripDestinations(pool,actor,params.id,body,requestId)
  }));
  app.patch("/api/explorers/v1/trips/:id/related-lists",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripRelatedListBody,
    execute:({actor,params,body,requestId})=>{
      const input=tripRelatedListInput.safeParse(body);
      if(!input.success)throw new CommandError("INVALID_INPUT");
      return changeTripRelatedList(pool,actor,params.id,input.data,requestId);
    }
  }));
  app.get("/api/explorers/v1/trips/sources/:id",readLimit,async(req,res)=>{
    const requestId=requestIdFor(req);
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestId);
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const query=z.strictObject({offset:z.coerce.number().int().min(0).max(100_000).default(0)}).safeParse(req.query);
      if(!query.success)throw new CommandError("INVALID_INPUT");
      const actor=await requireViewer(req,auth,pool,req.query.offset===undefined?undefined:{offset:String(query.data.offset)});
      if(actor.viewer.state!=="publisher")throw new CommandError("NOT_FOUND");
      if(req.params.id==="saved"){
        res.json(await tripSavedSources(pool,actor,query.data.offset));
        return;
      }
      const parsed=params.safeParse(req.params);
      if(!parsed.success)throw new CommandError("NOT_FOUND");
      res.json(await tripGuideSource(pool,actor,parsed.data.id));
    }catch(error){
      if(error instanceof CommandError){
        return void res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      }
      sendActorError(req,res,error);
    }
  });
  const read=async(req:import("express").Request,res:import("express").Response)=>{
    const requestId=requestIdFor(req);
    res.set("Cache-Control","private, no-store").set("X-Request-Id",requestId);
    try {
      if(!enabled) throw new CommandError("NOT_FOUND");
      const page=tripPlanPageQuery.safeParse(req.params.id===undefined?{}:req.query);
      if(!page.success)throw new CommandError("INVALID_INPUT");
      const continuation=page.data;
      const actor=await requireViewer(req,auth,pool,continuation?{
        afterOrder:String(continuation.afterOrder),tripRevision:String(continuation.tripRevision),
        collectionRevision:String(continuation.collectionRevision),
      }:undefined);
      if(req.params.id===undefined) {
        if(actor.viewer.state!=="publisher") throw new CommandError("NOT_FOUND");
        res.json(await listTrips(pool,actor));
        return;
      }
      const parsed=params.safeParse(req.params);
      if(!parsed.success) throw new CommandError("NOT_FOUND");
      res.json(await presentTripPlan(pool,actor,parsed.data.id,continuation));
    }catch(error){
      if(error instanceof CommandError){
        res.status(error.status).json({error:{code:error.code,message:error.message,requestId}});
      }else sendActorError(req,res,error);
    }
  };
  app.patch("/api/explorers/v1/trips/:id",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripUpdate,
    execute:({actor,body,params,requestId})=>updateTrip(pool,actor,params.id,body,requestId)
  }));
  app.patch("/api/explorers/v1/trips/:id/days/:dayId",limit,phase1Command({
    pool,auth,config,enabled,params:params.extend({dayId:z.uuid().toLowerCase()}),body:z.strictObject({
      expectedRevision:z.int().positive(),expectedPlanRevision:z.int().positive(),
      title:z.string().trim().max(200),description:z.string().trim().max(20000).nullable(),
    }),
    execute:({actor,params,body,requestId})=>editTripDay(pool,actor,params.id,params.dayId,body,requestId)
  }));
  app.get("/api/explorers/v1/trips/:id/recommendations",readLimit,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const id=params.safeParse(req.params);
      const query=z.strictObject({query:z.string().trim().min(2).max(120),source:z.enum(["recommendations","experiences","saved","lists"]).default("recommendations")}).safeParse(req.query);
      if(!id.success||!query.success)throw new CommandError("INVALID_INPUT");
      const viewer=await requireViewer(req,auth,pool,{query:String(req.query.query),source:query.data.source});
      await readTrip(pool,viewer,id.data.id);
      const {source,query:term}=query.data;
      if(source==="recommendations"){
        res.json({items:await searchTripRecommendations(pool,term)});
        return;
      }
      const items=await searchTripLinks(pool,viewer,term,source);
      if(source==="saved"){
        const opinions=await searchTripRecommendations(pool,term,viewer.userId);
        items.push(...opinions);
      }
      res.json({items});
    }catch(error){
      if(error instanceof CommandError)return void res.status(error.status).json({error:{code:error.code}});
      sendActorError(req,res,error);
    }
  });
  app.post("/api/explorers/v1/trips/:id/days/:dayId/recommendations",limit,phase1Command({
    pool,auth,config,enabled,params:params.extend({dayId:z.uuid().toLowerCase()}),body:z.strictObject({
      expectedRevision:z.int().positive(),expectedPlanRevision:z.int().positive(),
      collectionId:z.uuid().optional(),recommendationId:z.uuid().optional(),
      targetId:z.uuid().optional(),fromSaved:z.boolean().optional(),
    }),
    execute:({actor,params,body,requestId})=>{
      const {collectionId,recommendationId,targetId,fromSaved,...versions}=body;
      if(collectionId&&recommendationId&&!targetId&&fromSaved===undefined)
        return editTripDay(pool,actor,params.id,params.dayId,{...versions,collectionId,recommendationId},requestId);
      if(targetId&&fromSaved!==undefined&&!collectionId&&!recommendationId)
        return editTripDay(pool,actor,params.id,params.dayId,{...versions,targetId,fromSaved},requestId);
      throw new CommandError("INVALID_INPUT");
    }
  }));
  app.post("/api/explorers/v1/trips/:id/days/:dayId/recommendations/replace",limit,phase1Command({
    pool,auth,config,enabled,params:params.extend({dayId:z.uuid().toLowerCase()}),body:tripReplaceLinkInput,
    execute:({actor,params,body,requestId})=>editTripDay(pool,actor,params.id,params.dayId,body,requestId)
  }));
  app.post("/api/explorers/v1/trips/:id/days/:dayId/order",limit,phase1Command({
    pool,auth,config,enabled,params:params.extend({dayId:z.uuid().toLowerCase()}),body:z.strictObject({
      expectedRevision:z.int().positive(),expectedPlanRevision:z.int().positive(),
      change:z.enum(["add","up","remove","move","swap","duplicate"]),toOrder:z.int().min(0).max(59).optional(),
    }),
    execute:({actor,params,body,requestId})=>{
      const {change,toOrder,...versions}=body;
      if(change==="move"||change==="swap"){
        if(toOrder===undefined)throw new CommandError("INVALID_INPUT",{fields:["toOrder"]});
        return editTripDay(pool,actor,params.id,params.dayId,{...versions,change,toOrder},requestId);
      }
      if(toOrder!==undefined)throw new CommandError("INVALID_INPUT",{fields:["toOrder"]});
      return editTripDay(pool,actor,params.id,params.dayId,{...versions,change},requestId);
    }
  }));
  app.put("/api/explorers/v1/trips/:id/days/:dayId/blocks",limit,phase1Command({
    pool,auth,config,enabled,params:params.extend({dayId:z.uuid().toLowerCase()}),body:tripBlocksInput,
    execute:({actor,params,body,requestId})=>editTripDay(pool,actor,params.id,params.dayId,body,requestId,allowStandaloneExpenses)
  }));
  app.patch("/api/explorers/v1/trips/targets/:id/participation",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripParticipationInput,
    execute:({actor,params,body,requestId})=>configureTripParticipation(pool,actor,params.id,body,requestId)
  }));
  app.post("/api/explorers/v1/trips/targets/:id/cancel",limit,phase1Command({
    pool,auth,config,enabled,params,body:z.strictObject({
      expectedRevision:z.int().positive(),expectedAccessRevision:z.int().positive(),confirm:z.literal(true),
    }),
    execute:({actor,params,body,requestId})=>configureTripParticipation(pool,actor,params.id,{
      expectedRevision:body.expectedRevision,expectedAccessRevision:body.expectedAccessRevision,cancel:true,
    },requestId)
  }));
  app.post("/api/explorers/v1/trips/targets/:id/end-early",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripEndEarlyInput,
    execute:({actor,params,body,requestId})=>endTripEarly(pool,actor,params.id,body,requestId)
  }));
  app.post("/api/explorers/v1/trips/targets/:id/lifecycle",limit,phase1Command({
    pool,auth,config,enabled,params,body:tripLifecycleInput,
    execute:({actor,params,body,requestId})=>changeTripLifecycle(pool,actor,params.id,body,requestId)
  }));
  app.get("/api/explorers/v1/trips/targets/:id",readLimit,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const parsed=params.safeParse(req.params);
      if(!parsed.success)throw new CommandError("NOT_FOUND");
      res.json(await tripSummary(pool,parsed.data.id,await requireViewer(req,auth,pool)));
    }catch(error){
      if(error instanceof CommandError) return void res.status(error.status).json({error:{code:error.code}});
      sendActorError(req,res,error);
    }
  });
  app.get("/api/explorers/v1/public/trips/:id",readLimit,async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const parsed=params.safeParse(req.params);
      if(!parsed.success)throw new CommandError("NOT_FOUND");
      res.json(await tripSummary(pool,parsed.data.id));
    }catch(error){
      if(error instanceof CommandError) return void res.status(error.status).json({error:{code:error.code}});
      sendActorError(req,res,error);
    }
  });
  app.get("/api/explorers/v1/public/trips/:id/plan",readLimit,async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{
      if(!enabled)throw new CommandError("NOT_FOUND");
      const id=params.safeParse(req.params);
      const query=tripPlanPageQuery.safeParse(req.query);
      if(!id.success||!query.success)throw new CommandError("INVALID_INPUT");
      const plan=await publicTripPlan(pool,id.data.id,query.data?.afterOrder);
      if(query.data&&(query.data.tripRevision!==plan.tripRevision||query.data.collectionRevision!==plan.collectionRevision))
        throw new CommandError("CONFLICT");
      res.json(plan);
    }catch(error){
      if(error instanceof CommandError)return void res.status(error.status).json({error:{code:error.code}});
      sendActorError(req,res,error);
    }
  });
  app.get("/api/explorers/v1/trips",readLimit,read);
  app.get("/api/explorers/v1/trips/:id/plan",readLimit,read);
}
