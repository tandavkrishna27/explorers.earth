import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertFixtureOrigin} from './proxy-fixture-authority.mjs';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {test,expect,type Page,type BrowserContext,type APIRequestContext,type TestInfo} from '@playwright/test';
import {canonicalMoviesBrowserSnapshot,moviesProducerEnums} from '../../src/features/Movies/api/moviesOwnerDiagnostic';
// BEGIN MOVIES NETWORK DIAGNOSTIC CONTRACT
const moviesNetworkStages=['setup','edit-navigation','edit-form','save-start','save-returned','list-route-reached','saved-note-confirmed','keep-draft-start','keep-draft-returned','archive','overflow-check','navigation','manager-open','manager-visible','unpin-click','persisted-fifteen-check','reorder-waiter-register','reorder-click','reorder-response','persisted-fifteen-after-order','save-click','persisted-fourteen','restore','unavailable'] as const;
function observeMoviesNetwork(page:Page,stage:()=>string){
 const active=new Map<object,{ordinal:number;family:string;method:string;start:string;status:number}>(),seen=new WeakSet<object>(),candidates:{ordinal:number;family:string;method:string;start:string;end:string;status:number;outcome:string;reason:string}[]=[];
 const counts={observed:0,finished:0,failed:0,put:0,patch:0,putFinished:0,putFailed:0,patchFinished:0,patchFailed:0};let inert=false,overflow=0,candidateOverflow=0,incomplete=0,receipt:any;
 const phase=()=>{try{const value=stage();return (moviesNetworkStages as readonly string[]).includes(value)?value:'unavailable';}catch{incomplete=1;return 'unavailable';}};
 const retain=(entry:typeof active extends Map<object,infer E>?E:never,outcome:string,reason='none')=>{if(candidates.length===4){candidateOverflow=1;return;}candidates.push({...entry,end:phase(),outcome,reason});};
 const request=(value:any)=>{try{if(inert||!value||typeof value!=='object'||seen.has(value))return;const method=value.method(),url=new URL(value.url()),path=url.pathname,root='/api/explorers/v1/';let family:string|undefined;
  if(method==='GET'){family=path===root+'categories/movies/content-snapshot'?'snapshot':path===root+'categories/movies/content-snapshot/validate'?'validate':path===root+'categories/movies/memberships'?'memberships':path===root+'categories/movies/top-picks'?'top-picks':path===root+'collections'&&url.searchParams.get('category')==='movies'?'collections':path===root+'recommendations'&&url.searchParams.get('category')==='movies'?'recommendations':/^\/api\/explorers\/v1\/(collections|recommendations)\/[^/]+\/editable$/.test(path)?'editable':undefined;}
  else if(method==='PATCH'&&path===root+'categories/movies/top-picks/order')family='pins-order';else if(method==='PUT'&&path===root+'categories/movies/top-picks')family='exact-pins';
  if(!family)return;seen.add(value);if(counts.observed===4096||active.size===128){overflow=1;incomplete=1;return;}counts.observed++;if(family==='exact-pins')counts.put++;if(family==='pins-order')counts.patch++;active.set(value,{ordinal:counts.observed,family,method,start:phase(),status:0});
 }catch{incomplete=1;}};
 const response=(value:any)=>{try{if(inert)return;const entry=active.get(value.request());if(!entry)return;const status=value.status();if(!Number.isInteger(status)||status<100||status>599){incomplete=1;return;}if(entry.status&&entry.status!==status){incomplete=1;return;}entry.status=status;}catch{incomplete=1;}};
 const settle=(value:any,failed:boolean)=>{try{if(inert)return;const entry=active.get(value);if(!entry)return;active.delete(value);counts[failed?'failed':'finished']++;if(entry.family==='exact-pins')counts[failed?'putFailed':'putFinished']++;if(entry.family==='pins-order')counts[failed?'patchFailed':'patchFinished']++;
  if(failed){let reason='unknown';try{const text=value.failure()?.errorText;reason=text==='net::ERR_ABORTED'?'aborted':text==='net::ERR_FAILED'?'failed':text==='net::ERR_CONNECTION_RESET'?'connection-reset':text==='net::ERR_CONNECTION_REFUSED'?'connection-refused':text==='net::ERR_TIMED_OUT'?'timed-out':text==='net::ERR_NAME_NOT_RESOLVED'?'name-not-resolved':'unknown';}catch{incomplete=1;}const end=phase();retain(entry,reason==='aborted'&&[entry.start,end].some(s=>s==='navigation'||s==='edit-navigation')?'navigation-abort':entry.status?'body-failed':'transport-failed',reason);}
  else if(entry.status&&(entry.status<200||entry.status>=300))retain(entry,'http-non-ok');
 }catch{incomplete=1;}};
 const listeners=[{event:'request',callback:request,attempted:false},{event:'response',callback:response,attempted:false},{event:'requestfinished',callback:(value:any)=>settle(value,false),attempted:false},{event:'requestfailed',callback:(value:any)=>settle(value,true),attempted:false}];
 try{for(const listener of listeners){listener.attempted=true;page.on(listener.event as any,listener.callback);}}catch{incomplete=1;inert=true;}
 return {finish(){if(receipt)return receipt;inert=true;for(const listener of listeners)if(listener.attempted){try{page.off(listener.event as any,listener.callback);}catch{incomplete=1;}}for(const entry of active.values())if(entry.status&&(entry.status<200||entry.status>=300))retain(entry,'http-non-ok');const pending=active.size;if(pending)incomplete=1;active.clear();receipt={version:1,binding:'unbound',...counts,pending,overflow,candidateOverflow,incomplete,candidates};return receipt;}};
}
const moviesNetworkObservers=new WeakMap<TestInfo,ReturnType<typeof observeMoviesNetwork>>();
const moviesNetworkReceipts=new WeakMap<TestInfo,unknown>();
function beginMoviesNetwork(page:Page,info:TestInfo,stage:()=>string){try{const path=info.titlePath;if(!Array.isArray(path)||path.length!==2||path[0]!=='movies.spec.ts'||path[1]!==info.title||!['owner manual form all fields snapshot repeat edits and archive reload','category-wide fifteen pins reject a sixteenth and retained manager keeps staged selection'].includes(info.title)||!['movies-mobile','movies-desktop'].includes(info.project.name)||info.repeatEachIndex!==0||info.retry!==0||resolve(info.file)!==fileURLToPath(import.meta.url))return;if(!moviesNetworkObservers.has(info))moviesNetworkObservers.set(info,observeMoviesNetwork(page,stage));}catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}}
function finishMoviesNetwork(info:TestInfo){try{const observer=moviesNetworkObservers.get(info);if(observer){moviesNetworkReceipts.set(info,observer.finish());moviesNetworkObservers.delete(info);}}catch{/* Best-effort teardown: a cleanup failure must not mask the real outcome. */}}
function moviesNetworkSuffix(info:TestInfo){try{const receipt=moviesNetworkReceipts.get(info);return receipt?'|'+Buffer.from(JSON.stringify(receipt),'utf8').toString('base64url'):'';}catch{return '';}}
// END MOVIES NETWORK DIAGNOSTIC CONTRACT

