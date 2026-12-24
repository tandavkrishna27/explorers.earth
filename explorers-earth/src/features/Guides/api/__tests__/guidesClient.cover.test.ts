import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {explorersApiClient, ExplorersApiError} from '../../../../lib/explorersApiClient';
import useAuthStore from '../../../../store/store';
import {GuidesClient} from '../guidesClient';
import {guideEmptySectionBlocks, type GuideAggregateDto, type GuidePlanPage} from '../../../../../../tunes/shared/explorersGuideContract';

// Only transport is substituted. Observation/intent branding and owner generation are real.
vi.mock('../../../../lib/explorersApiClient', async importOriginal => {
 const actual = await importOriginal<typeof import('../../../../lib/explorersApiClient')>();
 return {...actual, explorersApiClient: {...actual.explorersApiClient,
  readMyGuide: vi.fn(), readMyGuidePlan: vi.fn(), writeMyGuidePlan: vi.fn(),
  createMedia: vi.fn(), attachMyGuideCover: vi.fn(), deleteMedia: vi.fn()}};
});
const aggregate = (revision = 7, coverMediaId: string | null = 'prior-cover'): GuideAggregateDto => ({
 collectionId: 'guide-a', revision, coverMediaId, sections: [], sectionCount: 0, nextCursor: null,
 details: {guideType: null, multiCity: false, numberOfDays: null, estimatedBudget: null,
  budgetCurrency: null, budgetType: null, bestTimeToVisit: [], categories: [], tags: [], tipsNotes: null,
  place: {name: null, address: null, placeId: null, rating: null, ratingsCount: null, lat: null, lng: null}, locationEntityId: null},
});
function owner(id = 'owner-a') {
 const generation = useAuthStore.getState().beginVerification();
 useAuthStore.getState().acceptVerified(generation, {id, userId: `user-${id}`, username: id,
  email: `${id}@example.invalid`, onboardingStatus: 'complete', revision: 1});
}
async function prepared() {
 const observation = await GuidesClient.observeGuide('guide-a');
 return {observation, intent: GuidesClient.prepareIntent(observation)};
}
describe('Guides cover upload contract', () => {
 beforeEach(() => {
  vi.resetAllMocks(); owner();
  vi.mocked(explorersApiClient.readMyGuide).mockResolvedValue(aggregate());
  vi.mocked(explorersApiClient.createMedia).mockResolvedValue({id: 'fresh-cover'} as never);
  vi.mocked(explorersApiClient.attachMyGuideCover).mockResolvedValue(aggregate(8, 'fresh-cover'));
 });
 it('uploads guide covers with collection purpose before attaching the returned media id', async () => {
  const {intent} = await prepared(), file = new File(['png'], 'cover.png', {type: 'image/png'});
  const signal = new AbortController().signal, order: string[] = [];
  vi.mocked(explorersApiClient.createMedia).mockImplementation(async () => {order.push('upload'); return {id: 'fresh-cover'} as never;});
  vi.mocked(explorersApiClient.attachMyGuideCover).mockImplementation(async () => {order.push('attach'); return aggregate(8, 'fresh-cover');});
  const result = await GuidesClient.attachCover(intent, file, signal);
  expect(explorersApiClient.createMedia).toHaveBeenCalledWith(file, 'collection', signal);
  expect(explorersApiClient.attachMyGuideCover).toHaveBeenCalledWith('guide-a', {revision: 7, mediaId: 'fresh-cover'}, intent.commandKey, signal);
  expect(order).toEqual(['upload', 'attach']); expect(result.aggregate.coverMediaId).toBe('fresh-cover'); expect(result.revision).toBe(8);
 });
 it('does not attach a guide cover when upload fails', async () => {
  const {observation, intent} = await prepared(), failure = new Error('put failed');
  vi.mocked(explorersApiClient.createMedia).mockRejectedValue(failure);
  await expect(GuidesClient.attachCover(intent, new File(['png'], 'cover.png'))).rejects.toBe(failure);
  expect(explorersApiClient.attachMyGuideCover).not.toHaveBeenCalled(); expect(explorersApiClient.deleteMedia).not.toHaveBeenCalled();
  expect(observation.aggregate.coverMediaId).toBe('prior-cover');
 });
 it('rejects cover attachment after owner generation changes during upload', async () => {
  for (const nextOwner of ['owner-a', 'owner-b']) {
   owner(); const {intent} = await prepared(); let release!: (value: never) => void;
   vi.mocked(explorersApiClient.createMedia).mockImplementationOnce(() => new Promise(resolve => {release = resolve;}));
   const work = GuidesClient.attachCover(intent, new File(['png'], 'cover.png'));
   const rejected = expect(work).rejects.toMatchObject({status: 409, code: 'CONFLICT'});
   owner(nextOwner); release({id: 'late-cover'} as never); await rejected;
  }
  expect(explorersApiClient.attachMyGuideCover).not.toHaveBeenCalled(); expect(explorersApiClient.deleteMedia).not.toHaveBeenCalled();
 });
 it('retains the prior cover observation when attachment fails and permits a fresh observed retry', async () => {
  const {observation, intent} = await prepared(), refusal = new ExplorersApiError(409, 'CONFLICT', 'Stale revision');
  vi.mocked(explorersApiClient.attachMyGuideCover).mockRejectedValueOnce(refusal);
  await expect(GuidesClient.attachCover(intent, new File(['png'], 'cover.png'))).rejects.toBe(refusal);
  expect(observation.aggregate.coverMediaId).toBe('prior-cover'); expect(observation.revision).toBe(7);
  expect(explorersApiClient.deleteMedia).not.toHaveBeenCalled();
  vi.mocked(explorersApiClient.readMyGuide).mockResolvedValueOnce(aggregate(9));
  const fresh = await prepared(); expect(fresh.intent.commandKey).not.toBe(intent.commandKey);
  vi.mocked(explorersApiClient.createMedia).mockResolvedValueOnce({id: 'retry-cover'} as never);
  vi.mocked(explorersApiClient.attachMyGuideCover).mockResolvedValueOnce(aggregate(10, 'retry-cover'));
  const result = await GuidesClient.attachCover(fresh.intent, new File(['retry'], 'cover.png'));
  expect(explorersApiClient.attachMyGuideCover).toHaveBeenLastCalledWith('guide-a', {revision: 9, mediaId: 'retry-cover'}, fresh.intent.commandKey, undefined);
  expect(result.aggregate.coverMediaId).toBe('retry-cover'); expect(result.revision).toBe(10);
  expect(observation.aggregate.coverMediaId).toBe('prior-cover'); expect(explorersApiClient.deleteMedia).not.toHaveBeenCalled();
 });
});

