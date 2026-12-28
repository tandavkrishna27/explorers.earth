import { describe,expect,it } from 'vitest';
import type { AccountDto } from '../../../../../tunes/shared/explorersContract';
export const origin = { userDocumentId: 'auth-user-17', accountDocumentId: '11111111-1111-4111-8111-111111111111', generation: 1 };
export function account(): AccountDto { return { id: origin.accountDocumentId, handle:null,displayName:'Owner',accountType:'Personal',onboardingStatus:'complete',status:'active',revision:7,publicProfile:true,autoPinning:false,locale:'en',mobileNumber:null,mobileNumberVisible:false,bioPlain:'untouched',bioRich:null,primaryAddress:null,additionalAddresses:[],publicAddress:null,profilePlaceDetails:null,categories:['places','guides','movies','books','games','apps','products','people'].map((category,i)=>({category:category as AccountDto['categories'][number]['category'],isPublic:i%2===0,displayOrder:i,pinnedOrder:category==='guides'?2:category==='books'?0:null})),themeSettings:{},socialLinks:[],businessDetails:{},feedItems:[] }; }
import { toNavigationSnapshot,toNavigationAccountUpdate } from '../canonicalNavigationMapping';
describe('canonical preference mapping',()=>{
 it('maps category booleans and sorted pins with profile first',()=>{const snapshot=toNavigationSnapshot(account(),origin);expect(snapshot.visibility).toEqual({public_recommendations:'Yes',public_guides:'No',public_trips:'No',public_movie:'Yes',public_books:'No',public_games:'Yes',public_apps:'No',public_products:'Yes',public_people:'No'});expect(snapshot.savedPins).toEqual(['public_profile','public_books','public_guides']);expect(toNavigationAccountUpdate(snapshot,{public_guides:'Yes'}).categories).toEqual(account().categories.map(row=>row.category==='guides'?{...row,isPublic:true}:row));});
 it('keeps Trips in the shared pin order while saving its visibility independently',()=>{
  const snapshot=toNavigationSnapshot({...account(),tripProfile:{visible:true,pinnedOrder:1}},origin);
  expect(snapshot.savedPins).toEqual(['public_profile','public_books','public_trips','public_guides']);
  expect(toNavigationAccountUpdate(snapshot,{public_trips:'No'})).toEqual({
   expectedRevision:7,tripProfile:{visible:false,pinnedOrder:1},
  });
  const reordered=toNavigationAccountUpdate(snapshot,{pinned_nav_tabs:['public_profile','public_trips','public_books']});
  expect(reordered.tripProfile?.pinnedOrder).toBe(0);
  expect(reordered.categories?.find(category=>category.category==='books')?.pinnedOrder).toBe(1);
 });
 it('translates explicit pin order and preserves display order',()=>{const snapshot=toNavigationSnapshot(account(),origin);const result=toNavigationAccountUpdate(snapshot,{pinned_nav_tabs:['public_profile','public_people','public_books']});expect(result.categories?.map(row=>row.pinnedOrder)).toEqual([null,null,null,1,null,null,null,0]);expect(result.categories?.map(row=>row.displayOrder)).toEqual([0,1,2,3,4,5,6,7]);});
 it.each(['missing','duplicate-category','duplicate-display','duplicate-pin','foreign','status'])('rejects %s without normalizing',kind=>{const dto=account();if(kind==='missing')dto.categories.pop();if(kind==='duplicate-category')dto.categories[7].category='books';if(kind==='duplicate-display')dto.categories[7].displayOrder=0;if(kind==='duplicate-pin')dto.categories[7].pinnedOrder=0;if(kind==='foreign')dto.id='22222222-2222-4222-8222-222222222222';if(kind==='status')dto.status='suspended';expect(()=>toNavigationSnapshot(dto,origin)).toThrow();});
 it('rejects a category row this bundle does not know',()=>{
  // P3-6 retired the music category; a row the SPA does not know fails closed rather than being echoed back.
  const dto=account();dto.categories.push({category:'music' as AccountDto['categories'][number]['category'],isPublic:false,displayOrder:8,pinnedOrder:null});
  expect(()=>toNavigationSnapshot(dto,origin)).toThrow();
 });
 it('requires every category',()=>{const dto=account();dto.categories=dto.categories.filter(row=>row.category!=='guides');expect(()=>toNavigationSnapshot(dto,origin)).toThrow();});
 it.each([['public_books','public_profile'],['public_profile','public_books','public_books'],['public_profile','unknown']])('rejects invalid pin patch %s',pins=>{expect(()=>toNavigationAccountUpdate(toNavigationSnapshot(account(),origin),{pinned_nav_tabs:pins})).toThrow();});
});