// BEGIN MOVIES PIN DIAGNOSTIC CONTRACT
const moviesPinStages=['setup','overflow-check','navigation','manager-open','manager-visible','unpin-click','persisted-fifteen-check','reorder-waiter-register','reorder-click','reorder-response','persisted-fifteen-after-order','save-click','persisted-fourteen','restore'] as const;
type MoviesPinState={stage:typeof moviesPinStages[number];request:'unavailable'|'none'|'one'|'multiple';transport:'unavailable'|'unseen'|'pending'|'response'|'failed'|'ambiguous';status:'unavailable'|'informational'|'success'|'redirect'|'client-error'|'server-error'|'other';requestRef?:unknown;inert:boolean;frozen:boolean;sealed:boolean;page?:Page;listeners:{event:'request'|'response'|'requestfailed';callback:(value:any)=>void;attempted:boolean}[]};
const moviesPinDiagnosticStates=new WeakMap<TestInfo,MoviesPinState>();
const moviesPinDiagnosticSeen=new WeakSet<TestInfo>();
function moviesPinDiagnosticIdentity(info:TestInfo):boolean{
 try{const title='category-wide fifteen pins reject a sixteenth and retained manager keeps staged selection',path=info.titlePath;return info.title===title&&(info.project.name==='movies-mobile'||info.project.name==='movies-desktop')&&info.repeatEachIndex===0&&info.retry===0&&resolve(info.file)===fileURLToPath(import.meta.url)&&Array.isArray(path)&&path.length===2&&path[0]==='movies.spec.ts'&&path[1]===title;}catch{return false;}
}
function beginMoviesPinDiagnostic(page:Page,info:TestInfo):void{
 try{
  if(!moviesPinDiagnosticIdentity(info)||moviesPinDiagnosticStates.has(info))return;
  const state:MoviesPinState={stage:'setup',request:'unavailable',transport:'unavailable',status:'unavailable',inert:false,frozen:false,sealed:false,page,listeners:[]};moviesPinDiagnosticStates.set(info,state);
  beginMoviesNetwork(page,info,()=>state.stage);
  const unavailable=()=>{state.request='unavailable';state.transport='unavailable';state.status='unavailable';state.requestRef=undefined;};
  const request=(value:any)=>{try{if(state.inert||state.request==='unavailable'||state.request==='multiple')return;if(value.method()!=='PATCH'||new URL(value.url()).pathname!=='/api/explorers/v1/categories/movies/top-picks/order')return;if(state.request==='none'){state.request='one';state.transport='pending';state.requestRef=value;}else if(state.requestRef!==value){state.request='multiple';state.transport='ambiguous';state.status='unavailable';state.requestRef=undefined;}}catch{unavailable();}};
  const response=(value:any)=>{try{if(state.inert||state.request!=='one')return;if(value.request()!==state.requestRef)return;if(state.transport==='ambiguous')return;const status=value.status();if(typeof status!=='number'||!Number.isFinite(status)){unavailable();return;}if(state.transport==='failed'){state.transport='ambiguous';state.status='unavailable';return;}if(state.transport==='response')return;state.transport='response';state.status=status>=100&&status<200?'informational':status>=200&&status<300?'success':status>=300&&status<400?'redirect':status>=400&&status<500?'client-error':status>=500&&status<600?'server-error':'other';}catch{unavailable();}};
  const failed=(value:any)=>{try{if(state.inert||state.request!=='one'||value!==state.requestRef||state.transport==='ambiguous')return;if(state.transport==='response'){state.transport='ambiguous';state.status='unavailable';}else state.transport='failed';}catch{unavailable();}};
  state.listeners=[{event:'request',callback:request,attempted:false},{event:'response',callback:response,attempted:false},{event:'requestfailed',callback:failed,attempted:false}];
  try{for(const listener of state.listeners){listener.attempted=true;page.on(listener.event,listener.callback);}state.request='none';state.transport='unseen';}catch{unavailable();}
 }catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}
}
function setMoviesPinDiagnosticStage(info:TestInfo,stage:typeof moviesPinStages[number]):void{
 try{const state=moviesPinDiagnosticStates.get(info);if(state&&!state.sealed&&moviesPinDiagnosticIdentity(info)&&moviesPinStages.includes(stage))state.stage=stage;}catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}
}
function freezeMoviesPinDiagnostic(info:TestInfo):void{
 try{
  const state=moviesPinDiagnosticStates.get(info);if(!state||state.frozen)return;
  state.frozen=true;state.inert=true;state.requestRef=undefined;
  try{if(state.page?.isClosed()!==false){state.request='unavailable';state.transport='unavailable';state.status='unavailable';}}catch{state.request='unavailable';state.transport='unavailable';state.status='unavailable';}
  const page=state.page;state.page=undefined;const listeners=state.listeners;state.listeners=[];
  for(const listener of listeners)if(listener.attempted){try{page?.off(listener.event,listener.callback);}catch{/* Best-effort teardown: a cleanup failure must not mask the real outcome. */}}
 }catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}
}
function finalizeMoviesPinDiagnostic(info:TestInfo):void{
 try{finishMoviesNetwork(info);freezeMoviesPinDiagnostic(info);const state=moviesPinDiagnosticStates.get(info);if(state?.frozen)state.sealed=true;}catch{/* Best-effort teardown: a cleanup failure must not mask the real outcome. */}
}
function captureMoviesPinDiagnostic(info:TestInfo):void{
 try{
  const state=moviesPinDiagnosticStates.get(info);if(!state?.frozen||!state.sealed||!moviesPinDiagnosticIdentity(info)||moviesPinDiagnosticSeen.has(info))return;
  const status=info.status;if(!['failed','timedOut','interrupted'].includes(status??''))return;
  const errors=info.errors;if(errors.some(error=>typeof error.message==='string'&&error.message.includes('[movies-pin-diagnostic-v1:')))return;
  const cells=status==='interrupted'?[state.stage,'unavailable','unavailable','unavailable']:[state.stage,state.request,state.transport,state.status],message='[movies-pin-diagnostic-v1:'+cells.join('|')+moviesNetworkSuffix(info)+']';if(Buffer.byteLength(message,'utf8')>4096)return;
  errors.push({message});moviesPinDiagnosticSeen.add(info);
 }catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}
}
// END MOVIES PIN DIAGNOSTIC CONTRACT
// BEGIN MOVIES PUBLIC DIAGNOSTIC CONTRACT
type MoviesPublicStage='setup'|'category-navigation'|'category-request'|'category-status'|'category-json'|'list-count'|'hero-count'|'later-pin'|'list-navigation'|'list-continuation'|'modal-open'|'modal-note'|'modal-zero'|'modal-close'|'later-list-navigation'|'later-list-visible'|'page-legacy-check'|'contexts-create'|'pages-create'|'contexts-monitor'|'dual-navigation'|'left-visible'|'right-visible'|'left-cookie-empty'|'right-cookie-empty'|'switch-other'|'other-visible'|'prior-owner-absent'|'right-still-visible'|'switch-back'|'restored-visible'|'other-owner-absent'|'left-legacy-check'|'right-legacy-check'|'contexts-close'|'screenshot';
const moviesPublicDiagnosticStates=new WeakMap<TestInfo,MoviesPublicStage>();
const moviesPublicDiagnosticSeen=new WeakSet<TestInfo>();
function moviesPublicDiagnosticIdentity(info:TestInfo):boolean{
 const title='anonymous category later list complete hero and modal preserve zero fields';
 if(info.title!==title||info.project.name!=='movies-mobile'||info.repeatEachIndex!==0||info.retry!==0||resolve(info.file)!==fileURLToPath(import.meta.url))return false;
 const path=info.titlePath;return Array.isArray(path)&&((path.length===1&&path[0]===title)||(path.length===2&&path[0]==='movies.spec.ts'&&path[1]===title));
}
function setMoviesPublicDiagnosticStage(info:TestInfo,stage:MoviesPublicStage):void{
 if(moviesPublicDiagnosticIdentity(info))moviesPublicDiagnosticStates.set(info,stage);
}
function captureMoviesPublicDiagnostic(info:TestInfo):void{
 try{
  const stage=moviesPublicDiagnosticStates.get(info);
  if(!stage||!moviesPublicDiagnosticIdentity(info)||!['failed','timedOut','interrupted'].includes(info.status??'')||moviesPublicDiagnosticSeen.has(info))return;
  if(info.errors.some(error=>typeof error.message==='string'&&error.message.includes('movies-public-diagnostic-v1:')))return;
  info.errors.push({message:'[movies-public-diagnostic-v1:'+stage+']'});moviesPublicDiagnosticSeen.add(info);
 }catch{/* Best-effort instrumentation: its own failure must not replace the result under test. */}
}
// END MOVIES PUBLIC DIAGNOSTIC CONTRACT

