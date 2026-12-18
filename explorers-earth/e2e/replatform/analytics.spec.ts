import {assertFixtureOrigin,publicReadBudgetDelayMs} from './proxy-fixture-authority.mjs';
import {readFileSync} from 'node:fs';
import {test,expect,request,type Page} from '@playwright/test';
const fixture=JSON.parse(readFileSync(process.env.ANALYTICS_E2E_FIXTURE_PATH??process.env.BOOKS_E2E_FIXTURE_PATH!,'utf8'));
assertFixtureOrigin(fixture);
if(fixture.origin!==process.env.PLAYWRIGHT_EXTERNAL_BASE_URL)throw new Error('Analytics fixture origin mismatch');
const endpoint='/api/explorers/analytics/events';
test.beforeAll(async()=>{
 if(!fixture.proxyAuthority)return;
 const client=await request.newContext({baseURL:fixture.origin,ignoreHTTPSErrors:true});
 try{
  let response=await client.get(`/api/explorers/v1/profiles/${fixture.personas.ownerB.handle}`);
  expect([200,429]).toContain(response.status());
  const delay=publicReadBudgetDelayMs(response.headers().ratelimit);
  if(delay){await new Promise(resolve=>setTimeout(resolve,delay));response=await client.get(`/api/explorers/v1/profiles/${fixture.personas.ownerB.handle}`);}
  expect(response.status()).toBe(200);expect(publicReadBudgetDelayMs(response.headers().ratelimit)).toBe(0);
 }finally{await client.dispose();}
});
async function oracle(page:Page){const r=await page.request.get('/api/__analytics-observer',{headers:{Authorization:`Bearer ${fixture.observerToken}`}});expect(r.status()).toBe(200);return r.json();}
async function setup(page:Page,consent:boolean){await page.addInitScript(value=>{if(localStorage.getItem('explorers-cookie-consent')===null)localStorage.setItem('explorers-cookie-consent',JSON.stringify({analytics:value}));},consent);await page.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===fixture.origin||['data:','blob:'].includes(u.protocol)?route.continue():route.abort();});}
async function owner(page:Page){const p=fixture.personas.ownerB;const i=p.cookie.indexOf('=');await page.context().addCookies([{name:p.cookie.slice(0,i),value:p.cookie.slice(i+1),url:fixture.origin,sameSite:'Lax'}]);return p;}
test('no consent still records one anonymous event and the owner records none',async({page})=>{
 const before=await oracle(page);await setup(page,false);await page.goto(`/${fixture.personas.ownerB.handle}/books`);await expect(page.getByRole('heading',{name:'ownerB seed book 0-0',exact:true})).toBeVisible();await expect.poll(async()=>(await oracle(page)).events.length).toBe(before.events.length+1);
 const anonymous=await oracle(page);expect(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('analytics_')||k.startsWith('explorers-first-touch')).length)).toBe(0);
 await owner(page);await page.evaluate(()=>localStorage.setItem('explorers-cookie-consent',JSON.stringify({analytics:true})));await page.goto(`/${fixture.personas.ownerB.handle}/books`);await expect(page.getByRole('heading',{name:'ownerB seed book 0-0',exact:true})).toBeVisible();await page.waitForTimeout(350);expect((await oracle(page)).events.length).toBe(anonymous.events.length);
});
test('profile Books list subject and card events persist issued targets',async({page})=>{
 await setup(page,true);const p=fixture.personas.ownerB;const bodies:any[]=[];page.on('request',r=>{if(new URL(r.url()).pathname===endpoint&&r.method()==='POST')bodies.push(r.postDataJSON());});
 for(const path of [`/${p.handle}`,`/${p.handle}/books`,`/${p.handle}/books/seed-list-0`,`/${p.handle}/books/subject/later-subject`]){const before=(await oracle(page)).events.length;await page.goto(path);await expect.poll(async()=>(await oracle(page)).events.length).toBeGreaterThan(before);}
 await page.getByText('ownerB seed book 0-29',{exact:true}).click();await expect.poll(()=>bodies.some(b=>b.event.type==='click'&&b.recommendationId)).toBe(true);
 await expect.poll(async()=>{const state=await oracle(page);return bodies.every(b=>state.events.some((r:any)=>r.client_event_id===b.eventId));}).toBe(true);
 const ownerAccountResponse = await page.request.get('/api/explorers/v1/me', { headers: { Cookie: p.cookie } });
 expect(ownerAccountResponse.status()).toBe(200);
 const { account } = await ownerAccountResponse.json();
 const state = await oracle(page);
 for (const body of bodies) {
  expect(body.accountId).toBe(p.handle);
  const rows = state.events.filter((row: any) => row.client_event_id === body.eventId);
  expect(rows).toHaveLength(1);
  expect(rows[0].account_id).toBe(account.id);
  expect(rows[0].canonical_path).toBe(body.event.canonicalPath);
  if (body.locationId) expect(rows[0].collection_id).toBe(body.locationId);
  if (body.recommendationId) expect(rows[0].recommendation_id).toBe(body.recommendationId);
 }
});
test('committed lost acknowledgement replays identical bytes to one event',async({page})=>{
 await setup(page,true);page.on('response',response=>{const path=new URL(response.url()).pathname;if(path.startsWith('/api/explorers/'))test.info().annotations.push({type:'lost-ack-response',description:JSON.stringify({project:test.info().project.name,family:path.includes('/profiles/')?'profiles':path.includes('/public/')?'public-content':'other',status:response.status()})});});const bodies:string[]=[];await page.route(`**${endpoint}`,async route=>{bodies.push(route.request().postData()!);test.info().annotations.push({type:'lost-ack-attempt',description:JSON.stringify({project:test.info().project.name,attempt:bodies.length,sameBytes:bodies[0]===bodies[bodies.length-1]})});if(bodies.length===1){const response=await route.fetch();test.info().annotations.push({type:'lost-ack-commit',description:JSON.stringify({project:test.info().project.name,status:response.status()})});expect(response.status()).toBe(201);await route.abort('failed');}else await route.continue();});
 test.info().annotations.push({type:'lost-ack-phase',description:JSON.stringify({project:test.info().project.name,phase:'before-goto'})});await page.goto(`/${fixture.personas.ownerB.handle}/books`);test.info().annotations.push({type:'lost-ack-phase',description:JSON.stringify({project:test.info().project.name,phase:'after-goto'})});const state=await page.evaluate(()=>{let consent=false,authenticated=false;try{consent=JSON.parse(localStorage.getItem('explorers-cookie-consent')||'null')?.analytics===true;authenticated=JSON.parse(localStorage.getItem('auth-storage')||'null')?.state?.isAuthenticated===true;}catch{/* Malformed browser storage is tolerated only for this diagnostic; delivery assertions below still apply. */}return {consent,authenticated,dedupKeys:Object.keys(sessionStorage).filter(k=>k.startsWith('analytics_')).length};});test.info().annotations.push({type:'lost-ack-state',description:JSON.stringify({project:test.info().project.name,...state})});await expect.poll(()=>bodies.length).toBe(2);expect(bodies[1]).toBe(bodies[0]);const id=JSON.parse(bodies[0]).eventId;await expect.poll(async()=>(await oracle(page)).events.filter((r:any)=>r.client_event_id===id).length).toBe(1);expect((await oracle(page)).receipts.filter((r:any)=>r.client_event_id===id)).toHaveLength(1);
});
test('withdrawn cookie consent does not stop the anonymous retry or duplicate it',async({page})=>{
 await setup(page,true);let attempts=0;let id='';await page.route(`**${endpoint}`,async route=>{attempts++;if(attempts>1)return route.continue();id=route.request().postDataJSON().eventId;const response=await route.fetch();expect(response.status()).toBe(201);await page.evaluate(()=>{localStorage.setItem('explorers-cookie-consent',JSON.stringify({analytics:false}));window.dispatchEvent(new Event('explorers:analytics-consent-changed'));});await route.abort('failed');});
 await page.goto(`/${fixture.personas.ownerB.handle}/books`);await expect.poll(()=>attempts).toBe(2);await page.waitForTimeout(1500);expect(attempts).toBe(2);expect((await oracle(page)).events.filter((r:any)=>r.client_event_id===id)).toHaveLength(1);
});
test('live privacy denies exact replay and Actor summary stays account scoped',async({page})=>{
 await setup(page,true);let body:any;page.on('request',r=>{if(new URL(r.url()).pathname===endpoint)body=r.postDataJSON();});await page.goto(`/${fixture.personas.ownerB.handle}/books`);await expect.poll(()=>body?.eventId).toBeTruthy();await expect.poll(async()=>(await oracle(page)).events.some((r:any)=>r.client_event_id===body.eventId)).toBe(true);
 const credentials={Cookie:fixture.personas.ownerB.cookie,Origin:fixture.origin};const me=await page.request.get('/api/explorers/v1/me',{headers:credentials});expect(me.status()).toBe(200);const account=(await me.json()).account;
 expect(body.accountId).toBe(fixture.personas.ownerB.handle);
 const eventRow = (await oracle(page)).events.find((row: any) => row.client_event_id === body.eventId);
 expect(eventRow?.account_id).toBe(account.id);
 const query=new URLSearchParams({from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+60000).toISOString(),category:'books'});const summary=await page.request.get(`/api/explorers/analytics/summary?${query}`,{headers:credentials});expect(summary.status()).toBe(200);const stored=(await oracle(page)).events.filter((r:any)=>r.account_id===account.id&&r.category==='books');const totals=(await summary.json()).totals;expect(totals.views).toBe(stored.filter((r:any)=>r.event_type==='view').length);expect(totals.clicks).toBe(stored.filter((r:any)=>r.event_type==='click').length);
 const outsider=await page.request.get(`/api/explorers/analytics/summary?${query}`,{headers:{Cookie:fixture.personas.ownerA.cookie}});expect(outsider.status()).toBe(200);expect((await outsider.json()).totals).toEqual({views:0,clicks:0,interactions:0});
 const before=await oracle(page);const categories=account.categories.map((c:any)=>({...c,...(c.category==='books'?{isPublic:false}:{})}));const hide=await page.request.patch('/api/explorers/v1/account',{headers:{...credentials,'Idempotency-Key':crypto.randomUUID()},data:{expectedRevision:account.revision,categories}});expect(hide.status()).toBe(200);
 const replay=await page.request.post(endpoint,{headers:{Origin:fixture.origin},data:body});expect(replay.status()).toBe(404);expect((await oracle(page)).events.length).toBe(before.events.length);expect((await oracle(page)).receipts.length).toBe(before.receipts.length);
 const now=(await (await page.request.get('/api/explorers/v1/me',{headers:credentials})).json()).account;expect((await page.request.patch('/api/explorers/v1/account',{headers:{...credentials,'Idempotency-Key':crypto.randomUUID()},data:{expectedRevision:now.revision,categories:account.categories}})).status()).toBe(200);
});
