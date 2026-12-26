import {act, renderHook} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';
const {toast, run, writePlan, preparePlanIntent, observeWholeGuide, api} = vi.hoisted(() => ({toast: {success: vi.fn(), error: vi.fn()}, run: vi.fn(), writePlan: vi.fn(),
 preparePlanIntent:vi.fn((g:{revision:number})=>({collectionId:'g',collectionRevision:g.revision,legacyRevision:2,commandKey:'plan-k'})),observeWholeGuide: vi.fn(),
 api: {addMyGuideDay: vi.fn(), addMyGuideDayItem: vi.fn(), deleteMyGuideDay: vi.fn(), addMyGuideSection: vi.fn()}}));
vi.mock('sonner', () => ({toast}));
vi.mock('react-i18next', async () => (await import('./i18nMock')).i18nMock);
vi.mock('../../../../lib/explorersApiClient', () => ({explorersApiClient: api, ExplorersApiError: class extends Error {constructor(public status: number) {super('x');}}}));
vi.mock('../../api/guidesClient', () => ({GuideRefreshRequired:class extends Error {},GuidesClient: {prepareIntent: (g: {revision: number}) => ({collectionId: 'g', revision: g.revision, commandKey: 'k'}),preparePlanIntent,writePlan,run, observeWholeGuide}}));
import {ExplorersApiError} from '../../../../lib/explorersApiClient';
import {guideEmptySectionBlocks, type GuideDayItem} from '../../../../../../tunes/shared/explorersGuideContract';
import {guideDetailsRevision,useGuidePlan} from '../useGuidePlan';
import {GuideRefreshRequired} from '../../api/guidesClient';

const obs = (revision: number, sections: unknown[]) => ({collectionId: 'g', revision, aggregate: {collectionId: 'g', revision, sections}}) as never;
const planObs=(revision:number,sections:unknown[],nextCursor:string|null=null)=>({collectionId:'g',revision,collectionRevision:revision,legacyRevision:2,
 aggregate:{collectionId:'g',revision,collectionRevision:revision,legacyRevision:2,nextCursor,sections}}) as never;
const note = (localId: string): GuideDayItem => ({kind: 'note', localId, timeLabel: null, text: `n ${localId}`});
const day = (id: string, items: GuideDayItem[], extra: Record<string, unknown> = {}) => ({id, title: `T ${id}`, description: null, blocks: {...guideEmptySectionBlocks, items, ...extra}});
const undoOf = () => (toast.success.mock.calls.at(-1)![1] as {action?: {onClick: () => void}} | undefined)?.action?.onClick;
beforeEach(() => {vi.clearAllMocks(); writePlan.mockReset();});