// eslint-disable-next-line no-empty-pattern -- the empty fixture pattern is frozen: root scripts/ seal tests assert this spec's exact source text, so `_` breaks them.
test.afterEach(({},info)=>{captureMoviesPublicDiagnostic(info);});

const diagnosticTitle='owner manual form all fields snapshot repeat edits and archive reload';
type DiagnosticStage='setup'|'edit-navigation'|'edit-form'|'save-start'|'save-returned'|'list-route-reached'|'saved-note-confirmed'|'keep-draft-start'|'keep-draft-returned'|'archive';
const diagnosticStages=new WeakMap<TestInfo,{iteration:'none'|'first'|'second';stage:DiagnosticStage}>();
const diagnosticEnabled=(info:TestInfo)=>info.title===diagnosticTitle&&(info.project.name==='movies-mobile'||info.project.name==='movies-desktop')&&info.repeatEachIndex===0&&info.retry===0&&resolve(info.file)===fileURLToPath(import.meta.url);
function diagnosticStage(info:TestInfo,stage:DiagnosticStage,iteration?:'first'|'second'){
 const previous=diagnosticStages.get(info);if(previous)diagnosticStages.set(info,{...previous,stage,...(iteration?{iteration}:{})});
}
test.afterEach(async({page},info)=>{
 const state=diagnosticStages.get(info);if(!state||!diagnosticEnabled(info)||!['failed','timedOut','interrupted'].includes(info.status??''))return;
 let snapshot=canonicalMoviesBrowserSnapshot(undefined);
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
  const projection=await Promise.race([
   page.evaluate(enums=>{
    // Build a fixed projection locally: no raw slot or DOM crosses this boundary.
    const empty={owner:'unavailable',phase:'unavailable',cause:'none',view:'unavailable',list:'unavailable',visibility:'unavailable',signal:'unavailable',guard:'unavailable',prompt:'unavailable',button:'unavailable',sample:'unavailable'};
    try {
     const slot=(globalThis as unknown as {__moviesOwnerDiagnostic?:unknown}).__moviesOwnerDiagnostic;
     if(!slot||typeof slot!=='object'||Array.isArray(slot)||Object.getPrototypeOf(slot)!==Object.prototype)return empty;
     const gate=Object.getOwnPropertyDescriptors(slot);
     if(Reflect.ownKeys(slot).length!==2||gate.version?.value!==1||!gate.snapshot||!('value' in gate.snapshot))return empty;
     const producer=gate.snapshot.value;
     if(!producer||typeof producer!=='object'||Array.isArray(producer)||Object.getPrototypeOf(producer)!==Object.prototype)return empty;
     const descriptors=Object.getOwnPropertyDescriptors(producer),keys=Object.keys(enums);
     if(Reflect.ownKeys(producer).length!==keys.length||keys.some(key=>!descriptors[key]||!('value' in descriptors[key])||!(enums as Record<string,readonly string[]>)[key].includes(descriptors[key].value)))return empty;
     const buttons=Array.from(document.querySelectorAll('button')).filter(button=>button.textContent?.trim()==='Keep Draft');
     let button='absent';
     if(buttons.length>1)button='multiple';
     else if(buttons.length===1){const element=buttons[0],style=getComputedStyle(element),rect=element.getBoundingClientRect();const visible=style.visibility!=='hidden'&&style.visibility!=='collapse'&&style.display!=='none'&&rect.width>0&&rect.height>0;button=!visible?'hidden':element.disabled||element.getAttribute('aria-disabled')==='true'?'disabled':'visible-enabled';}
     return {...Object.fromEntries(keys.map(key=>[key,descriptors[key].value])),button,sample:'captured'};
    }catch{return empty;}
   },moviesProducerEnums),
   new Promise<undefined>(resolve=>{timer=setTimeout(()=>resolve(undefined),1000);}),
  ]);
  snapshot=canonicalMoviesBrowserSnapshot(projection);
 }catch{/* closed page, failed evaluation or cap expiry is unavailable */}
 finally{if(timer)clearTimeout(timer);}
 // Public TestInfo has no original start time: both deadline observations stay unavailable.
 const receipt={version:1,iteration:state.iteration,stage:state.stage,...snapshot,budgetAtStage:'unavailable',budgetAtFailure:'unavailable'};
 const keys=['iteration','stage','owner','phase','cause','view','list','visibility','signal','guard','prompt','button','budgetAtStage','budgetAtFailure','sample'] as const;
 try{info.errors.push({message:`[movies-diagnostic-v1:${keys.map(key=>receipt[key]).join('|')}${moviesNetworkSuffix(info)}]`});}catch{/* retain original errors unchanged */}
});
type Persona={userId:string;cookie:string;handle:string};
const fixture=JSON.parse(readFileSync(process.env.MOVIES_E2E_FIXTURE_PATH!,'utf8')) as {origin:string;personas:{ownerA:Persona;ownerB:Persona}};
assertFixtureOrigin(fixture);if(fixture.origin!==process.env.PLAYWRIGHT_EXTERNAL_BASE_URL)throw Error('Movie fixture origin mismatch');
const base='/api/explorers/v1',png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64');
async function cookies(context:BrowserContext,owner:Persona){const i=owner.cookie.indexOf('=');await context.addCookies([{name:owner.cookie.slice(0,i),value:owner.cookie.slice(i+1),url:fixture.origin,sameSite:'Lax'}]);}
async function signIn(page:Page,owner=fixture.personas.ownerA){await cookies(page.context(),owner);await page.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===fixture.origin||['data:','blob:'].includes(u.protocol)?r.continue():r.abort();});const me=await page.request.get(`${base}/me`);expect(me.status()).toBe(200);const account=(await me.json()).account;expect(account.id).not.toBe(owner.userId);return account;}
async function command(api:APIRequestContext,method:'post'|'patch'|'put'|'delete',path:string,data:unknown,key=randomUUID()){return api[method](`${base}${path}`,{headers:{Origin:fixture.origin,'Idempotency-Key':key},data});}
async function editable(api:APIRequestContext,kind:'collections'|'recommendations',id:string){const r=await api.get(`${base}/${kind}/${id}/editable`);expect(r.status()).toBe(200);return (await r.json())[kind==='collections'?'collection':'recommendation'];}
async function createList(api:APIRequestContext,title:string){const r=await command(api,'post','/collections',{category:'movies',title,slug:`uat-${randomUUID()}`,visibility:'private',publicationState:'draft'});expect(r.status()).toBe(201);return (await r.json()).collection;}
async function provider(api:APIRequestContext,list:any,id='42',kind='movie'){const e=await command(api,'post','/entities/resolve',{kind:'provider',category:'movies',provider:'tmdb',externalKind:kind,externalId:id});expect(e.status()).toBe(200);const r=await command(api,'post','/recommendations',{category:'movies',collectionId:list.id,expectedCollectionRevision:1,entityId:(await e.json()).entity.id,publicationState:'published'});expect(r.status()).toBe(201);return (await r.json()).recommendation;}
async function copy(api:APIRequestContext,r:any,key=randomUUID()){const response=await command(api,'post',`/recommendations/${r.id}/movie-media/import`,{expectedRevision:r.revision},key);expect(response.status()).toBe(200);return (await response.json()).movieMediaImport;}
async function publish(api:APIRequestContext,id:string,visible=true){const c=await editable(api,'collections',id);expect((await command(api,'patch',`/collections/${id}`,{expectedRevision:c.revision,visibility:visible?'public':'private',publicationState:visible?'published':'draft'})).status()).toBe(200);}
function monitor(page:Page){const bad:string[]=[];page.on('request',r=>{if(/legacy-rest.invalid|localhost:1337|api\.themoviedb\.org|[?&]api_key=/.test(r.url())||/graphql/.test(r.url())&&/MovieLists|MoviesByList|RecommendedMovie|MyAccountForMovies/.test(r.postData()??''))bad.push(r.url());});return bad;}
async function continueUntil(page:Page,label:string,title:string){const target=page.getByText(title,{exact:true});for(let attempt=0;attempt<4&&await target.count()===0;attempt++){const more=page.getByRole('button',{name:label,exact:true});await expect(more.or(target).first()).toBeVisible();if(await target.count())break;try{await more.scrollIntoViewIfNeeded({timeout:2000});await more.click({timeout:2000});}catch(error){if(await target.count())break;if(await more.count()===0)throw error;} }await expect(target).toBeVisible();}
async function ownerForm(page:Page,list:any){await page.goto(`/recommendations/movies/${list.id}/add`);await expect(page.getByPlaceholder('Search "Interstellar", "Breaking Bad"...')).toBeVisible();}

