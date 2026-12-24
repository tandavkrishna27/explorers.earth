import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GuidesClient, type GuideObservation} from '../../api/guidesClient';
import {guideEmptySectionBlocks} from '../../../../../../tunes/shared/explorersGuideContract';
vi.mock('react-i18next', async () => (await import('./i18nMock')).i18nMock);
vi.mock('sonner', () => ({toast: {success: vi.fn(), error: vi.fn()}}));
const section = (id: string, n: number) => ({id, collectionId: 'g1', title: '', description: null, displayOrder: n, blocks: guideEmptySectionBlocks,
 archived: false, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString()});
const ownerFixture={accountId:'a1',generation:1,observedAt:0,collectionId:'g1',revision:4,
 aggregate:{collectionId:'g1',revision:4,details:{guideType:null,multiCity:false,numberOfDays:2,estimatedBudget:null,budgetCurrency:null,budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:null,budgetTier:null,startDate:null,bestTimeToVisit:[],categories:[],tags:[],place:{name:'Goa'},locationEntityId:null,tipsNotes:null},sections:[section('d1',0),section('d2',1)],sectionCount:2,nextCursor:null,coverMediaId:null}};
const ownerOverride=vi.hoisted(()=>({observation:undefined as unknown}));
vi.mock('../../hooks/useGuidesOwner',()=>({invalidateGuides:vi.fn(),useGuidesOwner:()=>({loading:false,error:undefined,refresh:vi.fn(),
 guide:{documentId:'g1',Title:'Goa in two days',Visibility:false},observation:ownerOverride.observation??ownerFixture})}));
vi.mock('../../../../components/controls/PublishPill', () => ({default: ({value}: {value: string}) => <button type="button">{`Status: ${value}`}</button>}));
vi.mock('../../../../components/controls/BottomAddButton', () => ({default: ({label, onClick}: {label: string; onClick: () => void}) => <button type="button" onClick={onClick}>{label}</button>}));
vi.mock('../../../shared/list/ShareTab', () => ({default: () => <div>share-tab</div>}));
vi.mock('../../../shared/list/ManageTab', () => ({default: () => <div>manage-tab</div>}));
vi.mock('../MyListsPanel', () => ({default: () => <aside>panel</aside>}));
vi.mock('../../../shared/list/OwnerListLinks', () => ({LinkedListsUnderItems: ({collectionId, readOnly}: {collectionId: string; readOnly?: boolean}) =>
 <div>{`linked-lists ${collectionId} ${readOnly ? 'read-only' : 'editable'}`}</div>}));
