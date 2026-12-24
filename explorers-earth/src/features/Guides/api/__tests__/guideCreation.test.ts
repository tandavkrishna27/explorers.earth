import {afterEach, describe, expect, it, vi} from 'vitest';
import {GUIDE_SECTION_BLOCK_V3,guideReadableBlocksSchema} from '../../../../../../tunes/shared/explorersGuideContract';
import {createTripGuide,guideSlug} from '../guideCreation';

const {request,createMyCollection,addMyGuideDay,observeWholeGuide,prepareIntent,writeDetails,run}=vi.hoisted(()=>({
 request:vi.fn(),createMyCollection:vi.fn(),addMyGuideDay:vi.fn(),observeWholeGuide:vi.fn(),prepareIntent:vi.fn(),writeDetails:vi.fn(),run:vi.fn(),
}));
vi.mock('../../../Phase1/shareEntry',()=>({request}));
vi.mock('../../../../lib/explorersApiClient',()=>({explorersApiClient:{createMyCollection,addMyGuideDay}}));
vi.mock('../guidesClient',()=>({GuidesClient:{observeWholeGuide,prepareIntent,writeDetails,run}}));

afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks();});

/**
 * Ticket 5.3. The guide slug.
 *
 * collections.slug carries a database CHECK - ^[a-z0-9]+(-[a-z0-9]+)*$, 1 to 200 chars -
 * and it is unique per account and category. A slug that fails it is a 422 the creator sees
 * as "could not create guide" with nothing actionable in it, so the rules are asserted here
 * rather than discovered in production.
 */
const PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('guide slug', () => {
 it('satisfies the database pattern for an ordinary title', () => {
  const slug = guideSlug('Kerala in five days');
  expect(slug).toMatch(PATTERN);
  expect(slug.startsWith('kerala-in-five-days-')).toBe(true);
 });

 it('is unique per call, so two guides of the same name both save', () => {
  // The slug is unique per account and category, so "My trip" twice must not collide.
  expect(guideSlug('My trip')).not.toBe(guideSlug('My trip'));
 });

 it('produces a valid slug from titles that contain no Latin alphanumerics', () => {
  // Stripping these to empty and sending "" would fail the CHECK. Non-Latin titles are
  // ordinary here - the app is used in Malayalam and Hindi.
  for (const title of ['ചായക്കട', '日本の旅', '!!!', '   ', '—']) {
   const slug = guideSlug(title);
   expect(slug, title).toMatch(PATTERN);
   expect(slug.startsWith('guide-'), title).toBe(true);
  }
 });

 it('collapses punctuation and whitespace rather than emitting it', () => {
  for (const title of ['A  B', 'A--B', ' A/B ', 'A & B', "A's B"]) {
   expect(guideSlug(title), title).toMatch(PATTERN);
  }
 });

 it('never leads or trails with a hyphen, which the pattern refuses', () => {
  for (const title of ['-leading', 'trailing-', '  spaced  ', '///']) {
   const slug = guideSlug(title);
   expect(slug.startsWith('-'), title).toBe(false);
   expect(slug.endsWith('-'), title).toBe(false);
   expect(slug, title).toMatch(PATTERN);
  }
 });

 it('stays inside the 200-character column bound even for a very long title', () => {
  const slug = guideSlug('Kerala '.repeat(80));
  expect(slug.length).toBeLessThanOrEqual(200);
  expect(slug).toMatch(PATTERN);
 });

 it('keeps digits, since a guide may legitimately be named after one', () => {
  expect(guideSlug('72 hours in Kochi')).toMatch(/^72-hours-in-kochi-/);
 });

 it('folds accents rather than stripping the whole word', () => {
  // NFKD then strip means "Café" keeps "cafe" instead of becoming "caf".
  expect(guideSlug('Café hopping')).toMatch(/^cafe-hopping-/);
 });
});

describe('new Guide creation',()=>{
 const itinerary={title:'India on foot',days:3,startDate:'2035-04-07',tags:['walking'],destination:null};
 const commandKey='21a587f6-109d-4b51-84fe-e0d34253b145';

 it.each([1,25,60])('creates all %d ordinary itinerary days as valid versioned sections in one command',async days=>{
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','true');
  request.mockResolvedValue({collectionId:'created-guide'});
  await expect(createTripGuide({...itinerary,days},undefined,commandKey)).resolves.toEqual({collectionId:'created-guide'});
  expect(request).toHaveBeenCalledExactlyOnceWith('guides',expect.objectContaining({title:itinerary.title,details:expect.objectContaining({
   guideType:'itinerary',numberOfDays:days,startDate:itinerary.startDate,tags:itinerary.tags,budgetEstimatePublic:false,
  })}),undefined,'POST',commandKey);
  const sections=request.mock.calls[0][1].sections;
  expect(sections).toHaveLength(days);
  for(const section of sections){
   const blocks=guideReadableBlocksSchema.parse(section.blocks);
   expect(blocks).toMatchObject({version:GUIDE_SECTION_BLOCK_V3,items:[]});
  }
  expect(createMyCollection).not.toHaveBeenCalled();
 });

 it('keeps a new Theme Guide free of itinerary days',async()=>{
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','true');
  request.mockResolvedValue({collectionId:'theme-guide'});
  await createTripGuide({...itinerary,theme:true,days:0},undefined,commandKey);
  expect(request).toHaveBeenCalledExactlyOnceWith('guides',expect.objectContaining({sections:[],details:expect.objectContaining({
   guideType:'collection',numberOfDays:null,
  })}),undefined,'POST',commandKey);
 });

 it('keeps flag-disabled creation on the existing legacy detail and day writes',async()=>{
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','false');
  const observation={collectionId:'legacy-guide'};
  const intent={collectionId:'legacy-guide',revision:7,commandKey:'legacy-command'};
  createMyCollection.mockResolvedValue({id:'legacy-guide'});
  observeWholeGuide.mockResolvedValue(observation);
  writeDetails.mockResolvedValue(observation);
  prepareIntent.mockReturnValue(intent);
  run.mockImplementation(async (current,execute)=>{
   await execute(current.collectionId,current.revision,current.commandKey,undefined);
   return observation;
  });
  await expect(createTripGuide(itinerary,undefined,commandKey)).resolves.toEqual({collectionId:'legacy-guide'});
  expect(request).not.toHaveBeenCalled();
  expect(createMyCollection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({category:'guides',title:itinerary.title}),expect.any(String),undefined);
  expect(writeDetails).toHaveBeenCalledExactlyOnceWith(intent,expect.objectContaining({guideType:'itinerary',numberOfDays:3}),undefined);
  expect(addMyGuideDay).toHaveBeenCalledTimes(3);
  expect(addMyGuideDay).toHaveBeenCalledWith('legacy-guide',{revision:7},intent.commandKey,undefined);
 });
});