test('owner manual form all fields snapshot repeat edits and archive reload',async({page},info)=>{
 if(diagnosticEnabled(info)){
  diagnosticStages.set(info,{iteration:'none',stage:'setup'});
  await page.addInitScript(()=>{(globalThis as unknown as {__moviesOwnerDiagnostic:unknown}).__moviesOwnerDiagnostic={version:1,snapshot:{owner:'unavailable',phase:'unavailable',cause:'none',view:'unavailable',list:'unavailable',visibility:'unavailable',signal:'unavailable',guard:'unavailable',prompt:'unavailable'}};});
  beginMoviesNetwork(page,info,()=>diagnosticStages.get(info)?.stage??'unavailable');
 }
 try{
 await signIn(page);const bad=monitor(page);await page.goto('/recommendations/movies');await page.getByRole('button',{name:/New list$/}).filter({visible:true}).first().click();
 await page.locator('#wp3a-name').fill(`Manual ${info.project.name}`);await page.locator('#wp3a-description').fill('UAT list description');const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`${base}/collections`);await page.getByRole('dialog',{name:'New list'}).getByRole('button',{name:'Create list',exact:true}).click();const list=(await (await created).json()).collection;
 await page.getByRole('button',{name:/Add movie$/}).filter({visible:true}).first().click();await page.getByRole('button',{name:"Can't find it? Add manually",exact:true}).click();await page.getByPlaceholder('Movie title').first().fill('Manual round-trip');await page.getByPlaceholder('Movie title').nth(1).fill('Original manual');await page.getByPlaceholder('e.g. 2008').fill('2020');await page.getByPlaceholder('e.g. Vince Gilligan').fill('Manual director');await page.getByPlaceholder('e.g. 62').fill('0');await page.getByPlaceholder('Brief description...').fill('Manual overview');await page.locator('.ql-editor').fill('Manual note 😀');await page.locator('input[type=file]').setInputFiles({name:'snapshot.png',mimeType:'image/png',buffer:png});
 const added=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`${base}/recommendations`);await page.getByRole('button',{name:'Save',exact:true}).click();const r=(await (await added).json()).recommendation;await expect(page).toHaveURL(new RegExp(`/recommendations/movies/${list.id}$`));
 let detail=await editable(page.request,'recommendations',r.id);expect(detail.mediaIds).toHaveLength(1);expect(detail.providerMedia).toBeNull();expect(detail.effectiveMovieDetails.runtimeMinutes).toBe(0);expect(detail.note.html.replaceAll('&nbsp;',' ')).toContain('Manual note 😀');
 let editIteration=0;
 for(const note of ['First edit','Second edit']){diagnosticStage(info,'edit-navigation',editIteration++===0?'first':'second');await page.goto(`/recommendations/movies/${list.id}/edit/${r.id}`);diagnosticStage(info,'edit-form');await page.locator('.ql-editor').fill(note);diagnosticStage(info,'save-start');await page.getByRole('button',{name:'Save',exact:true}).click();diagnosticStage(info,'save-returned');await expect(page).toHaveURL(new RegExp(`/recommendations/movies/${list.id}$`));diagnosticStage(info,'list-route-reached');detail=await editable(page.request,'recommendations',r.id);expect(detail.note.html.replaceAll('&nbsp;',' ')).toContain(note);diagnosticStage(info,'saved-note-confirmed');diagnosticStage(info,'keep-draft-start');await page.getByRole('button',{name:'Keep Draft',exact:true}).click();diagnosticStage(info,'keep-draft-returned');}
 diagnosticStage(info,'archive');
 await page.getByRole('button',{name:'More actions for Manual round-trip',exact:true}).click();const archived=page.waitForResponse(res=>res.request().method()==='DELETE'&&new URL(res.url()).pathname===`${base}/recommendations/${r.id}`);await page.getByRole('menuitem',{name:'Remove from list',exact:true}).click();expect((await archived).status()).toBe(200);await page.reload();await expect(page.getByText('No movies yet',{exact:true})).toBeVisible();expect(bad).toEqual([]);await page.screenshot({path:info.outputPath('movies-owner.png'),fullPage:true});
 // This catch is frozen: the seal in scripts/replatform-e2e.test.mjs compares the printed
 // callback body, so removing it changes protected source. It documents the failure
 // boundary and rethrows unaltered.
 // eslint-disable-next-line no-useless-catch
 }catch(error){
  // No public whole-test deadline origin is available at this failure boundary.
  throw error;
 }finally{finishMoviesNetwork(info);}
});