describe('versioned Guide cover upload',()=>{
 const file=new File(['png'],'cover.png',{type:'image/png'});
 const plan:GuidePlanPage={collectionId:'guide-a',collectionRevision:8,legacyRevision:7,details:aggregate().details,
  coverMediaId:'prior-cover',sectionCount:1,nextCursor:null,sections:[{
   id:'section-a',collectionId:'guide-a',title:'Day one',description:null,displayOrder:0,archived:false,
   createdAt:'2035-01-01T00:00:00Z',updatedAt:'2035-01-01T00:00:00Z',
   blocks:{...guideEmptySectionBlocks,version:'guide-section-blocks/v3'},
  }],
 };
 const receipt={collectionId:'guide-a',revision:9,affectedSectionIds:[]};
 const updated={...plan,collectionRevision:9,legacyRevision:8,coverMediaId:'fresh-cover'};

 beforeEach(()=>{
  vi.resetAllMocks();owner();
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','true');
  vi.mocked(explorersApiClient.readMyGuide).mockRejectedValue(new ExplorersApiError(422,'UNSUPPORTED_GUIDE_VERSION','Use the current editor'));
  vi.mocked(explorersApiClient.readMyGuidePlan).mockResolvedValueOnce(plan).mockResolvedValue(updated);
  vi.mocked(explorersApiClient.createMedia).mockResolvedValue({id:'fresh-cover'} as never);
  vi.mocked(explorersApiClient.writeMyGuidePlan).mockResolvedValue(receipt);
 });
 afterEach(()=>vi.unstubAllEnvs());

 it('reuses the uploaded media and plan command key on an ambiguous attach retry',async()=>{
  const observation=await GuidesClient.observeWholeGuide('guide-a');
  const intent=GuidesClient.preparePlanIntent(observation);
  const signal=new AbortController().signal;
  const prepared=await GuidesClient.preparePlanCover(intent,file,signal);
  expect(explorersApiClient.createMedia).toHaveBeenCalledExactlyOnceWith(file,'collection',signal);
  expect(explorersApiClient.writeMyGuidePlan).not.toHaveBeenCalled();

  const unavailable=new ExplorersApiError(503,'UNAVAILABLE','Connection interrupted');
  vi.mocked(explorersApiClient.writeMyGuidePlan).mockRejectedValueOnce(unavailable);
  await expect(GuidesClient.attachPlanCover(prepared,signal)).rejects.toBe(unavailable);
  const resulting=await GuidesClient.attachPlanCover(prepared,signal);
  expect(explorersApiClient.writeMyGuidePlan).toHaveBeenNthCalledWith(1,'guide-a',{
   expectedRevision:8,expectedLegacyRevision:7,changes:[{type:'setCover',mediaId:'fresh-cover'}],
  },intent.commandKey,signal);
  expect(vi.mocked(explorersApiClient.writeMyGuidePlan).mock.calls[1]).toEqual(vi.mocked(explorersApiClient.writeMyGuidePlan).mock.calls[0]);
  expect(explorersApiClient.createMedia).toHaveBeenCalledTimes(1);
  expect(explorersApiClient.attachMyGuideCover).not.toHaveBeenCalled();
  expect(resulting.aggregate.coverMediaId).toBe('fresh-cover');
  expect(resulting.aggregate.sections).toEqual(observation.aggregate.sections);
 });

 it('refuses the owner intent after an account change during the upload',async()=>{
  const intent=GuidesClient.preparePlanIntent(await GuidesClient.observeWholeGuide('guide-a'));
  let release!:(result:never)=>void;
  vi.mocked(explorersApiClient.createMedia).mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  const prepared=GuidesClient.preparePlanCover(intent,file);
  const rejected=expect(prepared).rejects.toMatchObject({status:409,code:'CONFLICT'});
  owner('owner-b');
  release({id:'late-cover'} as never);
  await rejected;
  expect(explorersApiClient.writeMyGuidePlan).not.toHaveBeenCalled();
  expect(explorersApiClient.attachMyGuideCover).not.toHaveBeenCalled();
 });
});


