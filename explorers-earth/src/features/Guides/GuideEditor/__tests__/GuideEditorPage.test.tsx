import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {toast} from 'sonner';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GuidesClient, type GuideObservation} from '../../api/guidesClient';
import {guideEmptySectionBlocks,guideReadableBlocksSchema} from '../../../../../../tunes/shared/explorersGuideContract';
import {explorersApiClient,ExplorersApiError} from '../../../../lib/explorersApiClient';
vi.mock('react-i18next',async()=>{
 const {i18nMock}=await import('./i18nMock');
 return {useTranslation:()=>{
  const {t,i18n}=i18nMock.useTranslation();
  return {i18n,t:(key:string,fallback?:string|Record<string,unknown>,values?:Record<string,unknown>)=>
   t(key,typeof fallback==='string'?{...values,defaultValue:fallback}:fallback)};
 }};
});
vi.mock('sonner', () => ({toast: {success: vi.fn(), error: vi.fn()}}));
const section = (id: string, n: number) => ({id, collectionId: 'g1', title: '', description: null, displayOrder: n, blocks: guideEmptySectionBlocks,
 archived: false, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString()});
const ownerFixture={accountId:'a1',generation:1,observedAt:0,collectionId:'g1',revision:4,
 aggregate:{collectionId:'g1',revision:4,details:{guideType:null,multiCity:false,numberOfDays:2,estimatedBudget:null,budgetCurrency:null,budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:null,budgetTier:null,startDate:null,bestTimeToVisit:[],categories:[],tags:[],place:{name:'Goa'},locationEntityId:null,tipsNotes:null},sections:[section('d1',0),section('d2',1)],sectionCount:2,nextCursor:null,coverMediaId:null}};
const ownerOverride=vi.hoisted(()=>({observation:undefined as unknown}));
const mapFixture=vi.hoisted(()=>({usable:true}));
const accessFixture=vi.hoisted(()=>({audience:"private",published:false,publiclyVisible:false}));
vi.mock("../../../Phase1/CollectionAccess",()=>({CollectionAccess:({children}:{children:(value:typeof accessFixture)=>React.ReactNode})=>children(accessFixture)}));
vi.mock('../../hooks/useGuidesOwner',()=>({invalidateGuides:vi.fn(),useGuidesOwner:()=>({loading:false,error:undefined,refresh:vi.fn(),
 guide:{documentId:'g1',Title:'Goa in two days',Description:'A quiet weekend on the coast.',Visibility:false},observation:ownerOverride.observation??ownerFixture})}));
vi.mock('../../../../components/GoogleMapsProvider',()=>({GoogleMapsProvider:({children}:{children:React.ReactNode})=>children}));
vi.mock('../../../PublicHome/components/useMapsUsable',()=>({useMapsUsable:()=>mapFixture.usable}));
vi.mock('@vis.gl/react-google-maps',()=>({
 Map:({children,'aria-label':name}:{children:React.ReactNode;'aria-label':string})=><div role="region" aria-label={name}>{children}</div>,
 AdvancedMarker:({title,onClick}:{title:string;onClick:()=>void})=><button type="button" aria-label={`Map stop: ${title}`} onClick={onClick}/>,
 Pin:()=>null,useMap:()=>null,
}));
vi.mock('../../../../components/controls/PublishPill', () => ({default: ({value}: {value: string}) => <button type="button">{`Status: ${value}`}</button>}));
vi.mock('../../../../components/controls/BottomAddButton', () => ({default: ({label, onClick, hidden}: {label: string; onClick: () => void; hidden?:boolean}) => hidden ? null : <button type="button" onClick={onClick}>{label}</button>}));
vi.mock('../../../shared/list/ShareTab', () => ({default: () => <div>share-tab</div>}));
vi.mock('../../../shared/list/ManageTab',()=>({default:({showLinkedLists=true}:{showLinkedLists?:boolean})=>
 <div data-show-linked-lists={showLinkedLists}>manage-tab</div>}));