test('canonical both-kind provider search resolves typed facts and copies original cast slots',async({page})=>{
 await signIn(page);const bad=monitor(page);for(const kind of ['movie','tv']){const list=await createList(page.request,`Provider ${kind}`);await ownerForm(page,list);const search=page.getByRole('combobox');await search.fill('fixture');await search.press('Enter');await page.getByRole('option').filter({hasText:kind==='movie'?'Fixture Movie 42':'Fixture Show 42'}).first().click();await expect(page.getByText(kind==='movie'?'123 min':'0 seasons',{exact:true})).toBeVisible();await expect(page.getByText(/^TMDB 8(\.0)?$/)).toBeVisible();await expect(page.getByRole('slider',{name:'Your rating'})).toHaveAttribute('aria-valuenow','0');await page.locator('.ql-editor').fill(`Provider ${kind} note`);const added=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`${base}/recommendations`);await page.getByRole('button',{name:'Save',exact:true}).click();const r=(await (await added).json()).recommendation;await expect(page).toHaveURL(new RegExp(`/recommendations/movies/${list.id}$`));for(let attempt=0;attempt<40&&!(await editable(page.request,'recommendations',r.id)).providerMedia?.poster;attempt++)await page.waitForTimeout(500);const detail=await editable(page.request,'recommendations',r.id);expect(detail.entity.provenance.externalKind).toBe(kind);expect(detail.providerMedia.poster).not.toBeNull();expect(detail.providerMedia.backdrop).not.toBeNull();expect(detail.providerMedia.cast.map((c:any)=>c.slot.ordinal)).toEqual([0,1,2,3,4,5,6,7,8,9]);expect(detail.providerMedia.cast[0].media).toBeNull();expect(detail.providerMedia.cast[9].media).not.toBeNull();expect(detail.effectiveMovieDetails.watchProviders.US.flatrate[0].name).toBe('Fixture Watch');}expect(bad).toEqual([]);
});

