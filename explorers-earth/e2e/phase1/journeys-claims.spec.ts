import type { Page } from '@playwright/test';
import { base, command, expect, test } from './fixtures';
import { signIn } from './google';

const offer=(id:string)=>base+'/public/profiles/'+id+'/claim-offer';
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});

async function begin(page:Page,handle:string,code?:string) {
  const path='/'+handle;
  await page.goto(path);
  await expect(page.getByTestId('public-profile-header-metadata')).toContainText('Ridge Yoga School');
  await button(page,'Claim this profile').click();
  await signIn(page,button(page,'Sign in with Google'),code,path);
  await button(page,'Claim this profile').click();
  const opened=page.waitForResponse(r=>new URL(r.url()).pathname===base+'/claims');
  await button(page,'Start private claim').click();
  expect((await opened).status()).toBe(200);
  await expect(page).toHaveURL('/home');
  await expect(button(page,'Cancel claim')).toBeVisible();
}

async function complete(page:Page,assertion:{claimId?:string;proofRef?:string}){
  if(!assertion.claimId || !assertion.proofRef) throw Error('Missing synthetic claim');
  const {claimId,proofRef}=assertion;
  await page.evaluate(({claimId,proofRef})=>{
    sessionStorage.setItem('ee-claim-proof-'+claimId,JSON.stringify({proofRef,expires:Date.now()+300000}));
  },{claimId,proofRef});
  await page.reload();
  const result=page.waitForResponse(r=>new URL(r.url()).pathname===base+'/claims/'+claimId+'/complete');
  await button(page,'Complete claim').click();
  const reply=await result;
  expect(reply.status()).toBe(200);
  return reply.json();
}

test('[A07] unproven school remains unclaimed',async({session,accounts,claim})=>{
  const {school,privateHandle,venueHandle}=accounts;
  if(!school || !privateHandle || !venueHandle) throw Error('Missing school');
  const page=await (await session('guest')).newPage();
  for(const id of [privateHandle,venueHandle]){
    const result=await page.request.get(offer(id));
    expect(result.status()).toBe(404);
    expect(await result.text()).not.toContain('Ridge Yoga School');
  }
  expect(await (await page.request.get(offer(school.handle))).json()).toEqual({handle:school.handle,publicationId:school.publicationId,revision:school.revision});
  await begin(page,school.handle,accounts.callbackCode);
  const evidence=await claim();
  expect((await complete(page,evidence)).state).toBe('pending');
  await expect(button(page,'Cancel claim')).toBeVisible();
  expect((await claim()).identity).toMatchObject({publisher:null,memberships:0});
  const stranger=await session('other');
  expect((await stranger.request.get(base+'/claims/'+evidence.claimId)).status()).toBe(404);
  expect(await (await stranger.request.get(offer(school.handle))).json()).toEqual({handle:school.handle,publicationId:school.publicationId,revision:school.revision});
});

test('[A08] claim and reauthenticate',async({session,accounts,claim})=>{
  const {school}=accounts;
  if(!school) throw Error('Missing school');
  const page=await (await session('guest')).newPage();
  await begin(page,school.handle,accounts.callbackCode);
  const before=await claim();
  expect(before.identity.publisher).toBeNull();
  expect((await complete(page,before)).state).toBe('approved');
  await expect(page).toHaveURL('/login');
  expect((await page.request.get(base+'/viewer')).status()).toBe(401);
  await signIn(page,page.getByRole('button',{name:/Google/}),accounts.secondCode,'/home');
  await expect(page.getByRole('heading',{name:'Review your profile'})).toBeVisible();
  const {identity}=await claim();
  expect(identity).toMatchObject({loginId:before.identity.loginId,memberships:1,publishers:before.identity.publishers,
    publisher:{id:school.accountId,handle:school.handle,accountType:'Business',publicProfile:true}});
  await button(page,'Dismiss review').click();
  await expect(button(page,'Dismiss review')).toHaveCount(0);
  const guest=await session('guest');
  expect((await guest.request.get(offer(school.handle))).status()).toBe(404);
  const visitor=await guest.newPage();
  await visitor.goto('/'+school.handle);
  await expect(visitor.getByTestId('public-profile-header-metadata')).toContainText('Ridge Yoga School');
  await expect(button(visitor,'Claim this profile')).toHaveCount(0);
});

test('[A09] conflict and cancellation',async({session,accounts,claim})=>{
  const {school}=accounts;
  if(!school) throw Error('Missing school');
  const owner=await (await session('owner')).newPage();
  await owner.goto('/'+school.handle);
  await button(owner,'Claim this profile').click();
  await expect(owner.getByText(/You already manage a profile/)).toBeVisible();
  await expect(button(owner,'Start private claim')).toHaveCount(0);
  const {handle,publicationId,revision}=school;
  expect((await command(owner.request,'post','/claims',{handle,publicationId,revision})).status()).toBe(409);
  expect((await (await owner.request.get(base+'/viewer')).json()).publisherId).toBe(accounts.owner.accountId);
  const visitor=await (await session('guest')).newPage();
  await begin(visitor,school.handle,accounts.callbackCode);
  const pending=await claim();
  const path='/claims/'+pending.claimId;
  expect((await command(visitor.request,'post',path+'/complete',{handle:school.handle})).status()).toBe(422);
  await button(visitor,'Cancel claim').click();
  await expect(button(visitor,'Start publishing')).toBeVisible();
  expect((await (await visitor.request.get(base+path)).json()).state).toBe('cancelled');
  expect((await claim()).identity).toMatchObject({memberships:0,publisher:null,publishers:pending.identity.publishers});
});
