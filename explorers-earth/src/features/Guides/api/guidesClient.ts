import {explorersApiClient, assertCompleteMyCategoryContent, assertOwnerDetailObservation, ExplorersApiError,
 type CompleteMyCategoryContent, type CollectionObservation} from '../../../lib/explorersApiClient';
import {guideEmptySectionBlocks, type GuideAggregateDto, type GuideCollectionDetails,
 type GuideSectionBlocks, type GuidePlanPage, type GuidePlanSection, type GuideFirstThemeItemInput} from '../../../../../tunes/shared/explorersGuideContract';
import useAuthStore from '../../../store/store';

// Ticket 5.3. The Guides transport.
//
// Same shape as the other category clients, with one structural difference worth naming: a
// guide's content is NOT a set of recommendations. It is the guide's own fields plus its
// ordered sections, read as one aggregate per guide. So the category page lists guides and
// each guide is then read on its own, rather than the category page carrying the content.
//
// Every write states the revision it was composed against, and that revision comes from an
// aggregate this client issued. An intent captures the owner, the generation and the route
// at the moment it was prepared, and a save re-checks all three - so a guide edited after
// the user signed out, switched accounts or navigated away cannot be written by a stale
// form still sitting in memory.

export type CompleteGuidesOwnerContent = CompleteMyCategoryContent & {readonly category: 'guides'};
export type ReadableGuideAggregate = Omit<GuideAggregateDto, 'sections'> & {sections: GuidePlanSection[]};
export type GuideObservation = Readonly<{
 accountId: string; generation: number; observedAt: number; collectionId: string; revision: number;
 collectionRevision?:number; legacyRevision:number;
 aggregate: ReadableGuideAggregate;
}>;
export type GuidePlanIntent=Readonly<{collectionId:string;collectionRevision:number;legacyRevision:number;commandKey:string}>;
export type GuidePlanCoverAttempt=Readonly<{intent:GuidePlanIntent;mediaId:string|null}>;
type GuidePlanChange={type:"details";details:GuideCollectionDetails}|{type:"section";sectionId:string;section:Pick<GuidePlanSection,"title"|"description"|"blocks">}|{type:"title";title:string;description:string|null}|
 {type:"setCover";mediaId:string|null}|
 {type:"addOwnedListItem";sectionId:string;recommendationId:string;collectionId:string|null;timeLabel:GuidePlanSection["blocks"]["items"][number]["timeLabel"];at?:number}|
 {type:"firstThemeItem";item:GuideFirstThemeItemInput}|
 {type:"sections";sections:{id?:string;copyFromId?:string;title:string;description:string|null;blocks:GuidePlanSection["blocks"]}[]};
export type GuideSectionDraft = {title: string; description: string | null; blocks: GuideSectionBlocks};

const observations = new WeakSet<object>();
const intents = new WeakMap<object, {accountId: string | null; generation: number; route: string}>();
const planIntents=new WeakMap<object,{accountId:string|null;generation:number;route:string}>();
const route = () => (typeof window === 'undefined' ? '' : window.location.pathname);
const key = () => crypto.randomUUID();

function freeze<T>(value: T): T {
 if (value && typeof value === 'object') {
  Object.freeze(value);
  for (const child of Object.values(value)) if (child && typeof child === 'object' && !Object.isFrozen(child)) freeze(child);
 }
 return value;
}
function fail(): never {
 throw new ExplorersApiError(409, 'CONFLICT', 'Guides owner changed. Refresh before saving.');
}
function complete(value: CompleteMyCategoryContent): asserts value is CompleteGuidesOwnerContent {
 assertCompleteMyCategoryContent(value);
 if (value.category !== 'guides') fail();
}
function collection(value: CollectionObservation): void {
 assertOwnerDetailObservation(value, 'collection');
 if (value.detail.category !== 'guides') fail();
}
/**
 * Refuses an aggregate this client did not issue.
 *
 * The WeakSet is module-private, so a plain object shaped like an observation cannot be
 * passed to a write - the same brand the other categories use for owner details. Without
 * it, a component could hand a hand-built revision to a save.
 */
