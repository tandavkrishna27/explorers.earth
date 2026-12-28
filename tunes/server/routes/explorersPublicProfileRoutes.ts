import {PublicPlaceReadLimit,PublicPlaceCursorError,PublicPlaceRestartConflict} from '../application/placePinsRead';
import {PublicPeopleCursorError} from '../publicProfile/publicPeopleProjection';
import {PublicMovieCursorError} from '../publicProfile/publicMoviesProjection';
import {PublicGameCursorError,PublicGameReadLimit,prepareGamePublicReply,discardGamePublicResult} from '../publicProfile/publicGamesProjection';
import { createHash } from "node:crypto";
import { movedHandle, redirectLocation } from "../publicProfile/handleRedirect";
import type { Express,Request,Response } from "express";
import rateLimit from "express-rate-limit";
import { parsePublicPeopleSectorRequest, parsePublicMovieGenreRequest, parsePublicProfileDetailRequest, parsePublicProfileRequest, parsePublicProfileUsername } from "../publicProfile/publicProfileContract";
import type { PublicCategory } from "../publicProfile/publicProfilePolicy";
import { guestPageRevision, withoutAccountIds } from "../publicProfile/publicAccountRef";

export const PUBLIC_PROFILE_RATE_LIMIT = Object.freeze({ windowMs: 60_000, limit: 600, burstWindowMs: 5_000, burstLimit: 150 });
const notFound = { version: "explorers-public-error/v1", error: { code: "NOT_FOUND" } };
const badRequest = { version: "explorers-public-error/v1", error: { code: "BAD_REQUEST" } };
const unavailable = { version: "explorers-public-error/v1", error: { code: "UNAVAILABLE", retryable: true } };
const rateLimited = { version: "explorers-public-error/v1", error: { code: "RATE_LIMITED", retryable: true } };
const restartRequired={version:'explorers-public-error/v1',error:{code:'RESTART_REQUIRED',retryable:false}};
const readLimited={version:'explorers-public-error/v1',error:{code:'READ_LIMIT',retryable:true}};
function gamesRequestLifetime(request:Request,response:Response){
 const controller=new AbortController();
 const aborted=()=>controller.abort();const closed=()=>{if(!response.writableFinished)controller.abort();};
 request.once('aborted',aborted);response.once('close',closed);
 if(request.aborted||response.destroyed)controller.abort();
 // These HTTP references stay route-owned; only the signal enters admission.
 return {signal:controller.signal,dispose:()=>{request.removeListener('aborted',aborted);response.removeListener('close',closed);}};
}
// Offset clients must be able to detect a membership change even when the
// current page has exactly the same bytes and the response is a 304.
function exposeGuestRevision(response: Response, page: unknown): void {
  const revision = guestPageRevision(page);
  if (!revision) return;
  response.setHeader("X-Explorers-Revision", revision);
  response.append("Access-Control-Expose-Headers", "X-Explorers-Revision");
}

async function sendGames(request:Request,response:Response,value:unknown){
 const settle=()=>{response.removeListener('finish',settle);response.removeListener('close',settle);discardGamePublicResult(value);};
 response.once('finish',settle);response.once('close',settle);
 if(response.destroyed||response.writableEnded){settle();return;}
 try{
  const json=await prepareGamePublicReply(value);
  if(response.destroyed||response.writableEnded){settle();return;}
  if(json===undefined)return response.status(404).json(notFound);
  exposeGuestRevision(response, value);
  const etag=`"${createHash('sha256').update(json).digest('base64url')}"`;
  response.set('Cache-Control','no-store').set('ETag',etag);
  if(request.get('if-none-match')===etag)return response.status(304).end();
  return response.status(200).type('application/json').send(json);
 }catch(error){discardGamePublicResult(value);if(response.destroyed||response.writableEnded){settle();return;}return response.status(503).json(error instanceof PublicGameReadLimit?readLimited:unavailable);}
}