test('anonymous category later list complete hero and modal preserve zero fields',async({page,browser},info)=>{
 setMoviesPublicDiagnosticStage(info,'setup');
 const owner=fixture.personas.ownerB,bad=monitor(page);setMoviesPublicDiagnosticStage(info,'category-navigation');
 await page.goto(`/${owner.handle}/movies`);setMoviesPublicDiagnosticStage(info,'category-request');
 const result=await page.request.get(`${base}/profiles/${owner.handle}/recommendations/movies`);setMoviesPublicDiagnosticStage(info,'category-status');
 expect(result.status()).toBe(200);setMoviesPublicDiagnosticStage(info,'category-json');
 const data=await result.json();setMoviesPublicDiagnosticStage(info,'list-count');
 expect(data.movieLists).toHaveLength(12);setMoviesPublicDiagnosticStage(info,'hero-count');
 expect(data.topPicks).toHaveLength(15);setMoviesPublicDiagnosticStage(info,'later-pin');
 expect(data.topPicks.some((r:any)=>r.title==='ownerB seed movie 13-0')).toBe(true);
 const detailPath = `${base}/profiles/${owner.handle}/recommendations/movies/seed-list-0`;
 let detailCursor: string | undefined;
 for (let index = 0; index < 2; index++) {
  const query = { limit: 12, ...(detailCursor ? { cursor: detailCursor } : {}) };
  const detail = await page.request.get(detailPath, { params: query });
  expect(detail.status()).toBe(200);
  detailCursor = (await detail.json()).movieLists[0].recommended_movies_next_cursor;
  expect(typeof detailCursor).toBe('string');
 }
 const later = await Promise.all(Array.from({ length: 8 }, () =>
  page.request.get(detailPath, { params: { limit: 12, cursor: detailCursor! } }),
 ));
 expect(later.map(response => response.status())).toEqual(Array(8).fill(200));
 for (const response of later) {
  expect((await response.json()).movieLists[0].recommended_movies).toHaveLength(6);
 }
 setMoviesPublicDiagnosticStage(info,'list-navigation');
 await page.goto(`/${owner.handle}/movies/seed-list-0`);setMoviesPublicDiagnosticStage(info,'list-continuation');
 await continueUntil(page,'Load more movies','ownerB seed movie 0-29');setMoviesPublicDiagnosticStage(info,'modal-open');
 await page.getByText('ownerB seed movie 0-29',{exact:true}).click();setMoviesPublicDiagnosticStage(info,'modal-note');
 await expect(page.getByText('Seed rich note 😀')).toBeVisible();setMoviesPublicDiagnosticStage(info,'modal-zero');
 await expect(page.getByText('0m',{exact:true})).toBeVisible();setMoviesPublicDiagnosticStage(info,'modal-close');
 await page.keyboard.press('Escape');setMoviesPublicDiagnosticStage(info,'later-list-navigation');
 await page.goto(`/${owner.handle}/movies/seed-list-13`);setMoviesPublicDiagnosticStage(info,'later-list-visible');
 await expect(page.getByText('ownerB seed movie 13-0',{exact:true})).toBeVisible();setMoviesPublicDiagnosticStage(info,'page-legacy-check');
 expect(bad).toEqual([]);
 setMoviesPublicDiagnosticStage(info,'contexts-create');
 const contexts=[await browser.newContext(),await browser.newContext()];let publicBodyCompleted=false;
 try{setMoviesPublicDiagnosticStage(info,'pages-create');
 const left=await contexts[0].newPage(),right=await contexts[1].newPage();setMoviesPublicDiagnosticStage(info,'contexts-monitor');
 const leftBad=monitor(left),rightBad=monitor(right);setMoviesPublicDiagnosticStage(info,'dual-navigation');
 await Promise.all([left.goto(`/${owner.handle}/movies`),right.goto(`/${owner.handle}/movies`)]);setMoviesPublicDiagnosticStage(info,'left-visible');
 await expect(left.getByText('ownerB seed movie 0-0',{exact:true}).filter({visible:true}).first()).toBeVisible();setMoviesPublicDiagnosticStage(info,'right-visible');
 await expect(right.getByText('ownerB seed movie 0-0',{exact:true}).filter({visible:true}).first()).toBeVisible();setMoviesPublicDiagnosticStage(info,'left-cookie-empty');
 expect(await contexts[0].cookies()).toEqual([]);setMoviesPublicDiagnosticStage(info,'right-cookie-empty');
 expect(await contexts[1].cookies()).toEqual([]);
 const other=fixture.personas.ownerA;setMoviesPublicDiagnosticStage(info,'switch-other');
 await left.evaluate(path=>{history.pushState(null,'',path);dispatchEvent(new PopStateEvent('popstate'));},`/${other.handle}/movies`);setMoviesPublicDiagnosticStage(info,'other-visible');
 await expect(left.getByText('ownerA seed movie 0-0',{exact:true}).filter({visible:true}).first()).toBeVisible();setMoviesPublicDiagnosticStage(info,'prior-owner-absent');
 await expect(left.getByText('ownerB seed movie 0-0',{exact:true})).toHaveCount(0);setMoviesPublicDiagnosticStage(info,'right-still-visible');
 await expect(right.getByText('ownerB seed movie 0-0',{exact:true}).filter({visible:true}).first()).toBeVisible();
 setMoviesPublicDiagnosticStage(info,'switch-back');
 await left.evaluate(path=>{history.pushState(null,'',path);dispatchEvent(new PopStateEvent('popstate'));},`/${owner.handle}/movies`);setMoviesPublicDiagnosticStage(info,'restored-visible');
 await expect(left.getByText('ownerB seed movie 0-0',{exact:true}).filter({visible:true}).first()).toBeVisible();setMoviesPublicDiagnosticStage(info,'other-owner-absent');
 await expect(left.getByText('ownerA seed movie 0-0',{exact:true})).toHaveCount(0);setMoviesPublicDiagnosticStage(info,'left-legacy-check');
 expect(leftBad).toEqual([]);setMoviesPublicDiagnosticStage(info,'right-legacy-check');
 expect(rightBad).toEqual([]);
 publicBodyCompleted=true;
 }finally{if(publicBodyCompleted)setMoviesPublicDiagnosticStage(info,"contexts-close");
 await Promise.all(contexts.map(c=>c.close()));}
 setMoviesPublicDiagnosticStage(info,'screenshot');
 await page.screenshot({path:info.outputPath('movies-public.png'),fullPage:true});
});

test('global TMDB taxonomy and signed genre continuation include later list memberships',async({page})=>{
 await signIn(page);const genres=await page.request.get(`${base}/catalog/movie-genres`);expect(genres.status()).toBe(200);const owner=fixture.personas.ownerB;await page.goto(`/${owner.handle}/movies/genre/action`);await continueUntil(page,'Load more Movies','ownerB seed movie 0-29');await page.goto(`/${owner.handle}/movies/genre/drama`);await expect(page.getByText('ownerB seed movie 13-0',{exact:true})).toBeVisible();await expect(page.getByText('No movies found in this genre.')).toHaveCount(0);
});