function observed(value: GuideObservation): void {
 if (!observations.has(value)) fail();
 const state = useAuthStore.getState();
 if (!state.isAuthenticated || state.accountId !== value.accountId || state.generation !== value.generation) fail();
}
function currentIntent(scope: {accountId: string | null; generation: number; route: string}, signal?: AbortSignal): void {
 const state = useAuthStore.getState();
 if (signal?.aborted || !state.isAuthenticated || state.accountId !== scope.accountId
  || state.generation !== scope.generation || route() !== scope.route) fail();
}

function brand(collectionId: string, aggregate: ReadableGuideAggregate,versions?:{collectionRevision:number;legacyRevision:number}): GuideObservation {
 const state = useAuthStore.getState();
 if (!state.isAuthenticated || !state.accountId) throw new ExplorersApiError(401, 'UNAUTHENTICATED', 'Sign in is required');
 if (aggregate.collectionId !== collectionId) throw new ExplorersApiError(503, 'INVALID_OWNER_CONTENT', 'Invalid guide identity');
 const observation = freeze({
  accountId: state.accountId, generation: state.generation, observedAt: Date.now(),
  collectionId, revision: aggregate.revision, aggregate,collectionRevision:versions?.collectionRevision,
  legacyRevision:versions?.legacyRevision??aggregate.revision,
 }) as GuideObservation;
 observations.add(observation);
 return observation;
}

export class GuideRefreshRequired extends Error {
 constructor(){super('The change was saved, but the Guide could not be reloaded.');}
}
async function observeMutationResult(collectionId:string,result:unknown,
 scope:Parameters<typeof currentIntent>[0],signal?:AbortSignal) {
 const aggregate=result as GuideAggregateDto;
 if(!aggregate.nextCursor)return brand(collectionId,aggregate);
 try{
  const plan=await GuidesClient.readCompletePlan(collectionId,signal);
  currentIntent(scope,signal);
  const sections=plan.sections.map(section=>{
   if(section.blocks.version!=='guide-section-blocks/v2')
    throw new ExplorersApiError(422,'UNSUPPORTED_GUIDE_VERSION','Open this Guide with the current editor');
   return {...section,blocks:section.blocks};
  });
  return brand(collectionId,{collectionId,revision:plan.legacyRevision,details:plan.details,
   coverMediaId:plan.coverMediaId,sections,sectionCount:plan.sectionCount,nextCursor:null});
 }catch{
  throw new GuideRefreshRequired();
 }
}

function brandPlan(plan:GuidePlanPage):GuideObservation{
 return brand(plan.collectionId,{collectionId:plan.collectionId,revision:plan.legacyRevision,details:plan.details,
  coverMediaId:plan.coverMediaId,sections:plan.sections,sectionCount:plan.sectionCount,nextCursor:null},
  {collectionRevision:plan.collectionRevision,legacyRevision:plan.legacyRevision});
}

