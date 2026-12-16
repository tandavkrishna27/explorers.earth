import type {Express} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {exploreBounds,exploreCategory,exploreQuery} from "../../shared/phase1/explore";
import {readExploreHostedDates} from "../publicProfile/publicHostingProjection";
import {requestIdFor} from "../http/requestId";
import {ExploreCursorChanged,readExploreDetail,readExploreItems,readExplorePlaceGroups,readExploreProfileById,readExploreProfiles} from "../repositories/phase1ExploreRepository";

const listQuery=z.strictObject({
  mode:z.enum(["items","lists"]).optional(),
  categories:z.string().max(100).optional(),
  author:z.uuid().optional(),
  query:z.string().max(180).optional(),
  sort:z.enum(["relevant","most-recommended","recent"]).optional(),
  cursor:z.string().min(1).max(512).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  viewport:z.string().max(150).optional(),
  listViewport:z.string().max(150).optional(),
  zoom:z.coerce.number().min(0).max(24).optional()
});

async function isAvailable(pool:Pool){
  const {rows:[row]}=await pool.query("SELECT EXISTS(SELECT FROM creator_accounts WHERE handle_key='explore') "+
    "OR EXISTS(SELECT FROM account_handle_holds WHERE handle_key='explore' AND held_until>clock_timestamp()) AS occupied");
  return !row.occupied;
}

export function setupExplore(app:Express,pool:Pool,enabled:boolean,participation=false){
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  app.get("/api/explorers/v1/public/explore/availability",limit,async(_req,res)=>{
    res.set("Cache-Control","no-store");
    if(!enabled) return void res.sendStatus(404);
    try{res.sendStatus(await isAvailable(pool)?204:404);}catch{res.sendStatus(503);}
  });
  app.get("/api/explorers/v1/public/explore/profiles",limit,async(req,res)=>{
    res.set("Cache-Control","no-store");
    if(!enabled)return void res.sendStatus(404);
    const search=z.union([z.strictObject({id:z.uuid()}),z.strictObject({query:z.string().trim().min(2).max(80),
      offset:z.string().regex(/^(0|[1-9]\d{0,2})$/).transform(Number).pipe(z.int().max(100)).optional()})]).safeParse(req.query);
    if(!search.success)return void res.sendStatus(422);
    try{
      if(!await isAvailable(pool))return void res.sendStatus(404);
      res.json("id" in search.data?await readExploreProfileById(pool,search.data.id):
        await readExploreProfiles(pool,search.data.query,search.data.offset));
    }
    catch{res.sendStatus(503);}
  });
  app.get("/api/explorers/v1/public/explore",limit,async(req,res)=>{
    const requestId=requestIdFor(req);
    res.set("Cache-Control","no-store").set("X-Request-Id",requestId);
    if(!enabled) return void res.sendStatus(404);
    const raw=listQuery.safeParse(req.query);
    const categories=z.array(exploreCategory).safeParse(raw.success&&raw.data.categories?raw.data.categories.split(","):[]);
    if(!raw.success||!categories.success){
      res.status(422).json({error:{code:"INVALID_INPUT",message:"Choose valid search filters.",requestId}});
      return;
    }
    try{
      if(!await isAvailable(pool))return void res.sendStatus(404);
      const {viewport,listViewport,zoom,...filters}=raw.data;
      const toBounds=(value:string|undefined)=>value===undefined?undefined:
        exploreBounds.parse(value.split(",").map(part=>part.trim()?Number(part):NaN));
      const bounds=toBounds(viewport);
      const query=exploreQuery.parse({...filters,...(listViewport&&{bounds:toBounds(listViewport)}),categories:[...new Set(categories.data)]});
      const list=await readExploreItems(pool,query);
      const map=bounds?await readExplorePlaceGroups(pool,query,bounds,zoom??2):undefined;
      res.json({...list,...(map?{map}:{})});
    }catch(error){
      if(error instanceof ExploreCursorChanged){
        res.status(409).json({error:{code:"CONFLICT",message:"Recommendations changed. Reload the results.",requestId}});
      }else if(error instanceof RangeError||error instanceof z.ZodError){
        res.status(422).json({error:{code:"INVALID_INPUT",message:"Choose valid search filters.",requestId}});
      }else res.status(503).json({error:{code:"UNAVAILABLE",message:"Explore is temporarily unavailable.",requestId}});
    }
  });
  app.get("/api/explorers/v1/public/explore/targets/:id",limit,async(req,res)=>{
    res.set("Cache-Control","no-store");
    if(!enabled)return void res.sendStatus(404);
    const id=z.uuid().safeParse(req.params.id);
    const query=z.strictObject({
      mode:z.enum(["items","lists"]).default("items"),author:z.uuid().optional(),
      query:z.string().trim().max(180).optional(),source:z.uuid().optional(),
      offset:z.string().regex(/^(0|[1-9]\d{0,5})$/).transform(Number).optional(),
    }).safeParse(req.query);
    if(!id.success||!query.success)return void res.sendStatus(422);
    try{
      if(!await isAvailable(pool))return void res.sendStatus(404);
      const {mode,...options}=query.data;
      const detail=await readExploreDetail(pool,id.data,mode,options);
      if(!detail)return void res.sendStatus(404);
      const hostedDates=participation&&mode==="items"&&detail.category==="experiences"
        ?await readExploreHostedDates(pool,id.data):undefined;
      res.json({...detail,...(hostedDates&&{hostedDates})});
    }catch{res.sendStatus(503);}
  });
}