describe('useGuidePlan', () => {
 it('runs commands one at a time against the latest revision and offers Undo on move', async () => {
  const sections = [{id: 'd1', blocks: guideEmptySectionBlocks}, {id: 'd2', blocks: guideEmptySectionBlocks}];
  run.mockImplementation(async (intent: {revision: number}) => obs(intent.revision + 1, sections));
  const {result} = renderHook(() => useGuidePlan(obs(1, sections)));
  await act(async () => {
   await Promise.all([result.current.moveItem('d1', 'a', 'd2', 0, {fromIndex: 2}), result.current.setTimeLabel('d2', 'a', 'evening')]);
  });
  expect(run.mock.calls.map((c) => c[0].revision)).toEqual([1, 2]);
  expect(toast.success).toHaveBeenCalledWith('Moved to Day 2', expect.objectContaining({action: expect.objectContaining({label: 'Undo'})}));
 });
 it('snaps back and offers Retry when a command fails', async () => {
  run.mockRejectedValueOnce(new Error('offline'));
  const {result} = renderHook(() => useGuidePlan(obs(5, [])));
  await act(async () => { await result.current.removeItem('d1', 'a', {index: 0, item: note('a')}); });
  expect(result.current.guide.revision).toBe(5);
  expect(observeWholeGuide).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({action: expect.objectContaining({label: 'Retry'})}));
 });
 it('re-reads the guide on a 409 so Retry runs on the fresh revision', async () => {
  run.mockRejectedValueOnce(new ExplorersApiError(409, 'CONFLICT' as never, 'x' as never));
  observeWholeGuide.mockResolvedValueOnce(obs(9, []));
  const {result} = renderHook(() => useGuidePlan(obs(5, [])));
  await act(async () => { await result.current.clearDay('d1'); });
  expect(observeWholeGuide).toHaveBeenCalledWith('g');
  expect(result.current.guide.revision).toBe(9);
  run.mockResolvedValueOnce(obs(10, []));
  const retry = (toast.error.mock.calls.at(-1)![1] as {action: {onClick: () => void}}).action.onClick;
  await act(async () => { retry(); await Promise.resolve(); await Promise.resolve(); });
  expect(run.mock.calls.at(-1)![0].revision).toBe(9);
 });
 it('stale_write_preserves_draft when refreshing a page fails', async () => {
  run.mockRejectedValueOnce(new ExplorersApiError(409, 'CONFLICT' as never, 'x' as never));
  observeWholeGuide.mockRejectedValueOnce(new Error('Page two was interrupted'));
  const sections=[day('d1',[note('existing')])];
  const {result}=renderHook(()=>useGuidePlan(obs(5,sections)));
  await act(async()=>{await result.current.setNoteText('d1','existing','Draft edit');});
  expect(result.current.guide.sections).toEqual(sections);
  expect(result.current.incomplete).toBe(true);
 });

 it('refreshes without resending a committed action after a page interruption', async () => {
  run.mockRejectedValueOnce(new GuideRefreshRequired());
  const sections=[day('d1',[note('existing')])];
  const {result}=renderHook(()=>useGuidePlan(obs(5,sections)));
  await act(async()=>{await result.current.setNoteText('d1','existing','Draft edit');});
  expect(result.current.incomplete).toBe(true);
  expect(result.current.guide.sections).toEqual(sections);
  observeWholeGuide.mockResolvedValueOnce(obs(6,sections));
  const retry=(toast.error.mock.calls[0][1] as {action:{onClick:()=>void}}).action.onClick;
  await act(async()=>retry());
  expect(run).toHaveBeenCalledTimes(1);
  expect(result.current.guide.revision).toBe(6);
  expect(result.current.incomplete).toBe(false);
 });

 it('replace swaps the held guide', () => {
  const {result} = renderHook(() => useGuidePlan(obs(1, [])));
  act(() => result.current.replace(obs(3, [])));
  expect(result.current.guide.revision).toBe(3);
 });
 it('refreshes an incomplete paginated v3 observation, then writes and adopts the revisioned complete plan',async()=>{
  const v3={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[{kind:'experience' as const,localId:'exp',timeLabel:null,targetId:'target',snapshot:{title:'Walk'}}]};
  const partial=planObs(4,[{id:'d1',title:'Morning',description:null,blocks:v3}],'cursor-2');
  const complete=planObs(4,[{id:'d1',title:'Morning',description:null,blocks:v3},{id:'d2',title:'Evening',description:null,blocks:v3}]);
  const saved=planObs(5,[{id:'d1',title:'Changed',description:null,blocks:v3},{id:'d2',title:'Evening',description:null,blocks:v3}]);
  observeWholeGuide.mockResolvedValueOnce(complete);
  writePlan.mockResolvedValueOnce(saved);
  const {result}=renderHook(()=>useGuidePlan(partial));
  const changed={...v3,items:[...v3.items,{kind:'note' as const,localId:'n',timeLabel:null,text:'Bring water'}]};
  await act(async()=>{await result.current.saveSectionBlocks('d1',changed as never);});
  expect(observeWholeGuide).toHaveBeenCalledWith('g');
  expect(preparePlanIntent).toHaveBeenCalledWith(complete);
  expect(writePlan).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:4}),[
   expect.objectContaining({type:'section',sectionId:'d1',section:expect.objectContaining({blocks:changed})}),
  ]);
  expect(result.current.guide.revision).toBe(5);
 });
 it('reconciles a stale v3 writer conflict from the complete fresh observation without using legacy commands',async()=>{
  const v3={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[{kind:'experience' as const,localId:'exp',timeLabel:null,targetId:'target',snapshot:{title:'Walk'}}]};
  const before=planObs(4,[{id:'d1',title:'Morning',description:null,blocks:v3}]);
  const fresh=planObs(7,[{id:'d1',title:'Remote edit',description:null,blocks:v3}]);
  writePlan.mockRejectedValueOnce(new ExplorersApiError(409,'CONFLICT' as never,'stale' as never));
  observeWholeGuide.mockResolvedValueOnce(fresh);
  const {result}=renderHook(()=>useGuidePlan(before));
  const changed={...v3,items:[...v3.items,{kind:'note' as const,localId:'n',timeLabel:null,text:'Bring water'}]};
  await act(async()=>{await result.current.saveSectionBlocks('d1',changed as never);});
  expect(result.current.guide.sections[0].title).toBe('Remote edit');
  expect(result.current.guide.revision).toBe(7);
  expect(api.addMyGuideDayItem).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({action:expect.objectContaining({label:'Retry'})}));
 });
 it('prevents a v3 details draft from writing again after a stale revision is refreshed',async()=>{
  const details={categories:['Coastal']} as Parameters<ReturnType<typeof useGuidePlan>['saveDetails']>[0];
  const before=planObs(4,[]),fresh=planObs(5,[]);
  const expectedVersion=guideDetailsRevision(before);
  const options={expectedVersion,identity:{title:'Draft title',description:'Old description'}};
  writePlan.mockRejectedValueOnce(new ExplorersApiError(409,'CONFLICT' as never,'stale' as never));
  observeWholeGuide.mockResolvedValue(fresh);
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{expect(await result.current.saveDetails(details,options)).toBe(false);});
  expect(result.current.guide.revision).toBe(5);
  await act(async()=>{expect(await result.current.saveDetails(details,options)).toBe(false);});
  expect(writePlan).toHaveBeenCalledTimes(1);
  expect(writePlan).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:4}),[
   {type:'details',details},{type:'title',...options.identity},
  ]);
 });
 it('adds a My Lists selection through the v3 revisioned resolver and displays its saved snapshot',async()=>{
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const before=planObs(4,[{id:'d1',title:'One',description:null,blocks}]);
  const ref={recommendationId:'saved-entry',collectionId:'my-list'};
  const item={kind:'listItem' as const,localId:'new-entry',timeLabel:'06:30' as const,
   ref:{...ref,category:'books' as const},snapshot:{title:'Server title',collectionTitle:'My list',geometry:null}};
  writePlan.mockResolvedValueOnce(planObs(5,[{id:'d1',title:'One',description:null,blocks:{...blocks,items:[item]}}]));
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{await result.current.addItem('d1',{kind:'listItem',timeLabel:'06:30',ref},0);});
  expect(writePlan).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:4}),[
   {type:'addOwnedListItem',sectionId:'d1',...ref,timeLabel:'06:30',at:0},
  ]);
  expect(result.current.guide.sections[0].blocks.items).toEqual([item]);
  expect(api.addMyGuideDayItem).not.toHaveBeenCalled();
 });
 it('moves v3 entries with their budget row and keeps source and destination blocks valid',async()=>{
  const item={kind:'experience' as const,localId:'exp',timeLabel:null,targetId:'target',snapshot:{title:'Walk'}};
  const first={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[item],budget:{entries:[{localId:'exp',budgetAmount:'25',budgetCurrency:'USD'}],standalone:[]}};
  const second={...first,items:[],budget:{entries:[],standalone:[]}};
  const before=planObs(4,[{id:'d1',title:'One',description:null,blocks:first},{id:'d2',title:'Two',description:null,blocks:second}]);
  writePlan.mockResolvedValueOnce(planObs(5,[{id:'d1',title:'One',description:null,blocks:second},{id:'d2',title:'Two',description:null,blocks:first}]));
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{await result.current.moveItem('d1','exp','d2',0,{fromIndex:0});});
  const changes=writePlan.mock.calls[0][1];
  expect(changes[0].section.blocks.items).toEqual([]);
  expect(changes[0].section.blocks.budget.entries).toEqual([]);
  expect(changes[1].section.blocks.items).toEqual([item]);
  expect(changes[1].section.blocks.budget.entries).toEqual(first.budget.entries);
  expect(run).not.toHaveBeenCalled();
 });
 it('reorders entries within a v3 day without duplicating them or changing their links', async () => {
  const experience = {kind:'experience' as const,localId:'exp',timeLabel:null,targetId:'target',snapshot:{title:'Walk'}};
  const items = [note('dock'), experience, note('return')];
  const blocks = {...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items,
   budget:{entries:[{localId:'exp',budgetAmount:'25',budgetCurrency:'USD'}],standalone:[]},
   transport:{segments:[{fromLocalId:'dock',toLocalId:'return',mode:'boat',notes:null}]}};
  const originalDay = {id:'d1',title:'One',description:null,blocks};
  const movedUp = {...blocks,items:[items[2],items[0],items[1]]};
  const movedDown = {...blocks,items:[items[0],items[1],items[2]]};
  writePlan.mockResolvedValueOnce(planObs(5,[{...originalDay,blocks:movedUp}]))
   .mockResolvedValueOnce(planObs(6,[{...originalDay,blocks:movedDown}]));
  const before = planObs(4,[originalDay]);
  const {result} = renderHook(() => useGuidePlan(before));

  await act(async () => {await result.current.moveItem('d1','return','d1',0,{fromIndex:2});});
  expect(writePlan).toHaveBeenNthCalledWith(1,expect.objectContaining({collectionRevision:4}),[
   {type:'section',sectionId:'d1',section:{title:'One',description:null,blocks:movedUp}},
  ]);
  expect(result.current.guide.sections[0].blocks.items).toEqual(movedUp.items);

  await act(async () => {await result.current.moveItem('d1','return','d1',2,{fromIndex:0});});
  expect(writePlan).toHaveBeenNthCalledWith(2,expect.objectContaining({collectionRevision:5}),[
   {type:'section',sectionId:'d1',section:{title:'One',description:null,blocks:movedDown}},
  ]);
  expect(result.current.guide.sections[0].blocks.items).toEqual(items);
 });
 it('writes v3 visibility and estimate-consent settings using the revisioned plan path',async()=>{
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const before=planObs(4,[{id:'d1',title:'One',description:null,blocks}]);
  const details={publicSections:{transport:true,stay:false,tips:true},budgetEstimatePublic:false};
  writePlan.mockResolvedValueOnce({...planObs(5,[{id:'d1',title:'One',description:null,blocks}]),aggregate:{...before.aggregate,revision:5,details}});
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{await result.current.saveDetails(details as never);});
  expect(writePlan).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:4}),[{type:'details',details}]);
  expect(run).not.toHaveBeenCalled();
 });
 it('restores authoritative visibility after a failed save and retries only the requested section setting',async()=>{
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const before=planObs(4,[{id:'d1',title:'One',description:null,blocks}]);
  const prior={publicSections:{transport:true,stay:false,tips:true},budgetEstimatePublic:false};
  const next={publicSections:{transport:true,stay:false,tips:false},budgetEstimatePublic:false};
  writePlan.mockRejectedValueOnce(new Error('temporary save failure'))
   .mockResolvedValueOnce({...planObs(5,[{id:'d1',title:'One',description:null,blocks}]),aggregate:{...before.aggregate,revision:5,details:next}});
  const {result}=renderHook(()=>useGuidePlan({...before,aggregate:{...before.aggregate,details:prior}} as never));
  await act(async()=>{await result.current.saveDetails(next as never);});
  expect(result.current.guide.details).toEqual(prior);
  const retry=(toast.error.mock.calls.at(-1)![1] as {action:{onClick:()=>void}}).action.onClick;
  await act(async()=>{retry();await Promise.resolve();await Promise.resolve();});
  expect(result.current.guide.details).toEqual(next);
  expect(writePlan).toHaveBeenCalledTimes(2);
  expect(writePlan.mock.calls[1][1]).toEqual([{type:'details',details:next}]);
  expect(run).not.toHaveBeenCalled();
 });
 it('updates an existing v3 place in place while retaining its visit identity',async()=>{
  const original={localId:'visit-1',placeId:'provider-1',name:'Old name',formattedAddress:'Old address',geometry:{location:{lat:15,lng:74}},types:['park'],tips:null,
   photos:[{id:'photo-1',documentId:'photo-1',url:'/photo.jpg',fileName:'photo.jpg',width:400,height:300,aspectRatio:'4:3'}],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'google' as const,verified:true};
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[{kind:'place' as const,localId:'visit-1',timeLabel:null,place:original}]};
  const before=planObs(4,[{id:'d1',title:'One',description:null,blocks}]);
  writePlan.mockResolvedValueOnce(planObs(5,[{id:'d1',title:'One',description:null,blocks}]));
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{await result.current.setPlace('d1','visit-1',{...original,name:'New name',localId:'different'});});
  expect(writePlan).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:4}),[expect.objectContaining({
   type:'section',sectionId:'d1',section:expect.objectContaining({blocks:expect.objectContaining({items:[expect.objectContaining({localId:'visit-1',place:expect.objectContaining({
    localId:'visit-1',name:'New name',placeId:'provider-1',source:'google',photos:original.photos,
   })})]})}),
  })]);
 });
 it('preserves a published v3 mapped stop when the authoritative writer rejects its removal',async()=>{
  const place={localId:'only-stop',placeId:'provider-1',name:'Harbor',formattedAddress:null,geometry:{location:{lat:15,lng:74}},types:['harbor'],tips:null,
   photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'google' as const,verified:true};
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[{kind:'place' as const,localId:'only-stop',timeLabel:null,place}]};
  const before=planObs(4,[{id:'d1',title:'Day 1',description:null,blocks}]);
  writePlan.mockRejectedValueOnce(Object.assign(new Error('A public itinerary must retain a mapped stop'),{status:409}));
  const {result}=renderHook(()=>useGuidePlan(before));
  await act(async()=>{await result.current.removeItem('d1','only-stop',{index:0,item:blocks.items[0] as never});});
  expect(result.current.guide.sections[0].blocks.items).toHaveLength(1);
  expect(result.current.guide.sections[0].blocks.items[0]).toMatchObject({kind:'place',localId:'only-stop'});
  expect(toast.error).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({action:expect.objectContaining({label:'Retry'})}));
  expect(run).not.toHaveBeenCalled();
 });
 it('blocks a v3 cross-day move that would break a transport segment reference',async()=>{
  const first={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[{kind:'note' as const,localId:'a',timeLabel:null,text:'Dock'},{kind:'note' as const,localId:'b',timeLabel:null,text:'Ferry'}],transport:{segments:[{fromLocalId:'a',toLocalId:'b',mode:'boat',notes:null}]}};
  const second={...first,items:[],transport:{segments:[]}};
  const {result}=renderHook(()=>useGuidePlan(planObs(4,[{id:'d1',title:'One',description:null,blocks:first},{id:'d2',title:'Two',description:null,blocks:second}])));
  await act(async()=>{await result.current.moveItem('d1','a','d2',0,{fromIndex:0});});
  expect(writePlan).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('transport segment'));
 });
 it('offers no Undo when the removed item had a price or a transport segment', async () => {
  const priced = [day('d1', [note('a'), note('b')], {budget: {entries: [{localId: 'a'}]}})];
  run.mockResolvedValue(obs(2, priced));
  const {result} = renderHook(() => useGuidePlan(obs(1, priced)));
  await act(async () => { await result.current.removeItem('d1', 'a', {index: 0, item: note('a')}); });
  expect(toast.success).toHaveBeenLastCalledWith('Removed from guide', undefined);
  await act(async () => { await result.current.removeItem('d1', 'b', {index: 1, item: note('b')}); });
  expect(undoOf()).toBeTypeOf('function');
  const routed = [day('d1', [note('a'), note('b')], {transport: {segments: [{fromLocalId: 'a', toLocalId: 'b'}]}}), day('d2', [])];
  run.mockResolvedValue(obs(2, routed));
  const second = renderHook(() => useGuidePlan(obs(1, routed)));
  await act(async () => { await second.result.current.moveItem('d1', 'b', 'd2', 0, {fromIndex: 1}); });
  expect(toast.success).toHaveBeenLastCalledWith('Moved to Day 2', undefined);
 });
 it('undoes Delete day with the day commands: re-adds the day at its index, then its items', async () => {
  const before = [day('d1', []), day('d2', [note('a'), note('b')])];
  const restored = [day('d1', []), day('n2', [])];
  run.mockImplementation(async (intent: {revision: number}, call: (id: string, r: number, k: string) => Promise<unknown>) => {
   await call('g', intent.revision, 'k');
   return obs(intent.revision + 1, intent.revision === 1 ? [before[0]] : restored);
  });
  const {result} = renderHook(() => useGuidePlan(obs(1, before)));
  await act(async () => { await result.current.deleteDay('d2'); });
  await act(async () => { undoOf()!(); await new Promise((r) => setTimeout(r, 0)); });
  expect(api.addMyGuideSection).not.toHaveBeenCalled();
  expect(api.addMyGuideDay).toHaveBeenCalledWith('g', {revision: 2, at: 1, title: 'T d2'}, 'k');
  expect(api.addMyGuideDayItem.mock.calls.map((c) => [c[1], c[2].item.text, c[2].at])).toEqual([['n2', 'n a', 0], ['n2', 'n b', 1]]);
 });
});