export const GuidesClient = {
 /** The guides category page: which guides exist, in the owner's order. */
 async readCompleteOwner(signal?: AbortSignal): Promise<CompleteGuidesOwnerContent> {
  const value = await explorersApiClient.getCompleteMyCategoryContent({category: 'guides', status: 'active'}, signal);
  complete(value);
  return value;
 },

 /** The guide list row, for the fields that live on the collection rather than the aggregate. */
 async observeCollection(id: string, signal?: AbortSignal): Promise<CollectionObservation> {
  const value = await explorersApiClient.getMyEditableCollection(id, signal);
  collection(value);
  return value;
 },

 /**
  * One guide's aggregate.
  *
  * `after` walks the section pages. A guide with more sections than one page reports a
  * cursor, and the caller continues from it; the revision is checked across pages by the
  * adapter, so a guide edited mid-walk is a conflict rather than a spliced-together guide.
  */
 async observeGuide(collectionId: string, options: {after?: number; limit?: number} = {}, signal?: AbortSignal): Promise<GuideObservation> {
  const aggregate = await explorersApiClient.readMyGuide(collectionId, options, signal);
  return brand(collectionId, aggregate as GuideAggregateDto);
 },

 async readCompletePlan(collectionId: string, signal?: AbortSignal):Promise<GuidePlanPage>{
  const first=await explorersApiClient.readMyGuidePlan(collectionId,undefined,signal);
  const seen=new Set<string>();
  const sections=[...first.sections];
  let cursor=first.nextCursor;
  while(cursor){
   if(seen.has(cursor)||seen.size>=200) throw new ExplorersApiError(409,'CONFLICT','Invalid Guide page sequence');
   seen.add(cursor);
   const next=await explorersApiClient.readMyGuidePlan(collectionId,cursor,signal);
   if(next.collectionRevision!==first.collectionRevision||next.legacyRevision!==first.legacyRevision||
     next.sectionCount!==first.sectionCount||next.sections.length===0||
     (sections.length&&next.sections[0].displayOrder<=sections[sections.length-1].displayOrder))
     throw new ExplorersApiError(409,'CONFLICT','Guide changed while loading');
   sections.push(...next.sections);
   cursor=next.nextCursor;
  }
  if(sections.length!==first.sectionCount) throw new ExplorersApiError(409,'CONFLICT','Guide changed while loading');
  return {...first,sections,nextCursor:null};
 },

 /** Every section of a guide, walking the pages and refusing a guide that changes mid-walk. */
 async observeWholeGuide(collectionId: string, signal?: AbortSignal): Promise<GuideObservation> {
  const origin=route();
  const state=useAuthStore.getState();
  const scope = {accountId:state.accountId,generation:state.generation,route:origin};
  try {
   let page=await explorersApiClient.readMyGuide(collectionId,{},signal);
   const first=page;
   const sections=[...page.sections];
   const visited=new Set<string>();
   while(page.nextCursor!==null){
    if(visited.has(page.nextCursor)||visited.size>=200)
     throw new ExplorersApiError(409,'CONFLICT','Invalid Guide page sequence');
    visited.add(page.nextCursor);
    const next=await explorersApiClient.readMyGuide(collectionId,{after:Number(page.nextCursor)},signal);
    if(next.revision!==first.revision||next.sectionCount!==first.sectionCount||next.sections.length===0)
     throw new ExplorersApiError(409,'CONFLICT','Guide changed while loading');
    sections.push(...next.sections);
    page=next;
   }
   if(sections.length!==first.sectionCount) throw new ExplorersApiError(409,'CONFLICT','Guide changed while loading');
   currentIntent(scope,signal);
   if(import.meta.env.VITE_PHASE1_GUIDE_WRITER==='true'&&first.details.guideType==='collection'&&!sections.length){
    const plan=await GuidesClient.readCompletePlan(collectionId,signal);
    currentIntent(scope,signal);
    return brandPlan(plan);
   }
   return brand(collectionId,{...first,sections,nextCursor:null});
  } catch (error) {
   if (import.meta.env.VITE_PHASE1_GUIDE_WRITER !== 'true' ||
    !(error instanceof ExplorersApiError) || error.code !== 'UNSUPPORTED_GUIDE_VERSION') throw error;
   const plan = await GuidesClient.readCompletePlan(collectionId, signal);
   currentIntent(scope,signal);
   return brandPlan(plan);
  }

 },

 prepareIntent(guide: GuideObservation) {
  observed(guide);
  if (guide.aggregate.sections.some(section => section.blocks.version !== 'guide-section-blocks/v2'))
   throw new ExplorersApiError(409, 'UNSUPPORTED_GUIDE_VERSION', 'Open this Guide with the current editor');
  const scope = {accountId: guide.accountId, generation: guide.generation, route: route()};
  const intent = freeze({collectionId: guide.collectionId, revision: guide.revision, commandKey: key()});
  intents.set(intent, scope);
  return intent;
 },

 preparePlanIntent(guide:GuideObservation):GuidePlanIntent{
  observed(guide);
  if(guide.collectionRevision===undefined||guide.aggregate.nextCursor)fail();
  const intent=freeze({collectionId:guide.collectionId,collectionRevision:guide.collectionRevision,
   legacyRevision:guide.legacyRevision,commandKey:key()});
  planIntents.set(intent,{accountId:guide.accountId,generation:guide.generation,route:route()});
  return intent;
 },

 async writePlan(intent:GuidePlanIntent,changes:GuidePlanChange[],signal?:AbortSignal){
  const scope=planIntents.get(intent);
  if(!scope)fail();
  currentIntent(scope,signal);
  const receipt=await explorersApiClient.writeMyGuidePlan(intent.collectionId,{
   expectedRevision:intent.collectionRevision,expectedLegacyRevision:intent.legacyRevision,changes,
  },intent.commandKey,signal);
  currentIntent(scope,signal);
  if(receipt.collectionId!==intent.collectionId||receipt.revision!==intent.collectionRevision+1)
   throw new ExplorersApiError(503,"INVALID_OWNER_CONTENT","Invalid Guide plan receipt");
  const next=await GuidesClient.readCompletePlan(intent.collectionId,signal);
  currentIntent(scope,signal);
  if(next.collectionRevision!==receipt.revision||next.legacyRevision<intent.legacyRevision)
   throw new GuideRefreshRequired();
  return brandPlan(next);
 },

 async run(intent: {collectionId: string; revision: number; commandKey: string},
  call: (id: string, revision: number, key: string, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await call(intent.collectionId, intent.revision, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 async writeDetails(intent: {collectionId: string; revision: number; commandKey: string}, details: GuideCollectionDetails, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await explorersApiClient.writeMyGuideDetails(intent.collectionId, {revision: intent.revision, details}, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 async addSection(intent: {collectionId: string; revision: number; commandKey: string}, draft: GuideSectionDraft, position?: number, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await explorersApiClient.addMyGuideSection(intent.collectionId,
   {revision: intent.revision, ...draft, ...(position === undefined ? {} : {position})}, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 /**
  * Replaces one section's complete state.
  *
  * Complete, not partial. Each micro editor builds the whole block from its own form, so a
  * field that editor does not show cannot arrive as a null that erases what another editor
  * wrote. An empty block is guideEmptySectionBlocks, never an absent key.
  */
 async writeSection(intent: {collectionId: string; revision: number; commandKey: string}, sectionId: string, draft: GuideSectionDraft, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await explorersApiClient.writeMyGuideSection(intent.collectionId, sectionId, {revision: intent.revision, ...draft}, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 async removeSection(intent: {collectionId: string; revision: number; commandKey: string}, sectionId: string, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await explorersApiClient.removeMyGuideSection(intent.collectionId, sectionId, intent.revision, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 /** The complete new order, not a move. The server refuses a list that is not the current set. */
 async reorderSections(intent: {collectionId: string; revision: number; commandKey: string}, sectionIds: string[], signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const result = await explorersApiClient.reorderMyGuideSections(intent.collectionId, {revision: intent.revision, sectionIds}, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 /**
  * Attaches a cover.
  *
  * Upload first, then attach. The replacement is only linked once its bytes exist, and the
  * previous cover stays attached and served until that succeeds - which is the opposite of
  * the Strapi path, where the old upload was deleted before the new one was posted, so a
  * failed upload left the guide with no image at all.
  */
 async attachCover(intent: {collectionId: string; revision: number; commandKey: string}, file: File | null, signal?: AbortSignal) {
  const scope = intents.get(intent);
  if (!scope) fail();
  currentIntent(scope, signal);
  const mediaId = file ? (await explorersApiClient.createMedia(file, 'collection', signal)).id : null;
  currentIntent(scope, signal);
  const result = await explorersApiClient.attachMyGuideCover(intent.collectionId, {revision: intent.revision, mediaId}, intent.commandKey, signal);
  currentIntent(scope, signal);
  return observeMutationResult(intent.collectionId,result,scope,signal);
 },

 async preparePlanCover(intent:GuidePlanIntent,file:File,signal?:AbortSignal):Promise<GuidePlanCoverAttempt>{
  const scope=planIntents.get(intent);
  if(!scope)fail();
  currentIntent(scope,signal);
  const media=await explorersApiClient.createMedia(file,'collection',signal);
  currentIntent(scope,signal);
  return freeze({intent,mediaId:media.id});
 },

 attachPlanCover(attempt:GuidePlanCoverAttempt,signal?:AbortSignal){
  return GuidesClient.writePlan(attempt.intent,[{type:"setCover",mediaId:attempt.mediaId}],signal);
 },

 /** A section with every block present and empty, which is what a new day starts as. */
 emptySectionBlocks(): GuideSectionBlocks {
  return JSON.parse(JSON.stringify(guideEmptySectionBlocks)) as GuideSectionBlocks;
 },
};