test('optional provider image failures and immutable replay remain separate from manual snapshots',async({page})=>{
 await signIn(page);for(const id of ['42','43','44']){const list=await createList(page.request,`Copies ${id}`),r=await provider(page.request,list,id),key=randomUUID(),result=await copy(page.request,r,key);expect(result.slots.find((s:any)=>s.slot.kind==='poster').status).toBe(id==='44'?'unavailable':'copied');expect(result.slots.find((s:any)=>s.slot.kind==='cast'&&s.slot.ordinal===1).status).toBe(id==='42'?'copied':'unavailable');expect(await copy(page.request,r,key)).toEqual(result);const detail=await editable(page.request,'recommendations',r.id);expect(detail.mediaIds).toHaveLength(0);await page.goto(`/recommendations/movies/${list.id}`);await expect(page.getByText(`Fixture Movie ${id}`,{exact:true})).toBeVisible();}
});

test('real copied bytes respect fresh list privacy on GET HEAD and conditional reads',async({page,browser})=>{
 await signIn(page);const owner=fixture.personas.ownerA,list=await createList(page.request,'Privacy'),r=await provider(page.request,list),result=await copy(page.request,r),media=result.slots.find((s:any)=>s.slot.kind==='poster').media;await publish(page.request,list.id);const anon=await browser.newContext({baseURL:fixture.origin});try{expect((await anon.request.get(media.url)).status()).toBe(200);await publish(page.request,list.id,false);for(const method of ['get','head'] as const)expect((await anon.request[method](media.url,{headers:{Range:'bytes=0-10','If-None-Match':'"warm"'}})).status()).toBe(404);await publish(page.request,list.id);expect((await anon.request.get(media.url)).status()).toBe(200);await page.goto(`/${owner.handle}/movies/${list.slug}`);await expect(page.getByText('Fixture Movie 42',{exact:true})).toBeVisible();}finally{await anon.close();}
});

test('foreign owner denial and original edit observation preserve an unsaved stale draft',async({page,browser})=>{
 await signIn(page);const list=await createList(page.request,'Stale'),r=await provider(page.request,list),other=await browser.newContext({baseURL:fixture.origin});await cookies(other,fixture.personas.ownerB);try{expect((await other.request.get(`${base}/recommendations/${r.id}/editable`)).status()).toBe(404);expect((await command(other.request,'patch',`/recommendations/${r.id}`,{expectedRevision:r.revision,userRating:1})).status()).toBe(404);await page.goto(`/recommendations/movies/${list.id}/edit/${r.id}`);await page.locator('.ql-editor').fill('Unsaved stale Movie draft');const observation=await editable(page.request,'recommendations',r.id);expect((await command(page.request,'patch',`/recommendations/${r.id}`,{expectedRevision:observation.revision,userRating:7})).status()).toBe(200);const conflict=page.waitForResponse(res=>res.request().method()==='PATCH'&&new URL(res.url()).pathname===`${base}/recommendations/${r.id}`);await page.getByRole('button',{name:'Save',exact:true}).click();expect((await conflict).status()).toBe(409);await expect(page.locator('.ql-editor')).toContainText('Unsaved stale Movie draft');}finally{await other.close();}
});

test('category-wide fifteen pins reject a sixteenth and retained manager keeps staged selection',async({page},info)=>{
beginMoviesPinDiagnostic(page, info);
try {
setMoviesPinDiagnosticStage(info, "setup");
await signIn(page,fixture.personas.ownerB);
const response=await page.request.get(`${base}/categories/movies/top-picks?limit=100`);
expect(response.status()).toBe(200);
const original=await response.json();
expect(original.items).toHaveLength(15);
const memberships=await page.request.get(`${base}/categories/movies/memberships?limit=100`);
expect(memberships.status()).toBe(200);
const extra=(await memberships.json()).items.find((m:any)=>!original.items.some((p:any)=>p.recommendationId===m.recommendationId));
expect(extra).toBeTruthy();
setMoviesPinDiagnosticStage(info, "overflow-check");
const overflow=await command(page.request,'put','/categories/movies/top-picks',{expectedCategoryRevision:original.snapshot,expectedPinRevision:original.pinRevision,orderedPins:[...original.items.map((p:any)=>({recommendationId:p.recommendationId,collectionId:p.collectionId})),{recommendationId:extra.recommendationId,collectionId:extra.collectionId}]});
expect(overflow.status()).toBe(422);
setMoviesPinDiagnosticStage(info, "navigation");
await page.goto('/recommendations/movies');
setMoviesPinDiagnosticStage(info, "manager-open");
await page.getByRole('button').filter({hasText:'Manage Top Picks'}).filter({visible:true}).first().click();
const manager=page.getByRole('dialog',{name:'Manage Top Picks'});
setMoviesPinDiagnosticStage(info, "manager-visible");
await expect(page.getByRole('button',{name:'Save Top Picks',exact:true})).toBeVisible();
setMoviesPinDiagnosticStage(info, "unpin-click");
await manager.getByRole('button',{name:'Unpin ownerB seed movie 0-0',exact:true}).click();
await expect(manager.getByText('14 of 15 pinned',{exact:true})).toBeVisible();
setMoviesPinDiagnosticStage(info, "persisted-fifteen-check");
expect((await (await page.request.get(`${base}/categories/movies/top-picks?limit=100`)).json()).items).toHaveLength(15);
setMoviesPinDiagnosticStage(info, "reorder-waiter-register");
let pinWrites=0;const countPinWrites=(r:import('@playwright/test').Request)=>void(new URL(r.url()).pathname.startsWith(`${base}/categories/movies/top-picks`)&&r.method()!=='GET'&&pinWrites++);page.on('request',countPinWrites);
const moveDown=manager.getByRole('button',{name:/^Move .* down$/}).first();const movedTitle=(await moveDown.getAttribute('aria-label'))!.replace(/^Move (.*) down$/,'$1');
setMoviesPinDiagnosticStage(info, "reorder-click");
await moveDown.click();
setMoviesPinDiagnosticStage(info, "reorder-response");
await expect(manager.getByRole('button',{name:`Move ${movedTitle} up`,exact:true})).toBeEnabled();
freezeMoviesPinDiagnostic(info);
expect(pinWrites).toBe(0);page.off('request',countPinWrites);
setMoviesPinDiagnosticStage(info, "persisted-fifteen-after-order");
expect((await (await page.request.get(`${base}/categories/movies/top-picks?limit=100`)).json()).items.map((p:any)=>p.recommendationId)).toEqual(original.items.map((p:any)=>p.recommendationId));
setMoviesPinDiagnosticStage(info, "save-click");
await page.getByRole('button',{name:'Save Top Picks',exact:true}).click();
setMoviesPinDiagnosticStage(info, "persisted-fourteen");
await expect.poll(async()=>((await (await page.request.get(`${base}/categories/movies/top-picks?limit=100`)).json()).items.length)).toBe(14);
setMoviesPinDiagnosticStage(info, "restore");
const current=await (await page.request.get(`${base}/categories/movies/top-picks?limit=100`)).json();
expect((await command(page.request,'put','/categories/movies/top-picks',{expectedCategoryRevision:current.snapshot,expectedPinRevision:current.pinRevision,orderedPins:original.items.map((p:any)=>({recommendationId:p.recommendationId,collectionId:p.collectionId}))})).status()).toBe(200);
} finally { finalizeMoviesPinDiagnostic(info); }
});