export function setupExplorersPublicProfileRoutes(
  app: Express,
  dependencies: { isViewerOwner?(request: Request, accountId: string): Promise<boolean>; peopleSector?(username:string,sectorSlug:string,limit:number,options?:{cursor?:string}):Promise<unknown|undefined>; movieGenre?(username:string,genreSlug:string,limit:number,options?:{bypassCache?:boolean;cursor?:string}):Promise<unknown|undefined>; shell?(username: string, options?: { bypassCache?: boolean }): Promise<unknown | undefined>; category(username: string, category: PublicCategory, limit: number, options?: { bypassCache?: boolean; cursor?: string;signal?:AbortSignal }): Promise<unknown | undefined>; detail?(username: string, category: PublicCategory, slug: string, limit: number, options?: { bypassCache?: boolean; cursor?: string;signal?:AbortSignal }): Promise<unknown | undefined> },
  options: { rateLimit?: { windowMs?: number; limit?: number; burstWindowMs?: number; burstLimit?: number } } = {},
): void {
  // A valid old handle does not entitle a visitor to a redirect for a hidden
  // destination. Check the specific resource, without consuming its old cursor.
  const redirectIfVisible = async (
    req: Request, res: Response, username: string,
    probe: (handle: string) => Promise<unknown> | undefined,
  ) => {
    try {
      const moved = movedHandle(await dependencies.shell?.(username, { bypassCache: true }));
      if (moved) {
        const destination = await probe(moved);
        if (destination) {
          if (req.params.category === "games") {
            // Games retains the reservation through its final authority check.
            try {
              if (await prepareGamePublicReply(destination) === undefined) return res.status(404).json(notFound);
            } finally {
              discardGamePublicResult(destination);
            }
          }
          return res.redirect(308, redirectLocation(req.originalUrl, moved));
        }
      }
      return res.status(404).json(notFound);
    } catch {
      return res.status(503).json(unavailable);
    }
  };

  // Per-IP, two windows. A public page costs ~10-25 reads at once, and many real visitors share
  // one IP (mobile carrier CGNAT, offices, schools), so the old flat 120/min turned a handful of
  // simultaneous visitors into 429s on pages that exist (UAT PUB-X01). Sustained: 600/min (10
  // rps average, ~25 page loads a minute per IP). Burst: 150 per 5 s stops a tight loop long
  // before the sustained budget would. Abuse stays bounded at 600 cheap, cached, ETag'd reads/min.
  const limits = {
    windowMs: options.rateLimit?.windowMs ?? PUBLIC_PROFILE_RATE_LIMIT.windowMs,
    limit: options.rateLimit?.limit ?? PUBLIC_PROFILE_RATE_LIMIT.limit,
    burstWindowMs: options.rateLimit?.burstWindowMs ?? PUBLIC_PROFILE_RATE_LIMIT.burstWindowMs,
    burstLimit: options.rateLimit?.burstLimit ?? PUBLIC_PROFILE_RATE_LIMIT.burstLimit,
  };
  const limited = (windowMs: number) => (_request: Request, response: Response) => {
    // The SPA honours this to schedule its retry; the rate limiter's own header is the same value.
    if (!response.getHeader("Retry-After")) response.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
    response.status(429).json(rateLimited);
  };
  // One registration with both windows (the runtime-surface inventory counts app.use calls, and
  // classifies by the middleware passed before the last argument, so the pair travels as one array).
  const windows = [
    rateLimit({ windowMs: limits.burstWindowMs, limit: limits.burstLimit, standardHeaders: "draft-7", legacyHeaders: false, handler: limited(limits.burstWindowMs) }),
    rateLimit({ windowMs: limits.windowMs, limit: limits.limit, standardHeaders: "draft-7", legacyHeaders: false, handler: limited(limits.windowMs) }),
  ];
  app.use("/api/explorers/v1/profiles", windows);
  app.use("/api/explorers/v1/profiles", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  app.get("/api/explorers/v1/profiles/:username", async (req, res) => {
    let username: string;
    try { username = parsePublicProfileUsername(req.params.username); }
    catch { return res.status(400).json(badRequest); }
    let value: unknown | undefined;
    try { value = await dependencies.shell?.(username, { bypassCache: /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(req.get("cache-control") ?? "") }); }
    catch(error) { return res.status(error instanceof PublicPlaceRestartConflict?409:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?400:503).json(error instanceof PublicPlaceRestartConflict?restartRequired:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?badRequest:error instanceof PublicGameReadLimit?readLimited:unavailable); }
    const moved = movedHandle(value);
    if (moved) return res.redirect(308, redirectLocation(req.originalUrl, moved));
    if (!value) return res.status(404).json(notFound);
    if (dependencies.isViewerOwner) {
      res.vary("Cookie").vary("Sec-Fetch-Site");
      if (req.get("sec-fetch-site") === "same-origin"
        && typeof value === "object" && "documentId" in value && typeof value.documentId === "string") {
        // An expired, invalid or unavailable session never changes public visibility.
        const viewerOwnsProfile = await dependencies.isViewerOwner(req, value.documentId).catch(() => false);
        if (viewerOwnsProfile) res.setHeader("X-Explorers-Analytics", "suppress");
      }
    }
    // SEC-03: the anonymous shell names its creator by handle only, never by account id.
    value = withoutAccountIds(value, true);
    const etag = `"${createHash("sha256").update(JSON.stringify(value)).digest("base64url")}"`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", etag);
    if (req.get("if-none-match") === etag) return res.status(304).end();
    return res.status(200).json(value);
  });
  app.get("/api/explorers/v1/profiles/:username/recommendations/:category", async (req, res) => {
    let parsed: { username: string; category: PublicCategory; limit: number; cursor?: string };
    try { parsed = parsePublicProfileRequest({ username: req.params.username, category: req.params.category, limit: req.query.limit, cursor: req.query.cursor }); }
    catch { return res.status(400).json(badRequest); }
    const lifetime=parsed.category==='games'?gamesRequestLifetime(req,res):undefined;
    try{
    let value: unknown | undefined;
    try { value = await dependencies.category(parsed.username, parsed.category, parsed.limit, { bypassCache: /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(req.get("cache-control") ?? ""), cursor: parsed.cursor,...(lifetime?{signal:lifetime.signal}:{}) }); }
    catch(error) {
      if(lifetime&&res.destroyed)return;
      return res.status(error instanceof PublicPlaceRestartConflict?409:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?400:503).json(error instanceof PublicPlaceRestartConflict?restartRequired:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?badRequest:error instanceof PublicGameReadLimit||error instanceof PublicPlaceReadLimit&&('category' in req.params&&req.params.category==='places')?readLimited:unavailable);
    }
    if(lifetime?.signal.aborted){discardGamePublicResult(value);return;}
    if (!value) {
      return await redirectIfVisible(req, res, parsed.username, handle =>
        dependencies.category(handle, parsed.category, 1, { bypassCache: true, signal: lifetime?.signal }));
    }
    if(parsed.category==='games')return await sendGames(req,res,value);
    exposeGuestRevision(res, value);
    value = withoutAccountIds(value);
    const etag = `"${createHash("sha256").update(JSON.stringify(value)).digest("base64url")}"`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", etag);
    if (req.get("if-none-match") === etag) return res.status(304).end();
    return res.status(200).json(value);
    }finally{lifetime?.dispose();}
  });
  app.get('/api/explorers/v1/profiles/:username/recommendations/movies/genres/:genreSlug',async(req,res)=>{
    let parsed;try{if(Object.keys(req.query).some(key=>key!=='limit'&&key!=='cursor'))throw Error();parsed=parsePublicMovieGenreRequest({username:req.params.username,genreSlug:req.params.genreSlug,...req.query});}catch{return res.status(400).json(badRequest);}
    let value;try{value=await dependencies.movieGenre?.(parsed.username,parsed.genreSlug,parsed.limit,{cursor:parsed.cursor});}catch(error){return res.status(error instanceof PublicPlaceRestartConflict?409:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?400:503).json(error instanceof PublicPlaceRestartConflict?restartRequired:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?badRequest:error instanceof PublicGameReadLimit||error instanceof PublicPlaceReadLimit&&('category' in req.params&&req.params.category==='places')?readLimited:unavailable);}
    if (!value) return redirectIfVisible(req, res, parsed.username, handle => dependencies.movieGenre?.(handle, parsed.genreSlug, 1));
    exposeGuestRevision(res, value);
    value=withoutAccountIds(value);const etag=`"${createHash('sha256').update(JSON.stringify(value)).digest('base64url')}"`;res.set('ETag',etag);if(req.get('if-none-match')===etag)return res.status(304).end();return res.status(200).json(value);
  });
  app.get('/api/explorers/v1/profiles/:username/recommendations/people/sectors/:sectorSlug',async(req,res)=>{
    let parsed;try{if(Object.keys(req.query).some(k=>k!=='limit'&&k!=='cursor'))throw Error();parsed=parsePublicPeopleSectorRequest({username:req.params.username,sectorSlug:req.params.sectorSlug,...req.query});}catch{return res.status(400).json(badRequest);}
    let value;try{value=await dependencies.peopleSector?.(parsed.username,parsed.sectorSlug,parsed.limit,{cursor:parsed.cursor});}catch(error){return res.status(error instanceof PublicPeopleCursorError?400:503).json(error instanceof PublicPeopleCursorError?badRequest:unavailable);}
    if (!value) return redirectIfVisible(req, res, parsed.username, handle => dependencies.peopleSector?.(handle, parsed.sectorSlug, 1));
    exposeGuestRevision(res, value);
    value=withoutAccountIds(value);const etag=`"${createHash('sha256').update(JSON.stringify(value)).digest('base64url')}"`;res.set('ETag',etag);if(req.get('if-none-match')===etag)return res.status(304).end();return res.status(200).json(value);
  });
  app.get("/api/explorers/v1/profiles/:username/recommendations/:category/:slug", async (req, res) => {
    let parsed: { username: string; category: PublicCategory; slug: string; limit: number; cursor?: string };
    try { parsed = parsePublicProfileDetailRequest({ username: req.params.username, category: req.params.category, slug: req.params.slug, limit: req.query.limit, cursor: req.query.cursor }); }
    catch { return res.status(400).json(badRequest); }
    const lifetime=parsed.category==='games'?gamesRequestLifetime(req,res):undefined;
    try{
    let value: unknown | undefined;
    try { value = await dependencies.detail?.(parsed.username, parsed.category, parsed.slug, parsed.limit, { bypassCache: /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(req.get("cache-control") ?? ""), cursor: parsed.cursor,...(lifetime?{signal:lifetime.signal}:{}) }); }
    catch(error) { if(lifetime&&res.destroyed)return;return res.status(error instanceof PublicPlaceRestartConflict?409:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?400:503).json(error instanceof PublicPlaceRestartConflict?restartRequired:error instanceof PublicPlaceCursorError||error instanceof PublicMovieCursorError||error instanceof PublicGameCursorError?badRequest:error instanceof PublicGameReadLimit||error instanceof PublicPlaceReadLimit&&('category' in req.params&&req.params.category==='places')?readLimited:unavailable); }
    if(lifetime?.signal.aborted){discardGamePublicResult(value);return;}
    if (!value) {
      return await redirectIfVisible(req, res, parsed.username, handle =>
        dependencies.detail?.(handle, parsed.category, parsed.slug, 1, { bypassCache: true, signal: lifetime?.signal }));
    }
    if(parsed.category==='games')return await sendGames(req,res,value);
    exposeGuestRevision(res, value);
    value = withoutAccountIds(value);
    const etag = `"${createHash("sha256").update(JSON.stringify(value)).digest("base64url")}"`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", etag);
    if (req.get("if-none-match") === etag) return res.status(304).end();
    return res.status(200).json(value);
    }finally{lifetime?.dispose();}
  });
}
