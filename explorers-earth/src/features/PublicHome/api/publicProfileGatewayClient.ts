import { checkPublicPageRevision } from './publicProfilePagination';
import {adaptPublicGamesPage} from '../utils/publicProfileContent';
import { suppressPublicAnalytics } from "./publicAccountShellContext";
import { runtimeOrigin } from "../../../lib/publicRuntimeConfig";
export type PublicCategory = "places" | "movies" | "books" | "games" | "guides" | "apps" | "products" | "people";
export type PublicProfilePage = { limit?: number; cursor?: string };


export type PublicProfileHttpError = Error & { status: number; retryAfterMs?: number };
/** Retry-After is delta-seconds or an HTTP date; anything else (or absurd) is ignored. Capped at 5 minutes. */
export function parseRetryAfterMs(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  const ms = /^\d{1,6}$/.test(trimmed) ? Number(trimmed) * 1000 : Date.parse(trimmed) - now;
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, 300_000) : undefined;
}
function publicProfileHttpError(status: number, retryAfter: string | null): PublicProfileHttpError {
  const retryAfterMs = parseRetryAfterMs(retryAfter);
  return Object.assign(new Error(`PUBLIC_PROFILE_${status}`), { status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
}
/** Only a real 404 means "this profile does not exist". 429, 5xx, network and parse failures are retryable. */
export function isPublicProfileNotFound(error: unknown): boolean {
  return error instanceof Error && error.message === "PUBLIC_PROFILE_404";
}
export function publicProfileRetryAfterMs(error: unknown): number | undefined {
  return error instanceof Error ? (error as Partial<PublicProfileHttpError>).retryAfterMs : undefined;
}

type FetchLike = typeof fetch;
async function awaitWithSignal<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
 void work.catch(()=>{});
 if(signal.aborted)throw Error('PUBLIC_PROFILE_ABORTED');
 let abort!:()=>void;const stopped=new Promise<never>((_resolve,reject)=>{abort=()=>reject(Error('PUBLIC_PROFILE_ABORTED'));signal.addEventListener('abort',abort,{once:true});});
 try{return await Promise.race([work,stopped]);}finally{signal.removeEventListener('abort',abort);}
}
async function readGamesResponse(response:Response,username:string,signal:AbortSignal){
 const limit=4*1024*1024,declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d{1,16}$/.test(declared)||Number(declared)>limit)){void response.body?.cancel().catch(()=>{});throw Error('PUBLIC_PROFILE_READ_LIMIT');}
 const reader=response.body?.getReader(),chunks:Uint8Array[]=[];let bytes=0;
 try{
  if(reader)while(true){const part=await awaitWithSignal(reader.read(),signal);if(part.done)break;bytes+=part.value.byteLength;if(bytes>limit)throw Error('PUBLIC_PROFILE_READ_LIMIT');chunks.push(part.value);}
  if(signal.aborted)throw Error('PUBLIC_PROFILE_ABORTED');const joined=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength;}
  try{return adaptPublicGamesPage(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined)),username);}catch{throw Error('PUBLIC_PROFILE_INVALID_RESPONSE');}
 }finally{if(reader){void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{/* Best-effort cleanup must not replace the read result or its original error/cancellation. */}}}
}

/** The People server bounds every serialized overview, detail and sector page at 4 MiB. */
async function readPeopleResponse(response:Response,signal:AbortSignal):Promise<unknown>{
 const limit=4*1024*1024,declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d{1,16}$/.test(declared)||Number(declared)>limit)){
  void response.body?.cancel().catch(()=>{});
  throw Error('PUBLIC_PROFILE_READ_LIMIT');
 }
 const reader=response.body?.getReader(),chunks:Uint8Array[]=[];let bytes=0;
 try{
  if(reader)while(true){
   const part=await awaitWithSignal(reader.read(),signal);if(part.done)break;
   bytes+=part.value.byteLength;if(bytes>limit)throw Error('PUBLIC_PROFILE_READ_LIMIT');
   chunks.push(part.value);
  }
  if(signal.aborted)throw Error('PUBLIC_PROFILE_ABORTED');
  const joined=new Uint8Array(bytes);let offset=0;
  for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined));}
  catch{throw Error('PUBLIC_PROFILE_INVALID_RESPONSE');}
 }catch(error){
  if(signal.aborted)throw Error('PUBLIC_PROFILE_ABORTED');
  if(error instanceof Error&&/^PUBLIC_PROFILE_(READ_LIMIT|INVALID_RESPONSE|ABORTED)$/.test(error.message))throw error;
  throw Error('PUBLIC_PROFILE_INVALID_RESPONSE');
 }finally{
  if(reader){void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{/* Cleanup must not replace the read error. */}}
 }
}

type PublicProfileGatewayEnvironment = {
  VITE_PUBLIC_PROFILE_GATEWAY_URL?: string;
  VITE_LOCAL_TUNES_API_URL?: string;
};

export function resolvePublicProfileGatewayOrigin(environment: PublicProfileGatewayEnvironment): string {
  return environment.VITE_PUBLIC_PROFILE_GATEWAY_URL
    || environment.VITE_LOCAL_TUNES_API_URL
    || "https://localtunes.earth";
}