test('delayed real canonical search continuation cannot append after query replacement',async({page})=>{
 await signIn(page);const list=await createList(page.request,'Continuation');await ownerForm(page,list);const input=page.getByPlaceholder('Search "Interstellar", "Breaking Bad"...');await input.fill('continuation');await expect(page.getByRole('option').first()).toBeVisible();const replaced=page.waitForResponse(r=>new URL(r.url()).pathname===`${base}/catalog/movies`&&new URL(r.url()).searchParams.get('query')==='fixture');await input.fill('fixture');expect((await replaced).status()).toBe(200);await expect(page.getByRole('option').filter({hasText:'Fixture Movie 42'}).first()).toBeVisible();await page.waitForTimeout(1800);await expect(page.getByRole('option').filter({hasText:'Fixture Movie 124'})).toHaveCount(0);await expect(page.getByRole('alert')).toHaveCount(0);
});

test('manual television zero season is typed and does not acquire provider authority',async({page})=>{
 await signIn(page);const list=await createList(page.request,'Manual TV');await ownerForm(page,list);await page.getByRole('button',{name:"Can't find it? Add manually",exact:true}).click();await page.getByLabel('Type').selectOption('tv');await page.getByPlaceholder('Movie title').first().fill('Manual zero seasons');await page.getByPlaceholder('e.g. 5').fill('0');const added=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`${base}/recommendations`);await page.getByRole('button',{name:'Save',exact:true}).click();const r=(await (await added).json()).recommendation;await expect(page).toHaveURL(new RegExp(`/recommendations/movies/${list.id}$`));const detail=await editable(page.request,'recommendations',r.id);expect(detail.effectiveMovieDetails.mediaType).toBe('tv');expect(detail.effectiveMovieDetails.seasonCount).toBe(0);expect(detail.entity.provenance).toBeNull();expect(detail.providerMedia).toBeNull();
});

test('provider source replacement retires old copied assets while retaining a uploaded snapshot',async({page})=>{
 await signIn(page);const list=await createList(page.request,'Replace source'),r=await provider(page.request,list),copied=await copy(page.request,r);const upload=await page.request.post(`${base}/media`,{headers:{Origin:fixture.origin,'Content-Type':'image/png','X-Media-Purpose':'recommendation','X-File-Name':'retained.png'},data:png});expect(upload.status()).toBe(201);const snapshot=(await upload.json()).media,observed=await editable(page.request,'recommendations',r.id);expect((await command(page.request,'patch',`/recommendations/${r.id}`,{expectedRevision:observed.revision,mediaIds:[snapshot.id]})).status()).toBe(200);const fresh=await editable(page.request,'recommendations',r.id);const resolved=await command(page.request,'post','/entities/resolve',{kind:'provider',category:'movies',provider:'tmdb',externalKind:'tv',externalId:'42'});expect(resolved.status()).toBe(200);const replacement=await command(page.request,'post',`/recommendations/${r.id}/entity`,{expectedRevision:fresh.revision,entityId:(await resolved.json()).entity.id});expect(replacement.status()).toBe(200);const detail=await editable(page.request,'recommendations',r.id);expect(detail.providerMedia.source.externalKind).toBe('tv');expect(detail.providerMedia.poster).toBeNull();expect(detail.providerMedia.backdrop).toBeNull();expect(detail.providerMedia.cast.every((c:any)=>c.media===null)).toBe(true);expect(detail.entity.provenance.externalKind).toBe('tv');expect(detail.mediaIds).toEqual([snapshot.id]);expect((await page.request.get(snapshot.url)).status()).toBe(200);for(const slot of copied.slots.filter((s:any)=>s.status==='copied'))expect((await page.request.get(slot.media.url)).status()).toBe(404);await page.goto(`/recommendations/movies/${list.id}`);await expect(page.getByText('Fixture Show 42',{exact:true})).toBeVisible();
});

test('public signed continuations deny malformed cross-scope and changed-limit tokens',async({page})=>{
 const owner=fixture.personas.ownerB,path=`${base}/profiles/${owner.handle}/recommendations/movies/genres/action`,first=await page.request.get(path+'?limit=24');expect(first.status()).toBe(200);const data=await first.json();expect(data.nextCursor).toBeTruthy();for(const suffix of ['?limit=12&cursor='+encodeURIComponent(data.nextCursor),'?limit=24&cursor=bad'])expect((await page.request.get(path+suffix)).status()).toBe(400);expect((await page.request.get(path.replace('/genres/action','/genres/drama')+'?limit=24&cursor='+encodeURIComponent(data.nextCursor))).status()).toBe(400);await page.goto(`/${owner.handle}/movies/genre/action`);await expect(page.getByText('ownerB seed movie 0-0',{exact:true})).toBeVisible();
});

// eslint-disable-next-line no-empty-pattern -- the empty fixture pattern is frozen: root scripts/ seal tests assert this spec's exact source text, so `_` breaks them.
test.afterEach(({}, info) => { captureMoviesPinDiagnostic(info); });