import GuideEditorPage from '../GuideEditorPage';
afterEach(()=>{cleanup();vi.restoreAllMocks();ownerOverride.observation=undefined;});
// jsdom has no scrollIntoView; DayStrip jumps to the selected day with it.
Element.prototype.scrollIntoView = vi.fn();
const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/recommendations/guides/:guideId" element={<GuideEditorPage />} /></Routes></MemoryRouter>);
describe('GuideEditorPage', () => {
 it('shows the header, Plan | Share | Manage and the draft pill; tabs do not remount the plan', async () => {
  at('/recommendations/guides/g1');
  expect(screen.getByRole('heading', {level: 1, name: 'Goa in two days'})).toBeTruthy();
  expect(screen.getByText('Goa · 2 days')).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Status: draft'})).toBeTruthy();
  await userEvent.click(screen.getByRole('tab', {name: 'Share'}));
  expect(screen.getByText('share-tab')).toBeVisible();
  await userEvent.click(screen.getByRole('tab', {name: 'Plan'}));
  expect(screen.getByRole('region', {name: 'Day 1'})).toBeVisible();
 });
 it('Plan shows the guide linked lists read-only (LNK-08)', () => {
  at('/recommendations/guides/g1');
  expect(screen.getByText('linked-lists g1 read-only')).toBeVisible();
 });
 it('loads owner Trips and shows only Trips originating from the current Guide',async()=>{
  const fetchSpy=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({items:[
   {tripId:'t1',title:'Goa weekend',startDate:'2035-01-02',endDate:'2035-01-04',sourceGuideId:'g1',cancelled:false},
   {tripId:'t2',title:'Other Guide',startDate:null,endDate:null,sourceGuideId:'g2',cancelled:true},
  ]}),{status:200,headers:{'Content-Type':'application/json'}}));
  at('/recommendations/guides/g1');
  await userEvent.click(screen.getByRole('tab',{name:'Trips'}));
  expect(await screen.findByRole('link',{name:'Goa weekend'})).toHaveAttribute('href','/recommendations/guides/trips/t1');
  expect(screen.getByText('Planned · 2035-01-02 – 2035-01-04')).toBeVisible();
  expect(screen.queryByText('Other Guide')).toBeNull();
  expect(fetchSpy).toHaveBeenCalledWith('/api/explorers/v1/trips',expect.objectContaining({method:'GET',credentials:'include'}));
 });
 it('uploads a selected cover through the revisioned Guide cover command', async()=>{
  const observe=vi.spyOn(GuidesClient,'observeWholeGuide').mockResolvedValue({} as never);
  vi.spyOn(GuidesClient,'prepareIntent').mockReturnValue({} as never);
  const attach=vi.spyOn(GuidesClient,'attachCover').mockRejectedValue(new Error('cover upload failed'));
  at('/recommendations/guides/g1');
  const file=new File(['image bytes'],'cover.png',{type:'image/png'});
  await userEvent.upload(screen.getByLabelText('Choose Guide cover image'),file);
  expect(observe).toHaveBeenCalledWith('g1');
  expect(attach).toHaveBeenCalledWith({},file);
  expect(screen.getByRole('button',{name:'Change cover image'})).toBeEnabled();
 });
 it('phone bottom button opens the add box for the selected day', async () => {
  at('/recommendations/guides/g1');
  await userEvent.click(screen.getByRole('tab', {name: 'Day 2'}));
  // DayList's own per-day add shares the label; the phone bottom button renders last.
  await userEvent.click(screen.getAllByRole('button', {name: '+ Add to Day 2'}).at(-1)!);
  expect(screen.getByRole('combobox', {name: 'Add to Day 2'})).toBeTruthy();
 });
 it('adds and replaces the selected Experience in the owner Plan and cancels without writing',async()=>{
  const kayak={targetId:'11111111-1111-4111-8111-111111111111',title:'Sunrise kayak',family:'outdoor',revision:2};
  const mosaic={targetId:'22222222-2222-4222-8222-222222222222',title:'Glass mosaic',family:'classes',revision:4};
  const note={kind:'note' as const,localId:'keep-note',timeLabel:null,text:'Bring water'};
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const later={...section('d2',1),blocks:{...blocks,items:[note]}};
  let current={...ownerFixture,collectionRevision:5,legacyRevision:4,aggregate:{...ownerFixture.aggregate,
   sections:[{...section('d1',0),blocks},later]}} as unknown as GuideObservation;
  ownerOverride.observation=current;
  vi.spyOn(GuidesClient,'preparePlanIntent').mockImplementation(observation=>({collectionId:'g1',collectionRevision:observation.collectionRevision!,legacyRevision:4,commandKey:'test'}));
  const write=vi.spyOn(GuidesClient,'writePlan').mockImplementation(async(intent,changes)=>{
   const [change]=changes;
   if(change.type!=='section')throw new Error('Expected a single section change');
   const revision=intent.collectionRevision+1;
   current={...current,collectionRevision:revision,aggregate:{...current.aggregate,revision,
    sections:current.aggregate.sections.map(day=>day.id===change.sectionId?{...day,...change.section}:day)}};
   return current;
  });
  vi.spyOn(globalThis,'fetch').mockImplementation(async(url)=>{
   const path=String(url);
   return path.includes('/experience-catalog?')?Response.json({items:[path.includes('q=Sun')?kayak:mosaic],nextCursor:null}):Response.json({}, {status:404});
  });
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  const day=screen.getByRole('region',{name:'Day 1'});
  await user.click(within(day).getByRole('button',{name:'+ Add to Day 1'}));
  await user.type(screen.getByRole('combobox',{name:'Add to Day 1'}),'Sun');
  await user.click(await screen.findByRole('option',{name:/Sunrise kayak/}));
  const firstAction=await screen.findByRole('button',{name:'Actions for Sunrise kayak'});
  expect(write).toHaveBeenCalledTimes(1);
  const [added]=current.aggregate.sections[0].blocks.items;
  expect(added).toMatchObject({kind:'experience',targetId:kayak.targetId,localId:expect.any(String)});
  const chooseReplacement=async()=>{
   await user.click(firstAction);
   await user.click(screen.getByRole('menuitem',{name:'Edit Experience'}));
   const input=screen.getByRole('combobox',{name:'Search Experiences'});
   expect(input).toHaveFocus();
   await user.type(input,'Glass');
   await user.click(await screen.findByRole('option',{name:/Glass mosaic/}));
   expect(screen.getByRole('status')).toHaveTextContent('Selected: Glass mosaic');
  };
  await chooseReplacement();
  expect(write).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Cancel'}));
  await waitFor(()=>expect(firstAction).toHaveFocus());
  expect(write).toHaveBeenCalledTimes(1);
  await chooseReplacement();
  await user.click(screen.getByRole('button',{name:'Save Experience'}));
  expect(await screen.findByRole('button',{name:'Actions for Glass mosaic'})).toBeVisible();
  expect(write.mock.calls.map(([intent])=>intent.collectionRevision)).toEqual([5,6]);
  expect(current.aggregate.sections[0].blocks.items[0]).toMatchObject({kind:'experience',targetId:mosaic.targetId});
  expect(current.aggregate.sections[0].blocks.items[0].localId).not.toBe(added.localId);
  expect(current.aggregate.sections[1]).toEqual(later);
 });
 it('phone opens My lists in a bottom sheet from the header', async () => {
  // The shared setup's matchMedia matches nothing, i.e. a phone.
  at('/recommendations/guides/g1');
  expect(screen.queryByText('panel')).toBeNull();
  await userEvent.click(screen.getByRole('button', {name: 'My lists'}));
  expect(screen.getByRole('dialog', {name: 'My lists'})).toHaveTextContent('panel');
  await userEvent.click(screen.getByRole('button', {name: 'Done'}));
  expect(screen.queryByRole('dialog', {name: 'My lists'})).toBeNull();
 });
});