export function createPublicProfileGatewayClient(baseUrl: string, fetchImpl: FetchLike = fetch) {
  const origin = baseUrl.replace(/\/$/, "");
  // Validators let the origin confirm an unchanged response. A stored body is
  // never available to the UI before that round trip, including after Back.
  type Read = { resource: string; order: number; invalid: boolean };
  const cache = new Map<string, { etag: string; value: unknown; read: Read }>();
  const pending = new Set<Read>();
  let sequence = 0;
  function withdraw(read: Read) {
    // A failed profile check also invalidates its categories, lists and cursors.
    // A failed continuation invalidates the same list's earlier pages.
    const affected = (other: Read) => other.order < read.order &&
      (other.resource === read.resource || other.resource.startsWith(read.resource + "/"));
    for (const other of pending) if (affected(other)) other.invalid = true;
    for (const [url, entry] of cache) if (affected(entry.read)) cache.delete(url);
  }
  const categoryPath = (username: string, category: PublicCategory) =>
    `/api/explorers/v1/profiles/${encodeURIComponent(username)}/recommendations/${category}`;
  type Answer = { value: unknown; revision: string | null; suppressAnalytics: boolean };
  const requestOnce = async (path: string, signal?: AbortSignal, bypassCache = false, gamesUsername?:string, shell = false): Promise<Answer> => {
    const url = `${origin}${path}`;
    const read: Read = { resource: path.split("?")[0].toLowerCase(), order: ++sequence, invalid: false };
    const people = /\/recommendations\/people(?:\/|\?|$)/.test(path);
    // Bound every required check, including validation of a previously
    // displayed category. Keep caller cancellation linked after settlement.
    const deadline = new AbortController();
    const expiry = setTimeout(() => deadline.abort(), shell ? 12_000 : 15_000);
    if (signal?.aborted) deadline.abort();
    else signal?.addEventListener("abort", () => deadline.abort(), { once: true });
    const boundedSignal = deadline.signal;
    pending.add(read);
    try {
      const cached = gamesUsername===undefined&&!people?cache.get(url):undefined;
      const fetching = fetchImpl(url, {
        cache: "no-store",
        ...(people ? { credentials: "omit" as const } : {}),
        signal: boundedSignal,
        headers: {
          Accept: "application/json",
          ...(cached?.etag ? { "If-None-Match": cached.etag } : {}),
          ...(bypassCache ? { "Cache-Control": "no-cache" } : {}),
        },
      });
      void fetching.then(late=>{if(boundedSignal.aborted)void late.body?.cancel().catch(()=>{});},()=>{});
      const response=people
        ? await awaitWithSignal(fetching,boundedSignal).catch(()=>{throw Error(boundedSignal.aborted?'PUBLIC_PROFILE_ABORTED':'PUBLIC_PROFILE_UNAVAILABLE');})
        : await awaitWithSignal(fetching, boundedSignal);
      if (read.invalid || signal?.aborted) {
        void response.body?.cancel().catch(() => {});
        throw Error("PUBLIC_PROFILE_ABORTED");
      }
      const revision = response.headers.get("X-Explorers-Revision");
      const pageOrigin = globalThis.location?.origin;
      const suppressAnalytics = shell && response.headers.get("X-Explorers-Analytics") === "suppress"
        && !!pageOrigin && new URL(url, pageOrigin).origin === pageOrigin
        && new URL(response.url || url, pageOrigin).origin === pageOrigin;
      if (response.status === 304) {
        const validator = response.headers.get("etag");
        if (cached && cache.get(url) === cached && (!validator || validator === cached.etag)) return { value: cached.value, revision, suppressAnalytics };
        if(people)void response.body?.cancel().catch(()=>{});
        throw new Error("PUBLIC_PROFILE_304");
      }
      if (!response.ok) {if(people)void response.body?.cancel().catch(()=>{});throw publicProfileHttpError(response.status,response.headers.get('retry-after'));}
      if (response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
        if(people)void response.body?.cancel().catch(()=>{});
        throw new Error("PUBLIC_PROFILE_INVALID_RESPONSE");
      }
      const value = gamesUsername !== undefined ? await readGamesResponse(response, gamesUsername, boundedSignal)
        : people ? await readPeopleResponse(response, boundedSignal)
        : await awaitWithSignal(response.json(), boundedSignal);
      if (read.invalid || signal?.aborted) throw Error("PUBLIC_PROFILE_ABORTED");
      const etag = response.headers.get("etag");
      if (gamesUsername === undefined && !people && (cache.get(url)?.read.order ?? 0) < read.order) {
        if (etag) cache.set(url, { etag, value, read });
        else cache.delete(url);
      }
      return { value, revision, suppressAnalytics };
    } catch (error) {
      if (!read.invalid && !signal?.aborted) withdraw(read);
      throw error;
    } finally {
      pending.delete(read);
      clearTimeout(expiry);
    }
  };

  // Coalesce consumers mounted together (nav, body and StrictMode). A later
  // navigation must never inherit an old in-flight prefetch. Each caller can
  // still cancel independently after the sharing window closes.
  type Shared = { promise: Promise<Answer>; controller: AbortController; subscribers: number };
  const shared = new Map<string, Shared>();
  const transport = (path: string, signal?: AbortSignal, bypassCache = false, gamesUsername?: string, shell = false): Promise<Answer> => {
    const key = `${origin}${path}`;
    if (bypassCache) { shared.delete(key); return requestOnce(path, signal, bypassCache, gamesUsername, shell); }
    let entry = shared.get(key);
    if (entry?.controller.signal.aborted) { shared.delete(key); entry = undefined; }
    if (!entry) {
      const controller = new AbortController();
      const created: Shared = { controller, subscribers: 0, promise: requestOnce(path, controller.signal, false, gamesUsername, shell) };
      created.promise.catch(() => undefined);
      shared.set(key, created);
      queueMicrotask(() => { if (shared.get(key) === created) shared.delete(key); });
      entry = created;
    }
    const mine = entry;
    mine.subscribers += 1;
    if (!signal) return mine.promise;
    // Deliberately not detached once settled (see requestOnce): a late abort still reaches the fetch signal.
    return new Promise<Answer>((resolve, reject) => {
      const onAbort = () => {
        mine.subscribers -= 1;
        if (mine.subscribers <= 0) mine.controller.abort();
        reject(new Error("PUBLIC_PROFILE_ABORTED"));
      };
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener("abort", onAbort, { once: true });
      mine.promise.then(resolve, reject);
    });
  };
  const request = async (path: string, signal?: AbortSignal, bypassCache = false, gamesUsername?: string) => {
    const answer = await transport(path, signal, bypassCache, gamesUsername);
    if (path.includes("/recommendations/")) checkPublicPageRevision(signal, answer.revision);
    return answer.value;
  };
  const pageQuery = (page: PublicProfilePage = {}): string => {
    const params = new URLSearchParams();
    if (page.limit !== undefined) params.set("limit", String(page.limit));
    if (page.cursor !== undefined) params.set("cursor", page.cursor);
    const query = params.toString();
    return query ? `?${query}` : "";
  };
  return {
    async peopleSectorPage(username:string,sectorSlug:string,page:PublicProfilePage={},signal?:AbortSignal):Promise<unknown>{return request(`${categoryPath(username,'people')}/sectors/${encodeURIComponent(sectorSlug)}${pageQuery(page)}`,signal);},
    async movieGenrePage(username:string,genreSlug:string,page:PublicProfilePage={},signal?:AbortSignal,bypassCache=false):Promise<unknown>{return request(`${categoryPath(username,'movies')}/genres/${encodeURIComponent(genreSlug)}${pageQuery(page)}`,signal,bypassCache);},
    async shell(username: string, signal?: AbortSignal, bypassCache = false): Promise<unknown> {
      const answer = await transport(`/api/explorers/v1/profiles/${encodeURIComponent(username)}`, signal, bypassCache, undefined, true);
      // Re-evaluate this policy even when the response was 304. Keep personalized
      // metadata outside the cached public body.
      if (answer.suppressAnalytics && answer.value && typeof answer.value === "object" && !Array.isArray(answer.value))
        return { ...answer.value, [suppressPublicAnalytics]: true };
      return answer.value;
    },
    async category(username: string, category: PublicCategory, signal?: AbortSignal, bypassCache = false): Promise<unknown> {
      return request(categoryPath(username, category), signal, bypassCache,category==='games'?username:undefined);
    },
    async detail(username: string, category: PublicCategory, slug: string, signal?: AbortSignal, bypassCache = false): Promise<unknown> {
      return request(`/api/explorers/v1/profiles/${encodeURIComponent(username)}/recommendations/${category}/${encodeURIComponent(slug)}`, signal, bypassCache,category==='games'?username:undefined);
    },
    async categoryPage(username: string, category: PublicCategory, page: PublicProfilePage, signal?: AbortSignal, bypassCache = false): Promise<unknown> {
      return request(`/api/explorers/v1/profiles/${encodeURIComponent(username)}/recommendations/${category}${pageQuery(page)}`, signal, bypassCache,category==='games'?username:undefined);
    },
    async detailPage(username: string, category: PublicCategory, slug: string, page: PublicProfilePage, signal?: AbortSignal, bypassCache = false): Promise<unknown> {
      return request(`/api/explorers/v1/profiles/${encodeURIComponent(username)}/recommendations/${category}/${encodeURIComponent(slug)}${pageQuery(page)}`, signal, bypassCache,category==='games'?username:undefined);
    },
  };
}

export const publicProfileGatewayClient = createPublicProfileGatewayClient(
  // Keep the runtime boundary explicit: this project's ImportMetaEnv may not
  // declare custom VITE_* fields even though Vite exposes them at runtime.
  runtimeOrigin(resolvePublicProfileGatewayOrigin({
    VITE_PUBLIC_PROFILE_GATEWAY_URL: import.meta.env.VITE_PUBLIC_PROFILE_GATEWAY_URL,
    VITE_LOCAL_TUNES_API_URL: import.meta.env.VITE_LOCAL_TUNES_API_URL,
  })),
);
