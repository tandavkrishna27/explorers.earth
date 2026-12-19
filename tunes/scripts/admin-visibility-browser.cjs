// Production React hooks against intercepted synthetic HTTP. The browser has
// no live login, no external API, no service worker and no persisted session.
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const web = resolve(__dirname, '../../explorers-earth');
const { chromium } = createRequire(resolve(web, 'package.json'))('@playwright/test');
const { build } = require('esbuild');
const assert = require('node:assert/strict');
const origin = 'http://guest-fixture.test';
(async () => {
 const source = `
 import { createRoot } from 'react-dom/client';
 import { BrowserRouter, Route, Routes, Link, useLocation } from 'react-router-dom';
 import { PublicAccountIdentityProvider, usePublicAccountIdentity } from './PublicAccountIdentityProvider';
 import { usePublicProfileShell } from './usePublicProfileShell';
 import { usePublicRecommendationCategory } from './usePublicRecommendationCategory';
 function Apps() {
   const profile = usePublicProfileShell('riverclub');
   const data = usePublicRecommendationCategory('riverclub', 'apps', true);
   return <main><h1>{profile.data?.display}</h1><Link to="/riverclub/profile">Profile</Link>
     <ul>{data.data?.appLists?.map(row=><li key={row.documentId}>{row.documentId}</li>)}</ul>
     {data.hasMore && <button onClick={()=>data.loadMore()}>More</button>}
     {data.error && <p>Unavailable</p>}</main>;
 }
 function Gate() {
   const identity = usePublicAccountIdentity();
   const {pathname}=useLocation();
   if (identity.status!=='ready') return <h2>{identity.status}</h2>;
   if (pathname.endsWith('/profile')) return <p>Profile only</p>;
   return <Apps/>;
 }
 createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
   <Route path="/:username/*" element={<PublicAccountIdentityProvider><Gate/></PublicAccountIdentityProvider>}/>
 </Routes></BrowserRouter>);
 `;
 const bundle=await build({stdin:{contents:source,loader:'tsx',resolveDir:resolve(web,'src/features/PublicHome/api')},write:false,bundle:true,platform:'browser',jsx:'automatic',define:{'import.meta.env':JSON.stringify({VITE_PUBLIC_PROFILE_GATEWAY_URL:origin}),'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 const evidence={browser:browser.version(),utc:new Date().toISOString(),checks:[]};
 try{
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  await page.clock.install();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let revision='a', deny=false, offline=false, first=0, reads=0, etags=0;
  let release;
  const stalled = new Promise(resolve=>{release=resolve;});
  const requests=[];
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin){errors.push('unexpected origin');return route.abort();}
   if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>'});
   if(url.pathname==='/bundle.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
   if(!url.pathname.startsWith('/api/explorers/v1/profiles/riverclub'))return route.abort();
   const isCategory=url.pathname.endsWith('/apps');
   requests.push(url.pathname+url.search);
   if(offline)return route.abort('internetdisconnected');
   if(deny)return route.fulfill({status:404,json:{}});
   if(url.searchParams.has('cursor')){
     if(revision==='c') return route.fulfill({headers:{'X-Explorers-Revision':revision.repeat(64)},json:{appLists:Array.from({length:12},(_,i)=>({documentId:'later-'+i}))}});
     await stalled;
     return route.fulfill({headers:{'X-Explorers-Revision':revision.repeat(64)},json:{appLists:[{documentId:'stale-second'}]}});
   }
   if(isCategory)first++;else reads++;
   const etag='"'+(isCategory?'apps-'+revision:'profile')+'"';
   const headers={etag,'Cache-Control':'no-store',...(isCategory?{'X-Explorers-Revision':revision.repeat(64)}:{})};
   if(route.request().headers()['if-none-match']===etag){etags++;return route.fulfill({status:304,headers});}
   const json=isCategory?{appLists:Array.from({length:revision==='a'||revision==='c'?12:1},(_,i)=>({documentId:revision==='a'?'visible-'+i:revision==='c'?'expanded-'+i:'fresh-list'}))}:{username:'riverclub',display:'River Club'};
   return route.fulfill({headers,json});
  });
  await page.goto(origin+'/riverclub/apps');
  await page.getByText('visible-11',{exact:true}).waitFor();
  assert.deepEqual([reads,first],[1,1]);
  evidence.checks.push('initial shell and category each read once');
  await page.evaluate(()=>{window.accidental=[]; new MutationObserver(()=>{if(document.body.innerText.includes('stale-second'))window.accidental.push('merged stale second page')}).observe(document.body,{childList:true,subtree:true})});
  await Promise.all([page.waitForRequest(request=>request.url().includes('cursor=o12')),page.getByRole('button',{name:'More'}).click()]);
  assert(requests.some(p=>p.includes('cursor=o12')));
  revision='b';release();
  await page.getByText('fresh-list').waitFor();
  assert.equal(await page.locator('li').count(),1);
  assert.deepEqual(await page.evaluate(()=>window.accidental),[]);
  evidence.checks.push('revision changed while offset page two was delayed, page one restarted and the old page was never attached');
  const refocus=()=>page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));});
  await refocus();
  await page.getByText('fresh-list').waitFor();
  assert.deepEqual([reads,first,etags],[2,3,2]);
  evidence.checks.push('one conditional shell and one conditional category read on focus');
  await page.getByRole('link',{name:'Profile'}).click();
  await page.getByText('Profile only').waitFor();
  deny=true;
  await page.goBack();
  await page.getByText('terminal-error').waitFor();
  assert.equal(await page.locator('li,h1').count(),0);
  evidence.checks.push('browser Back with a denied profile removes identity and rows');
  deny=false;await refocus();
  await page.getByText('fresh-list').waitFor();
  offline=true;await refocus();
  await page.getByText('terminal-error').waitFor();
  assert.equal(await page.locator('li,h1').count(),0);
  assert.deepEqual(errors,[]);
  evidence.checks.push('offline return with a warm page fails closed');
  offline=false;revision='c';await refocus();
  await page.getByText('expanded-11',{exact:true}).waitFor();
  await page.getByRole('button',{name:'More'}).click();
  await page.getByText('later-11',{exact:true}).waitFor();
  assert.equal(await page.locator('li').count(),24);
  await page.evaluate(()=>{document.querySelector('ul').style.cssText='max-height:70px;overflow-y:auto';document.querySelector('ul').scrollTop=150;});
  const check=page.waitForResponse(response=>response.url().endsWith('/recommendations/apps')&&response.status()===304);
  await page.clock.fastForward(61000);
  await check;
  assert.equal(await page.locator('li').count(),24);
  assert.equal(await page.locator('ul').evaluate(element=>element.scrollTop),150);
  evidence.checks.push('timer rechecked page one, unchanged revision preserved all 24 rows and scroll position');
  revision='d';await page.clock.fastForward(61000);
  await page.getByText('fresh-list').waitFor();
  assert.equal(await page.locator('li').count(),1);
  assert.deepEqual(errors,[]);
  evidence.checks.push('changed revision on an already expanded page replaced every retained card at the next timer');
  evidence.pageErrors=errors;
  evidence.requests=requests.length;
  console.log(JSON.stringify(evidence,null,2));
 } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1;});