vi.mock('../../../shared/lists/NewListDialog',()=>({default:()=>null}));
vi.mock('../MyListsPanel', () => ({default: () => <aside>panel</aside>}));
import GuideEditorPage from '../GuideEditorPage';
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllEnvs();ownerOverride.observation=undefined;mapFixture.usable=true;accessFixture.audience="private";accessFixture.published=false;});
// jsdom has no scrollIntoView; DayStrip jumps to the selected day with it.
Element.prototype.scrollIntoView = vi.fn();
const at=(path:string,client?:QueryClient)=>{
 const route=<MemoryRouter initialEntries={[path]}><Routes><Route path="/recommendations/guides/:guideId" element={<GuideEditorPage />} /></Routes></MemoryRouter>;
 return render(client?<QueryClientProvider client={client}>{route}</QueryClientProvider>:route);
};
function stageVersionedPlan(sections:GuideObservation['aggregate']['sections']){
 let current={...ownerFixture,collectionRevision:5,legacyRevision:4,aggregate:{...ownerFixture.aggregate,sections}} as unknown as GuideObservation;
 ownerOverride.observation=current;
 vi.spyOn(GuidesClient,'preparePlanIntent').mockImplementation(observation=>({collectionId:'g1',collectionRevision:observation.collectionRevision!,legacyRevision:4,commandKey:'test'}));
 const write=vi.spyOn(GuidesClient,'writePlan').mockImplementation(async(intent,changes)=>{
  const [change]=changes;
  if(change.type!=='section')throw new Error('Expected a single section change');
  const blocks=guideReadableBlocksSchema.parse(change.section.blocks);
  const revision=intent.collectionRevision+1;
  current={...current,collectionRevision:revision,aggregate:{...current.aggregate,revision,
   sections:current.aggregate.sections.map(day=>day.id===change.sectionId?{...day,...change.section,blocks}:day)}};
  return current;
 });
 return {write,sections:()=>current.aggregate.sections};
}
describe('GuideEditorPage', () => {
 it('shows the header, Plan | Share | Manage and the draft pill; tabs do not remount the plan', async () => {
  at('/recommendations/guides/g1');
  expect(screen.getByRole('heading', {level: 1, name: 'Goa in two days'})).toBeTruthy();
  expect(screen.getByText('Goa · 2 days')).toBeTruthy();
  expect(screen.getByText('A quiet weekend on the coast.')).toBeVisible();
  expect(document.querySelector('img[src*="/api/explorers/v1/media/"]')).toBeNull();
  expect(screen.getByRole('button', {name: 'Status: draft'})).toBeTruthy();
  await userEvent.click(screen.getByRole('tab', {name: 'Share'}));
  expect(screen.getByText('share-tab')).toBeVisible();
  await userEvent.click(screen.getByRole('tab', {name: 'Plan'}));
  expect(screen.getByRole('region', {name: 'Day 1'})).toBeVisible();
 });
 it('saves the Guide name, description and planning details in one revisioned write',async()=>{
  const original={...ownerFixture,collectionRevision:5,legacyRevision:4,aggregate:{...ownerFixture.aggregate,
   details:{...ownerFixture.aggregate.details,place:{},startDate:'2026-02-14'},
   sections:[{...section('d1',0),blocks:{...guideEmptySectionBlocks,version:'guide-section-blocks/v3'}}],
  }} as unknown as GuideObservation;
  ownerOverride.observation=original;
  vi.spyOn(explorersApiClient,'getMyEditableCollection').mockResolvedValue({detail:{
   title:'Goa in two days',description:'A quiet weekend on the coast.',
  }} as never);
  vi.spyOn(GuidesClient,'preparePlanIntent').mockReturnValue({collectionId:'g1',collectionRevision:5,legacyRevision:4,commandKey:'details'});
  const write=vi.spyOn(GuidesClient,'writePlan').mockImplementation(async(_intent,[change])=>{
   if(change.type!=='details')throw new Error('Expected Guide details');
   return {...original,collectionRevision:6,aggregate:{...original.aggregate,details:change.details}};
  });
  const user=userEvent.setup();at('/recommendations/guides/g1');
  await user.click(screen.getByRole('button',{name:'Edit Guide details'}));
  const form=screen.getByRole('dialog',{name:'Edit Guide details'});
  fireEvent.change(within(form).getByLabelText('Guide name'),{target:{value:'Coastal days'}});
  fireEvent.change(within(form).getByLabelText('Description'),{target:{value:'A new introduction'}});
  fireEvent.change(within(form).getByLabelText('Destination'),{target:{value:'Kochi'}});
  await user.click(within(form).getByRole('button',{name:'Save Guide details'}));
  expect(await screen.findByRole('heading',{level:1,name:'Coastal days'})).toBeVisible();
  expect(screen.getByText('A new introduction')).toBeVisible();
  expect(write).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledWith(expect.objectContaining({collectionRevision:5,legacyRevision:4}),[
   {type:'details',details:expect.objectContaining({place:expect.objectContaining({name:'Kochi'}),startDate:'2026-02-14'})},
   {type:'title',title:'Coastal days',description:'A new introduction'},
  ]);
 });
 it('groups practical entries across days and opens the editor for only the chosen day',async()=>{
  const withTip=(id:string,name:string,tip:string)=>({kind:'place' as const,localId:id,timeLabel:null,place:{
   localId:id,name,placeId:'manual-'+id,formattedAddress:'',geometry:null,photos:[],types:[],source:'manual' as const,verified:false,
   tips:tip,priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,
  }});
  const first={...section('d1',0),title:'Harbor',blocks:guideReadableBlocksSchema.parse({...guideEmptySectionBlocks,
   version:'guide-section-blocks/v3',items:[withTip('visit-a','Ferry terminal','Arrive before noon')]}),};
  const second={...section('d2',1),title:'Forest',blocks:guideReadableBlocksSchema.parse({...guideEmptySectionBlocks,
   version:'guide-section-blocks/v3',items:[withTip('visit-b','Forest trail','Bring water')]}),};
  const plan=stageVersionedPlan([first,second]);
  const user=userEvent.setup();at('/recommendations/guides/g1');
  await user.click(screen.getByRole('tab',{name:'Tips'}));
  expect(within(screen.getByRole('region',{name:'Day 1'})).getByText('Arrive before noon')).toBeVisible();
  const dayTwo=within(screen.getByRole('region',{name:'Day 2'}));
  expect(dayTwo.getByText('Bring water')).toBeVisible();
  await user.click(dayTwo.getByRole('button',{name:'Edit tips'}));
  const editor=within(screen.getByRole('dialog',{name:'Edit tips · Day 2'}));
  expect(screen.getAllByRole('button',{name:'Save visit tip'})).toHaveLength(1);
  fireEvent.change(editor.getByLabelText('Forest trail visit tip'),{target:{value:'Bring two water bottles'}});
  await user.click(editor.getByRole('button',{name:'Save visit tip'}));
  expect(await dayTwo.findByText('Bring two water bottles',{selector:'p'})).toBeVisible();
  expect(plan.write).toHaveBeenCalledWith(expect.anything(),[expect.objectContaining({type:'section',sectionId:'d2'})]);
  expect(plan.sections()[0].blocks.items).toEqual(first.blocks.items);
 });
 it('shows the authoritative restricted audience and opens Share',async()=>{
  accessFixture.audience='link';accessFixture.published=true;
  at('/recommendations/guides/g1');
  await userEvent.click(screen.getByRole('button',{name:'Link only'}));
  expect(screen.getByText('share-tab')).toBeVisible();
 });
 it('renames a versioned day with the revisioned section writer and preserves its identity',async()=>{
  const plan=stageVersionedPlan([{...section('d1',0),blocks:{...guideEmptySectionBlocks,version:'guide-section-blocks/v3'}}]);
  const user=userEvent.setup();at('/recommendations/guides/g1');
  await user.click(screen.getByRole('button',{name:'Day 1 options'}));
  await user.click(screen.getByRole('menuitem',{name:'Rename day'}));
  const title=screen.getByRole('textbox',{name:'Day title'});
  await user.type(title,'Harbor morning');await user.click(screen.getByRole('button',{name:'Save title'}));
  expect(await screen.findByText('Harbor morning')).toBeVisible();
  expect(plan.sections()[0]).toMatchObject({id:'d1',title:'Harbor morning'});
 });
 it('shows the saved owner cover and ordered route, with controls available after image failure',async()=>{
  const coverId='4295fbdf-9129-4e97-8b49-b985b11b2de3';
  const stop=(name:string)=>({Place_Id:name.toLowerCase(),Place_Name:name,Place_Address:'',Geometry:null});
  const place={starting:stop('Goa'),intermediateCities:[{...stop('Gokarna'),id:'on-route',hasDate:false}],ending:stop('Kochi'),isMultiCity:true};
  ownerOverride.observation={...ownerFixture,aggregate:{...ownerFixture.aggregate,coverMediaId:coverId,
   details:{...ownerFixture.aggregate.details,place,multiCity:true}}};
  at('/recommendations/guides/g1');
  expect(screen.getByText('Goa → Gokarna → Kochi · 2 days')).toBeVisible();
  const image=document.querySelector('img[src="/api/explorers/v1/media/'+coverId+'/content"]');
  expect(image).toBeInTheDocument();
  expect(image).toHaveAttribute('alt','');
  fireEvent.error(image!);
  expect(image).not.toBeInTheDocument();
  const cover=screen.getByRole('heading',{name:'Goa in two days'}).closest('header')!;
  const actions=within(cover);
  expect(actions.getByRole('button',{name:'Change cover image'})).toBeEnabled();
  expect(actions.getByRole('button',{name:'Status: draft'})).toBeVisible();
  await userEvent.click(actions.getByRole('button',{name:'Edit Guide details'}));
  expect(screen.getByRole('dialog',{name:'Edit Guide details'})).toBeVisible();
 });
 it('adds the first Theme item without calendar days and retains the draft after a failed save',async()=>{
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','true');
  const item={kind:'note' as const,localId:'first-note',timeLabel:null,text:'Bring a field journal'};
  const observation={...ownerFixture,collectionRevision:5,legacyRevision:4,aggregate:{
   ...ownerFixture.aggregate,details:{...ownerFixture.aggregate.details,guideType:'collection',numberOfDays:null},
   sections:[],sectionCount:0,
  }} as unknown as GuideObservation;
  ownerOverride.observation=observation;
  const updated:GuideObservation={...observation,collectionRevision:6,aggregate:{...observation.aggregate,sectionCount:1,
   sections:[{...section('items',0),blocks:{...guideEmptySectionBlocks,version:'guide-section-blocks/v3',items:[item]}}]}};
  const intent={collectionId:'g1',collectionRevision:5,legacyRevision:4,commandKey:'theme-first'};
  vi.spyOn(GuidesClient,'preparePlanIntent').mockReturnValue(intent);
  let failFirstSave:(error:Error)=>void=()=>{};
  const firstSave=new Promise<GuideObservation>((_resolve,reject)=>{failFirstSave=reject;});
  const write=vi.spyOn(GuidesClient,'writePlan').mockReturnValueOnce(firstSave).mockResolvedValueOnce(updated);
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  expect(screen.queryByRole('heading',{name:/Day 1/})).toBeNull();
  expect(screen.queryByRole('button',{name:/Add day|Add to Day/})).toBeNull();
  const opener=screen.getByRole('button',{name:'Add item',exact:true});
  expect(opener).toHaveAttribute('aria-haspopup','dialog');
  await user.click(opener);
  let dialog=screen.getByRole('dialog',{name:'Add item'});
  expect(dialog).toHaveAttribute('aria-modal','true');
  let picker=within(dialog).getByRole('combobox',{name:'Add item'});
  expect(picker).toHaveFocus();
  await user.type(picker,'Abandoned idea');
  await user.keyboard('{Escape}');
  await waitFor(()=>expect(opener).toHaveFocus());
  expect(screen.queryByRole('dialog',{name:'Add item'})).toBeNull();
  expect(write).not.toHaveBeenCalled();
  await user.click(opener);
  dialog=screen.getByRole('dialog',{name:'Add item'});
  const source=within(dialog).getByRole('combobox',{name:'Add',exact:true});
  expect(within(source).getAllByRole('option').map(option=>option.textContent)).toEqual(
   ['All sources','Place','Experience','My lists','Manual place','Note'],
  );
  await user.selectOptions(source,'note');
  picker=within(dialog).getByRole('combobox',{name:'Add item'});
  expect(picker).toHaveValue('');
  await user.type(picker,item.text);
  await user.click(within(dialog).getByRole('option',{name:/Add as a note/}));
  await waitFor(()=>expect(write).toHaveBeenCalledTimes(1));
  expect(picker).toBeDisabled();
  expect(source).toBeDisabled();
  expect(within(dialog).getByRole('button',{name:'Close dialog'})).toBeDisabled();
  expect(within(dialog).getByRole('button',{name:'Cancel'})).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(dialog).toBeVisible();
  expect(screen.queryByRole('button',{name:'Actions for '+item.text})).toBeNull();
  failFirstSave(new Error('Disposable save failure'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not add this item. Try again.');
  expect(picker).toHaveValue(item.text);
  expect(source).toHaveValue('note');
  expect(screen.queryByRole('button',{name:'Actions for '+item.text})).toBeNull();
  await user.click(within(dialog).getByRole('option',{name:/Add as a note/}));
  expect(await screen.findByText(item.text,{exact:true})).toBeVisible();
  expect(screen.queryByRole('dialog',{name:'Add item'})).toBeNull();
  const expected={type:'firstThemeItem',item:{kind:'note',text:item.text,timeLabel:null}};
  expect(write.mock.calls).toEqual([[intent,[expected]],[intent,[expected]]]);
  await waitFor(()=>expect(screen.getByRole('group',{name:'Items'})).toHaveFocus());
 });
 it('attaches and removes a related list in Plan using observed revisions and keeping its owner link',async()=>{
  const host='11111111-1111-4111-8111-111111111111',linked='22222222-2222-4222-8222-222222222222',linkId='33333333-3333-4333-8333-333333333333';
  const list={id:linked,category:'products',title:'Packing checklist',slug:'packing',visibility:'private',publicationState:'draft',archived:false,coverMediaId:null};
  const card={linkId,direction:'outgoing',role:null,displayOrder:0,collection:list};
  const link={id:linkId,hostCollectionId:host,hostCategory:'guides' as const,linkedCollectionId:linked,linkedCategory:'products' as const,
   role:null,displayOrder:0,createdAt:new Date(0).toISOString()};
  const observation={...ownerFixture,collectionId:host,aggregate:{...ownerFixture.aggregate,collectionId:host}} as unknown as GuideObservation;
  ownerOverride.observation=observation;
  let attached=false,revision=12;
  vi.spyOn(explorersApiClient,'getMyEditableCollection').mockImplementation(async id=>({detail:id===host
   ?{id:host,category:'guides',title:'Goa in two days',categoryRevision:String(revision),linkedLists:attached?[card]:[]}
   :{...list,categoryRevision:'10',linkedLists:[]}} as never));
  vi.spyOn(explorersApiClient,'getAllMyCollections').mockImplementation(async({category})=>({items:category==='products'?[list]:[]} as never));
  const attach=vi.spyOn(explorersApiClient,'attachMyListLink').mockImplementation(async()=>{
   attached=true;revision+=1;return {link,attached:true,revisions:{guides:revision,products:11}};
  });
  const detach=vi.spyOn(explorersApiClient,'detachMyListLink').mockImplementation(async()=>{
   attached=false;revision+=1;return {link,attached:false,revisions:{guides:revision,products:12}};
  });
  const reload=vi.spyOn(GuidesClient,'observeWholeGuide').mockResolvedValue(observation);
  const user=userEvent.setup();
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  at('/recommendations/guides/'+host,client);
  const related=within(await screen.findByRole('region',{name:'Related lists'}));
  await user.click(related.getByRole('button',{name:'Attach'}));
  await user.click(within(screen.getByRole('dialog',{name:'Attach a list'})).getByRole('button',{name:'Cancel'}));
  expect(attach).not.toHaveBeenCalled();
  await user.click(related.getByRole('button',{name:'Attach'}));
  await user.click(await screen.findByRole('option',{name:'Packing checklist'}));
  expect(await related.findByRole('link',{name:'Packing checklist'})).toHaveAttribute('href','/recommendations/products/'+linked);
  expect(attach).toHaveBeenCalledWith(host,{linkedCollectionId:linked,expectedHostRevision:12,expectedLinkedRevision:10,role:null},expect.any(String));
  expect(related.getByRole('combobox',{name:'Role for Packing checklist'})).toBeVisible();
  const detachButton=related.getByRole('button',{name:'Detach Packing checklist'});
  await waitFor(()=>expect(detachButton).toBeEnabled());
  await user.click(detachButton);
  await waitFor(()=>expect(related.queryByRole('link',{name:'Packing checklist'})).toBeNull());
  expect(detach).toHaveBeenCalledWith(host,linkId,13,expect.any(String));
  await waitFor(()=>expect(reload).toHaveBeenCalledTimes(2));
  await user.click(screen.getByRole('tab',{name:'Manage'}));
  expect(screen.getByText('manage-tab')).toHaveAttribute('data-show-linked-lists','false');
  expect(screen.queryByRole('region',{name:'Related lists'})).toBeNull();
 });
 it('loads owner Trips and shows only Trips originating from the current Guide',async()=>{
  const fetchSpy=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({items:[
   {tripId:'t1',title:'Goa weekend',startDate:'2035-01-02',endDate:'2035-01-04',sourceGuideId:'g1',cancelled:false},
   {tripId:'t2',title:'Other Guide',startDate:null,endDate:null,sourceGuideId:'g2',cancelled:true},
  ]}),{status:200,headers:{'Content-Type':'application/json'}}));
  at('/recommendations/guides/g1');
  expect(screen.queryByText('Trips from this Guide')).toBeNull();
  await userEvent.click(screen.getByRole('tab',{name:'Trips'}));
  expect(await screen.findByRole('link',{name:'Goa weekend'})).toHaveAttribute('href','/recommendations/guides/trips/t1');
  const tripLink=screen.getByRole('link',{name:'Goa weekend'});
  expect(tripLink).toHaveTextContent(/Planned · Jan 2.*Jan 4, 2035/);
  expect(within(tripLink).getByText('Open')).toBeVisible();
  expect(screen.queryByText('Other Guide')).toBeNull();
  expect(fetchSpy).toHaveBeenCalledWith('/api/explorers/v1/trips',expect.objectContaining({method:'GET',credentials:'include'}));
 });
 it('uploads a selected cover through the revisioned Guide cover command', async()=>{
  const observe=vi.spyOn(GuidesClient,'observeWholeGuide').mockResolvedValue({} as never);
  vi.spyOn(GuidesClient,'prepareIntent').mockReturnValue({} as never);
  const attach=vi.spyOn(GuidesClient,'attachCover').mockRejectedValue(new Error('cover upload failed'));
  at('/recommendations/guides/g1');
  const file=new File(['image bytes'],'cover.png',{type:'image/png'});
  await userEvent.click(screen.getByRole('button',{name:'Change cover image'}));
  const picker=screen.getByRole('dialog',{name:'Guide cover'});
  await userEvent.upload(within(picker).getByLabelText('Choose Guide cover image'),file);
  expect(attach).not.toHaveBeenCalled();
  await userEvent.click(within(picker).getByRole('button',{name:'Cancel'}));
  expect(attach).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Change cover image'}));
  const reopened=screen.getByRole('dialog',{name:'Guide cover'});
  expect(within(reopened).getByRole('button',{name:'Save cover'})).toBeDisabled();
  await userEvent.upload(within(reopened).getByLabelText('Choose Guide cover image'),file);
  await userEvent.click(within(reopened).getByRole('button',{name:'Save cover'}));
  expect(observe).toHaveBeenCalledWith('g1');
  expect(attach).toHaveBeenCalledWith({},file);
  expect(await within(reopened).findByRole('alert')).toHaveTextContent('cover upload failed');
 });
 it('returns focus to the day card after dismissing its add picker with Escape', async () => {
  at('/recommendations/guides/g1');
  await userEvent.click(screen.getByRole('tab', {name: 'Day 2'}));
  await userEvent.click(within(screen.getByRole('region',{name:'Day 2'})).getByRole('button',{name:'+ Add to Day 2'}));
  expect(screen.getByRole('combobox', {name: 'Add to Day 2'})).toHaveFocus();
  const dialog=screen.getByRole('dialog',{name:'Add to Day 2'});
  await userEvent.selectOptions(within(dialog).getByLabelText('Add',{exact:true}),'manual');
  await userEvent.type(within(dialog).getByLabelText('Place name'),'Unsaved stop');
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', {name: 'Add to Day 2'})).toBeNull();
  expect(screen.queryByText('Unsaved stop')).toBeNull();
  await waitFor(()=>expect(within(screen.getByRole('region',{name:'Day 2'})).getByRole('button',{name:'+ Add to Day 2'})).toHaveFocus());
 });
 it('cancels a v3 Note edit without writing and retries a stale save against the refreshed Plan',async()=>{
  const note={kind:'note' as const,localId:'note-1',timeLabel:'morning',text:'Bring water'};
  const sibling={...note,localId:'note-2',text:'Pack light'};
  const blocks=guideReadableBlocksSchema.parse({...guideEmptySectionBlocks,version:'guide-section-blocks/v3',items:[note,sibling]});
  const day={...section('d1',0),blocks};
  const plan=stageVersionedPlan([day]);
  const observation=ownerOverride.observation as GuideObservation;
  const revisedSibling={...sibling,text:'Pack layers'};
  const refresh=vi.spyOn(GuidesClient,'observeWholeGuide').mockResolvedValue({...observation,collectionRevision:6,
   aggregate:{...observation.aggregate,revision:6,sections:[{...day,blocks:{...blocks,items:[note,revisedSibling]}}]}});
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  const trigger=screen.getByRole('button',{name:'Actions for Bring water'});
  const open=async()=>{
   await user.click(trigger);
   await user.click(screen.getByRole('menuitem',{name:'Edit note'}));
   const input=screen.getByRole('textbox',{name:'Note'});
   expect(input).toHaveFocus();
   expect(input).toHaveValue('Bring water');
   return input;
  };
  await user.type(await open(),' before leaving');
  await user.click(screen.getByRole('button',{name:'Cancel'}));
  expect(plan.write).not.toHaveBeenCalled();
  await waitFor(()=>expect(trigger).toHaveFocus());

  const input=await open();
  await user.clear(input);
  await user.type(input,'Bring tea');
  plan.write.mockRejectedValueOnce(new ExplorersApiError(409,'CONFLICT','Stale note'));
  await user.click(screen.getByRole('button',{name:'Save note'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this note. Try again.');
  expect(screen.getByRole('textbox',{name:'Note'})).toHaveValue('Bring tea');
  expect(screen.getByRole('button',{name:'Actions for Bring water'})).toBe(trigger);
  expect(screen.getByRole('button',{name:'Actions for Pack layers'})).toBeVisible();
  expect(refresh).toHaveBeenCalledWith('g1');
  expect(toast.error).toHaveBeenLastCalledWith(expect.any(String),undefined);
  expect(plan.write).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Save note'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Actions for Bring tea'})).toHaveFocus());
  expect(screen.queryByRole('textbox',{name:'Note'})).toBeNull();
  expect(plan.write).toHaveBeenCalledTimes(2);
  expect(plan.write).toHaveBeenLastCalledWith(expect.objectContaining({collectionRevision:6,legacyRevision:4}),[
   expect.objectContaining({type:'section',sectionId:'d1'}),
  ]);
  expect(plan.sections()[0].blocks.items).toEqual([{...note,text:'Bring tea'},revisedSibling]);
 });
 it('saves a legacy Note through the existing scoped Note command and returns to its action button',async()=>{
  const note={kind:'note' as const,localId:'legacy-note',timeLabel:null,text:'Original note'};
  const day={...section('d1',0),blocks:{...guideEmptySectionBlocks,items:[note]}};
  const before={...ownerFixture,aggregate:{...ownerFixture.aggregate,sections:[day]}} as unknown as GuideObservation;
  const after:GuideObservation={...before,revision:5,aggregate:{...before.aggregate,revision:5,
   sections:[{...day,blocks:{...day.blocks,items:[{...note,text:'Edited note'}]}}]}};
  ownerOverride.observation=before;
  vi.spyOn(GuidesClient,'prepareIntent').mockReturnValue({collectionId:'g1',revision:4,commandKey:'legacy-note-key'});
  vi.spyOn(GuidesClient,'run').mockImplementation(async(intent,call)=>{
   await call(intent.collectionId,intent.revision,intent.commandKey);
   return after;
  });
  const write=vi.spyOn(explorersApiClient,'setMyGuideNoteText').mockResolvedValue({...after.aggregate,id:'g1'} as never);
  const writePlan=vi.spyOn(GuidesClient,'writePlan');
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  await user.click(screen.getByRole('button',{name:'Actions for Original note'}));
  await user.click(screen.getByRole('menuitem',{name:'Edit note'}));
  const input=screen.getByRole('textbox',{name:'Note'});
  await user.clear(input);
  await user.type(input,'Edited note');
  await user.click(screen.getByRole('button',{name:'Save note'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Actions for Edited note'})).toHaveFocus());
  expect(write).toHaveBeenCalledExactlyOnceWith('g1','d1','legacy-note',{revision:4,text:'Edited note'},'legacy-note-key');
  expect(writePlan).not.toHaveBeenCalled();
 });
 it('saves Place and time in one legacy section write and keeps photos, attribution, and repeat visits',async()=>{
  const place={localId:'early-visit',placeId:'same-provider-place',name:'Morning lookout',formattedAddress:'Old track',
   geometry:{location:{lat:15,lng:74}},types:['park'],tips:'Bring binoculars',
   photos:[{mediaId:'4295fbdf-9129-4e97-8b49-b985b11b2de3',fileName:'lookout.jpg',width:400,height:300,aspectRatio:'4:3'}],
   priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'google' as const,verified:true};
  const selected={kind:'place' as const,localId:place.localId,timeLabel:'07:30',place};
  const repeat={...selected,localId:'late-visit',timeLabel:'17:30',place:{...place,localId:'late-visit',name:'Evening lookout'}};
  const blocks={...guideEmptySectionBlocks,items:[selected,repeat],
   transport:{segments:[{fromLocalId:selected.localId,toLocalId:repeat.localId,mode:'walk' as const,distanceKm:2,estimatedMinutes:20}]}};
  const day={...section('d1',0),title:'Coastal stops',description:'Independent visits',blocks};
  const before={...ownerFixture,aggregate:{...ownerFixture.aggregate,sections:[day]}} as unknown as GuideObservation;
  const nextPlace={...place,name:'Clifftop lookout',formattedAddress:'New track',geometry:{location:{lat:16,lng:75}}};
  const nextBlocks={...blocks,items:[{...selected,place:nextPlace,timeLabel:'08:45'},repeat]};
  const after:GuideObservation={...before,revision:5,aggregate:{...before.aggregate,revision:5,sections:[{...day,blocks:nextBlocks}]}};
  ownerOverride.observation=before;
  vi.spyOn(GuidesClient,'prepareIntent').mockReturnValue({collectionId:'g1',revision:4,commandKey:'legacy-place-key'});
  vi.spyOn(GuidesClient,'run').mockImplementation(async(intent,call)=>{
   await call(intent.collectionId,intent.revision,intent.commandKey);
   return after;
  });
  const write=vi.spyOn(explorersApiClient,'writeMyGuideSection').mockResolvedValue({...after.aggregate,id:'g1'} as never);
  const writePlan=vi.spyOn(GuidesClient,'writePlan');
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  const trigger=screen.getByRole('button',{name:'Actions for Morning lookout'});
  const open=async()=>{
   await user.click(trigger);
   await user.click(screen.getByRole('menuitem',{name:'Edit place'}));
   expect(screen.getByLabelText('Place name')).toHaveFocus();
  };
  await open();
  await user.click(screen.getByRole('button',{name:'Cancel'}));
  expect(write).not.toHaveBeenCalled();
  await waitFor(()=>expect(trigger).toHaveFocus());
  await open();
  for(const [label,value] of [['Place name','Clifftop lookout'],['Address (optional)','New track'],['Coordinates (optional)','16, 75'],['Time (optional)','8:45']]){
   const field=screen.getByLabelText(label);
   await user.clear(field);
   await user.type(field,value);
  }
  await user.click(screen.getByRole('button',{name:'Save place'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Actions for Clifftop lookout'})).toHaveFocus());
  expect(screen.getByRole('button',{name:'Actions for Evening lookout'})).toBeVisible();
  expect(write).toHaveBeenCalledExactlyOnceWith('g1','d1',{
   revision:4,title:day.title,description:day.description,blocks:nextBlocks,
  },'legacy-place-key');
  expect(writePlan).not.toHaveBeenCalled();
 });
 it('keeps a failed Place edit open and returns to the same visit after cancel or a saved retry',async()=>{
  const place={localId:'visit-1',placeId:'g-place',name:'Original lookout',formattedAddress:null,geometry:null,types:[],tips:null,photos:[],
   priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'google',verified:true};
  const blocks=guideReadableBlocksSchema.parse({...guideEmptySectionBlocks,version:'guide-section-blocks/v3',
   items:[{kind:'place',localId:'visit-1',timeLabel:null,place}]});
  const plan=stageVersionedPlan([{...section('d1',0),blocks}]);
  at('/recommendations/guides/g1');
  const trigger=screen.getByRole('button',{name:'Actions for Original lookout'});
  const open=async()=>{
   await userEvent.click(trigger);
   await userEvent.click(screen.getByRole('menuitem',{name:'Edit place'}));
   expect(screen.getByLabelText('Place name')).toHaveFocus();
  };
  await open();
  await userEvent.clear(screen.getByLabelText('Place name'));
  await userEvent.type(screen.getByLabelText('Place name'),'Abandoned edit');
  await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
  expect(plan.write).not.toHaveBeenCalled();
  await waitFor(()=>expect(trigger).toHaveFocus());

  await open();
  const placeName=screen.getByLabelText('Place name');
  expect(placeName).toHaveValue('Original lookout');
  await userEvent.clear(placeName);
  await userEvent.type(placeName,'New lookout');
  plan.write.mockRejectedValueOnce(new Error('Temporary failure'));
  await userEvent.click(screen.getByRole('button',{name:'Save place'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this place. Try again.');
  expect(placeName).toHaveValue('New lookout');
  expect(screen.getByRole('button',{name:'Actions for Original lookout'})).toBe(trigger);
  await userEvent.click(screen.getByRole('button',{name:'Save place'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Actions for New lookout'})).toHaveFocus());
  expect(screen.queryByLabelText('Place name')).toBeNull();
  expect(plan.write).toHaveBeenCalledTimes(2);
  expect(plan.sections()[0].blocks.items).toEqual([expect.objectContaining({
   localId:'visit-1',place:{...place,name:'New lookout'},
  })]);
 });
 it('adds and replaces the selected Experience in the owner Plan and cancels without writing',async()=>{
  const kayak={targetId:'11111111-1111-4111-8111-111111111111',title:'Sunrise kayak',family:'outdoor',revision:2};
  const mosaic={targetId:'22222222-2222-4222-8222-222222222222',title:'Glass mosaic',family:'classes',revision:4};
  const note={kind:'note' as const,localId:'keep-note',timeLabel:null,text:'Bring water'};
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const later={...section('d2',1),blocks:{...blocks,items:[note]}};
  const plan=stageVersionedPlan([{...section('d1',0),blocks},later]);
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
  expect(plan.write).toHaveBeenCalledTimes(1);
  const [added]=plan.sections()[0].blocks.items;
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
  expect(plan.write).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Cancel'}));
  await waitFor(()=>expect(firstAction).toHaveFocus());
  expect(plan.write).toHaveBeenCalledTimes(1);
  await chooseReplacement();
  await user.click(screen.getByRole('button',{name:'Save Experience'}));
  expect(await screen.findByRole('button',{name:'Actions for Glass mosaic'})).toBeVisible();
  expect(plan.write.mock.calls.map(([intent])=>intent.collectionRevision)).toEqual([5,6]);
  expect(plan.sections()[0].blocks.items[0]).toMatchObject({kind:'experience',targetId:mosaic.targetId});
  expect(plan.sections()[0].blocks.items[0].localId).not.toBe(added.localId);
  expect(plan.sections()[1]).toEqual(later);
 });
 it('asks before removing an Experience and its linked data, preserving other links on confirmation',async()=>{
  const experience=(localId:string,title:string,targetId:string)=>({kind:'experience' as const,localId,timeLabel:null,targetId,snapshot:{title}});
  const removed=experience('kayak','Sunrise kayak','11111111-1111-4111-8111-111111111111');
  const kept=experience('mosaic','Glass mosaic','22222222-2222-4222-8222-222222222222');
  const last=experience('trail','Guided trail','33333333-3333-4333-8333-333333333333');
  const expense=(localId:string,name:string)=>({localId,placeId:localId,name,priceLevel:null,priceRange:null,customBudget:null,budgetAmount:'12',budgetCurrency:'USD'});
  const keptExpense=expense(kept.localId,kept.snapshot.title);
  const keptLeg={fromLocalId:kept.localId,toLocalId:last.localId,mode:'walk' as const,distanceKm:1,estimatedMinutes:12};
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const,items:[removed,kept,last],
   budget:{entries:[expense(removed.localId,removed.snapshot.title),keptExpense]},transport:{segments:[{...keptLeg,fromLocalId:removed.localId,toLocalId:kept.localId},keptLeg]}};
  const plan=stageVersionedPlan([{...section('d1',0),blocks}]);
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  const action=screen.getByRole('button',{name:'Actions for Sunrise kayak'});
  const askToRemove=async()=>{
   await user.click(action);
   await user.click(screen.getByRole('menuitem',{name:'Remove from guide'}));
   return screen.findByRole('dialog',{name:'Remove Sunrise kayak?'});
  };
  const dialog=await askToRemove();
  expect(dialog).toHaveTextContent('linked costs and transport legs');
  await user.click(within(dialog).getByRole('button',{name:'Cancel'}));
  await waitFor(()=>expect(action).toHaveFocus());
  expect(plan.write).not.toHaveBeenCalled();
  await user.click(within(await askToRemove()).getByRole('button',{name:'Remove from guide'}));
  await waitFor(()=>expect(action).not.toBeInTheDocument());
  expect(plan.write).toHaveBeenCalledTimes(1);
  expect(plan.sections()[0].blocks).toEqual({...blocks,items:[kept,last],budget:{entries:[keptExpense]},transport:{segments:[keptLeg]}});
 });
 it('filters repeated Guide map stops by day and returns to the exact Plan visit with a map fallback',async()=>{
  const place=(localId:string)=>({kind:'place' as const,localId,timeLabel:null,place:{localId,name:'Harbor',placeId:'provider-harbor',
   formattedAddress:null,geometry:{location:{lat:0,lng:0}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,
   budgetAmount:null,budgetCurrency:null,source:'manual' as const,verified:false}});
  const blocks={...guideEmptySectionBlocks,version:'guide-section-blocks/v3' as const};
  const plan=stageVersionedPlan([{...section('d1',0),blocks:{...blocks,items:[place('same-day-one')]}},
   {...section('d2',1),blocks:{...blocks,items:[place('same-day-two')]}}]);
  const user=userEvent.setup();
  at('/recommendations/guides/g1');
  const workspace=within(screen.getByRole('tablist',{name:'Guide workspace'}));
  await user.click(workspace.getByRole('tab',{name:'Map'}));
  const map=within(screen.getByRole('region',{name:'Guide map'}));
  expect(map.getByRole('button',{name:'Map stop: 2 visits at this location'})).toBeVisible();
  const filter=screen.getByRole('combobox',{name:'Filter map by day'});
  await user.selectOptions(filter,'d2');
  await user.click(map.getByRole('button',{name:'Map stop: Harbor'}));
  expect(screen.getByRole('region',{name:'Selected map stop'})).toHaveTextContent('Day 2 · 0, 0');
  await user.click(screen.getByRole('button',{name:'View in Plan'}));
  expect(workspace.getByRole('tab',{name:'Plan'})).toHaveAttribute('aria-selected','true');
  const dayTwo=within(screen.getByRole('region',{name:'Day 2'}));
  const stopRow=dayTwo.getByText('Harbor').closest('li');
  expect(stopRow).toHaveAttribute('id','guide-entry-d2-same-day-two');
  await waitFor(()=>expect(stopRow).toHaveFocus());
  mapFixture.usable=false;
  await user.click(workspace.getByRole('tab',{name:'Map'}));
  expect(screen.getByRole('combobox',{name:'Filter map by day'})).toHaveValue('d2');
  expect(screen.getByRole('region',{name:'Selected map stop'})).toHaveTextContent('Day 2');
  expect(screen.getByText('Map unavailable. Use the mapped-stop list below.')).toBeVisible();
  const mapped=within(screen.getByRole('list',{name:'Mapped Guide stops'}));
  expect(mapped.getAllByRole('button')).toHaveLength(1);
  await user.click(mapped.getByRole('button',{name:'Day 2 · Harbor'}));
  await user.click(screen.getByRole('button',{name:'View in Plan'}));
  await waitFor(()=>expect(stopRow).toHaveFocus());
  expect(plan.write).not.toHaveBeenCalled();
 });
 it('opens the add picker without a separate My lists sheet', async () => {
  at('/recommendations/guides/g1');
  expect(screen.queryByRole('button',{name:'My lists'})).toBeNull();
  await userEvent.click(within(screen.getByRole('region',{name:'Day 1'})).getByRole('button',{name:'+ Add to Day 1'}));
  expect(screen.getByRole('combobox',{name:'Add to Day 1'})).toHaveAttribute('placeholder','Search your lists, places, or type a note');
 });
});
