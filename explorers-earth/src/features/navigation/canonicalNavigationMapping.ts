import { accountDtoSchema, type AccountDto, type UpdateAccountInput, type RevisionInput, type CategoryKey } from '../../../../tunes/shared/explorersContract';
import { NavigationError } from './accountNavigationWriter';
import { CATEGORY_IDS, type CategoryId, type NavigationSnapshot, type NavigationPatch, type Scope } from './categoryNavigationPolicy';
type NativeNavId=Exclude<CategoryId,"public_trips">;
const keys: Record<NativeNavId, CategoryKey> = {public_recommendations:'places',public_guides:'guides',public_movie:'movies',public_books:'books',public_games:'games',public_apps:'apps',public_products:'products',public_people:'people'};
const nativeIds=CATEGORY_IDS.filter((id):id is NativeNavId=>id!=="public_trips");
const invalid = ():never => { throw new NavigationError('uncertain','Category settings are incomplete. Refresh to try again.'); };
export function toNavigationSnapshot(input: AccountDto, scope: Scope):NavigationSnapshot {
 const parsed=accountDtoSchema.safeParse(input); if(!parsed.success) return invalid(); const account=parsed.data;
 if(!scope.userDocumentId||account.id!==scope.accountDocumentId||account.status!=='active') throw new NavigationError('blocked','Verified account required.');
 const rows=account.categories;
 // The category set comes from the server. Rows must be unique by category and display
 // order, and every category must be one this SPA knows. P3-4 made this tolerant of the
 // eight-category account; P3-6 (migration 0057) retired the music category.
 const known=new Set<CategoryKey>(Object.values(keys));
 if(rows.some(row=>!known.has(row.category))||new Set(rows.map(row=>row.category)).size!==rows.length||new Set(rows.map(row=>row.displayOrder)).size!==rows.length) return invalid();
 const tripProfile=account.tripProfile??{visible:false,pinnedOrder:null};
 const pins:{key:CategoryId;order:number}[]=rows.flatMap(row=>row.pinnedOrder===null?[]:[
   {key:nativeIds.find(id=>keys[id]===row.category)!,order:row.pinnedOrder},
 ]);
 if(tripProfile.pinnedOrder!==null)pins.push({key:"public_trips",order:tripProfile.pinnedOrder});
 if(new Set(pins.map(row=>row.order)).size!==pins.length)return invalid();
 const visibility={public_trips:tripProfile.visible?'Yes':'No'} as NavigationSnapshot['visibility'];
 for(const id of nativeIds){const row=rows.find(row=>row.category===keys[id]);if(!row)return invalid();visibility[id]=row.isPublic?'Yes':'No';}
 const savedPins=['public_profile',...pins.sort((a,b)=>a.order-b.order).map(row=>row.key)];
 return {scope:{...scope},revision:account.revision,categories:rows.map(row=>({...row})),tripProfile,visibility,savedPins,autoPinning:account.autoPinning};
}
export function toNavigationAccountUpdate(snapshot:NavigationSnapshot,patch:NavigationPatch):UpdateAccountInput & RevisionInput {
 const update:UpdateAccountInput & RevisionInput={expectedRevision:snapshot.revision};
 if(!Number.isSafeInteger(snapshot.revision)||snapshot.revision<1)return invalid();
 for(const field of Object.keys(patch))if(field!=='auto_pinning'&&field!=='pinned_nav_tabs'&&!CATEGORY_IDS.includes(field as CategoryId))return invalid();
 if(patch.auto_pinning!==undefined){if(typeof patch.auto_pinning!=='boolean')return invalid();update.autoPinning=patch.auto_pinning;}
 const pins=patch.pinned_nav_tabs;
 if(pins!==undefined&&(!Array.isArray(pins)||pins[0]!=='public_profile'||pins.length>5||new Set(pins).size!==pins.length||pins.slice(1).some(id=>!CATEGORY_IDS.includes(id as CategoryId))))return invalid();
 if(pins!==undefined||nativeIds.some(id=>patch[id]!==undefined)) {
  update.categories=snapshot.categories.map(row=>{const id=nativeIds.find(id=>keys[id]===row.category)!;const value=patch[id];if(value!==undefined&&value!=='Yes'&&value!=='No')return invalid();return {...row,...(value!==undefined?{isPublic:value==='Yes'}:{}),...(pins!==undefined?{pinnedOrder:pins.includes(id)?pins.indexOf(id)-1:null}:{})};});
 }
 if(patch.public_trips!==undefined||pins?.includes("public_trips")||(pins&&snapshot.tripProfile?.pinnedOrder!=null)){
  const previous=snapshot.tripProfile??{visible:false,pinnedOrder:null};
  if(patch.public_trips!==undefined&&patch.public_trips!=="Yes"&&patch.public_trips!=="No")return invalid();
  const tripPosition=pins?.indexOf("public_trips");
  update.tripProfile={visible:patch.public_trips===undefined?previous.visible:patch.public_trips==="Yes",
    pinnedOrder:tripPosition===undefined?previous.pinnedOrder:tripPosition>0?tripPosition-1:null};
 }
 return update;
}
