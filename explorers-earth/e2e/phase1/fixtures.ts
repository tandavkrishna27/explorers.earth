import { test as playwright, expect, type APIRequestContext, type BrowserContext } from '@playwright/test';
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
type Accounts = Record<Exclude<Role,'guest'>,Account & {cookie:string}> & {callbackCode?:string; visitorId?:string;secondCode?:string;lessonTargetId?:string;secondLessonTargetId?:string;requestTargetId?:string;
  school?:{accountId:string;publicationId:string;revision:number;handle:string};privateHandle?:string;venueHandle?:string;};
type IdentitySnapshot = {
  loginId:string|null; sessions:number; publishers:number; memberships:number; samples:number;
  publisher:{id:string;handle:string|null;accountType:string;publicProfile:boolean}|null;
};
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
  claim:()=>Promise<{identity:IdentitySnapshot;proofRef?:string;claimId?:string}>;
  mail:()=>Promise<{grants:number; pending:{id:string;role:string;generation:number;token:string}[]}>;
  expireInvitations:()=>Promise<void>;
  accounts:Accounts; owner:Account; session:(role:Role)=>Promise<BrowserContext>;
  snapshot:<Id extends string>(id:Id,variant:string)=>Promise<Id extends 'A01'|'A02' ? IdentitySnapshot : CaseSnapshot>;
}>({
  claim:async ({accounts},use,info)=>{
    if (!accounts.school || !/^\[A0[789]\]/.test(info.title)) throw Error('Wrong claim fixture');
    await use(()=>observe('snapshot',info.title,info.project.name));
  },
  mail:async ({accounts},use,info)=>{
    if (!accounts.other || !/^\[(?:A0[56]|G02|T09)\]/.test(info.title)) throw Error('Wrong invitation fixture');
    await use(()=>observe('snapshot',info.title,info.project.name));
  },
  expireInvitations:async ({accounts},use,info)=>{
    if (!accounts.other || !info.title.startsWith('[A06]')) throw Error('Wrong deadline fixture');
    await use(()=>observe('expire',info.title,info.project.name));
  },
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
  session:async ({browser,accounts},use,info)=>{
    const contexts:BrowserContext[]=[];
    const failures:number[]=[];
    try {
      await use(async role=>{
        const {viewport,deviceScaleFactor,isMobile,hasTouch,userAgent}=info.project.use;
        const ctx=await browser.newContext({viewport,deviceScaleFactor,isMobile,hasTouch,userAgent,
          baseURL:origin,storageState:{cookies:[],origins:[]},serviceWorkers:'block'});
        contexts.push(ctx);
        ctx.on('response',response=>{
          const url=new URL(response.url());
          if (url.origin===origin && url.pathname.startsWith('/api/') && response.status()>=500)
            failures.push(response.status());
        });
        assertCleanState(await ctx.storageState());
        await ctx.route('**/*',route=>{
          const url=new URL(route.request().url());
          return url.origin===origin || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort();
        });
        await ctx.routeWebSocket('**/*',ws=>ws.close());
        if (role!=='guest') {
          const account=accounts[role];
          const split=account.cookie.indexOf('=');
          await ctx.addCookies([{name:account.cookie.slice(0,split),value:account.cookie.slice(split+1),url:origin,sameSite:'Lax',httpOnly:true}]);
          const me=await ctx.request.get(base+'/me',{maxRedirects:0});
          expect(me.status()).toBe(200);
          expect((await me.json()).account).toMatchObject({id:account.accountId,handle:account.handle});
        }
        return ctx;
      });
    } finally { await Promise.all(contexts.map(ctx=>ctx.close())); }
    expect(failures,'Unexpected server responses during the browser journey').toEqual([]);
  },
});
