import { test as playwright, expect, type APIRequestContext, type BrowserContext, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { assertCleanState, descriptor } from './descriptor';

export {expect};
const run = descriptor();
export const origin = run.origin;
export const base = '/api/explorers/v1';
export function command(request:APIRequestContext, method:'post'|'put'|'patch'|'delete', path:string, data:unknown, key:string=randomUUID()) {
  if (!path.startsWith('/') || !new URL(base+path,origin).pathname.startsWith(base+'/')) throw Error('Invalid command path');
  return request[method](base+path, {headers:{ Origin:origin,'Idempotency-Key':key },data,maxRedirects:0});
}

type Account = { userId:string; accountId:string; handle:string };
type Role = 'owner'|'other'|'guest';
type Accounts = Record<Exclude<Role,'guest'>,Account & {cookie:string}>;
type CaseSnapshot = {
  savedHtml:string|null; revision:string; curatedTermId:string|null;
  sections:{id:string;collection_id:string;title:string;display_order:number;blocks:{items:unknown[];[key:string]:unknown}}[];
};

async function observe(action:string, title:string, project:string) {
  const response=await fetch(run.control,{
    method:'POST',redirect:'error',headers:{'x-phase1-control':run.secret,'content-type':'application/json'},
    body:JSON.stringify({runId:run.runId,action,title,project}),signal:AbortSignal.timeout(25_000)
  });
  if (!response.ok) throw Error('Fixture '+action+' rejected ('+response.status+')');
  return response.json();
}

export const test=playwright.extend<{
  accounts:Accounts; owner:Account; session:(role:Role)=>Promise<BrowserContext>;
  snapshot:(id:string,variant:string)=>Promise<CaseSnapshot>;
}>({
  accounts:[async ({},use,info)=>{
    const accounts=await observe('prepare',info.title,info.project.name);
    try { await use(accounts); }
    finally { await observe('release',info.title,info.project.name); }
  },{auto:true}],
  owner:async ({accounts},use)=>{
    const {accountId,userId,handle}=accounts.owner;
    await use({accountId,userId,handle});
  },
  snapshot:async ({accounts},use,info)=>{
    await use(async (id,variant)=>{
      if (!accounts.owner || info.title!=='['+id+'] '+variant) throw Error('Snapshot identity mismatch');
      return observe('snapshot',info.title,info.project.name);
    });
  },
  session:async ({browser,accounts},use)=>{
    const contexts:BrowserContext[]=[];
    const pending=new Set<Request>();
    const failures:number[]=[];
    try {
      await use(async role=>{
        const ctx=await browser.newContext({baseURL:origin,storageState:{cookies:[],origins:[]},serviceWorkers:'block'});
        contexts.push(ctx);
        ctx.on('request',request=>{
          const url=new URL(request.url());
          if (url.origin===origin && url.pathname.startsWith('/api/')) pending.add(request);
        });
        ctx.on('response',response=>{
          if (pending.has(response.request()) && response.status()>=500) failures.push(response.status());
        });
        const done=(request:Request)=>{pending.delete(request);};
        ctx.on('requestfinished',done);
        ctx.on('requestfailed',done);
        assertCleanState(await ctx.storageState());
        await ctx.route('**/*',route=>{
          const url=new URL(route.request().url());
          return url.origin===origin || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort();
        });
        await ctx.routeWebSocket('**/*',ws=>ws.close());
        if (role!=='guest') {
          const account=accounts[role];
          const split=account.cookie.indexOf('=');
          await ctx.addCookies([{name:account.cookie.slice(0,split),value:account.cookie.slice(split+1),url:origin,sameSite:'Lax'}]);
          const me=await ctx.request.get(base+'/me',{maxRedirects:0});
          expect(me.status()).toBe(200);
          expect((await me.json()).account).toMatchObject({id:account.accountId,handle:account.handle});
        }
        return ctx;
      });
      // Returning to a Guide can render the selected day before My lists has loaded.
      // Keep the variant's PostgreSQL pools alive while those API reads complete.
      await expect.poll(()=>pending.size,{message:'Outstanding Phase 1 API requests',timeout:10_000}).toBe(0);
    } finally { await Promise.all(contexts.map(ctx=>ctx.close())); }
    expect(failures,'Unexpected server responses during the browser journey').toEqual([]);
  },
});