describe('Guide version compatibility', () => {
 beforeEach(() => {vi.resetAllMocks(); owner();});
 it('loads the readable plan for a legacy version refusal and keeps legacy writes disabled', async () => {
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER', 'true');
  try {
   const legacy = new ExplorersApiError(422, 'UNSUPPORTED_GUIDE_VERSION', 'The legacy editor cannot read this Guide');
   vi.mocked(explorersApiClient.readMyGuide).mockRejectedValueOnce(legacy);
   const plan: GuidePlanPage = {
    collectionId: 'guide-a', collectionRevision: 8, legacyRevision: 7, details: aggregate().details,
    coverMediaId: null, sectionCount: 1, nextCursor: null, sections: [{
     id: 'section-a', collectionId: 'guide-a', title: 'Surf day', description: null, displayOrder: 0,
     archived: false, createdAt: '2035-01-01T00:00:00Z', updatedAt: '2035-01-01T00:00:00Z',
     blocks: {...guideEmptySectionBlocks, version: 'guide-section-blocks/v3', items: [{
      kind: 'experience', localId: 'surf', timeLabel: null, targetId: 'hosted-date', snapshot: {title: 'Sunrise surf'},
     }]},
    }],
   };
   vi.mocked(explorersApiClient.readMyGuidePlan).mockResolvedValueOnce(plan);
   const observed = await GuidesClient.observeWholeGuide('guide-a');
   expect(observed.aggregate.sections[0].blocks.items).toEqual(plan.sections[0].blocks.items);
   expect(() => GuidesClient.prepareIntent(observed)).toThrowError(expect.objectContaining({code: 'UNSUPPORTED_GUIDE_VERSION'}));

   const unrelated = new ExplorersApiError(503, 'UNAVAILABLE', 'Try again');
   vi.mocked(explorersApiClient.readMyGuide).mockRejectedValueOnce(unrelated);
   await expect(GuidesClient.observeWholeGuide('guide-a')).rejects.toBe(unrelated);
   expect(explorersApiClient.readMyGuidePlan).toHaveBeenCalledTimes(1);

   vi.stubEnv('VITE_PHASE1_GUIDE_WRITER', 'false');
   vi.mocked(explorersApiClient.readMyGuide).mockRejectedValueOnce(legacy);
   await expect(GuidesClient.observeWholeGuide('guide-a')).rejects.toBe(legacy);
   expect(explorersApiClient.readMyGuidePlan).toHaveBeenCalledTimes(1);
  } finally {
   vi.unstubAllEnvs();
  }
 });
});
