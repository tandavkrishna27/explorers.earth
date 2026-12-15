import { mockDisabledAccess } from '../../../../shared/list/__tests__/adapterFixture';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {MockedProvider} from '@apollo/client/testing';
import AddPersonPage from '../AddPersonPage';
import PersonListView from '../PersonListView';
import {PeopleClient} from '../../../api/peopleClient';
import useAuthStore from '../../../../../store/store';

// Replaces profile-scrape.integration.test.tsx, which drove /api/people/scrape-profile -
// a path the server does not have and music-security-containment.test.ts asserts stays
// absent. With no enrichment there is nothing to fail, which is the strongest form of
// "enrichment failure must not erase a manual draft".

const fixture = vi.hoisted(() => ({content: {view: {lists: [] as unknown[]}, details: new Map(), observation: {}}, loading: false, error: undefined as Error | undefined, refetch: vi.fn()}));
vi.mock('../../../hooks/usePeopleOwner', () => ({usePeopleOwner: () => ({content: fixture.content, data: {personLists: fixture.content.view.lists}, loading: fixture.loading, error: fixture.error, refetch: fixture.refetch}), invalidatePeople: vi.fn()}));
vi.mock('../../../api/peopleClient', () => ({PeopleClient: {readSectorCatalog:vi.fn(),observeCollection: vi.fn(), prepareManualIntent: vi.fn(), createManual: vi.fn(), upload: vi.fn(), updateRecommendation: vi.fn(), observeRecommendation: vi.fn(), updateCollection: vi.fn(), archiveCollection: vi.fn(), archiveRecommendation: vi.fn(), createCollection: vi.fn(), readCompleteOwner: vi.fn(), setTopPicks: vi.fn(), prepareMembershipIntent: vi.fn(), saveMembership: vi.fn()}}));
vi.mock('../../../../Favorites/components/TiptapEditor', () => ({default: ({value, onChange}: {value: string; onChange: (value: string) => void}) => <textarea aria-label="Note" value={value} onChange={event => onChange(event.target.value)} />}));
vi.mock('sonner', () => ({toast: {success: vi.fn(), error: vi.fn(), loading: vi.fn()}}));

function mount() { return render(<MockedProvider><MemoryRouter initialEntries={['/people/list-1/add']}><Routes><Route path="/people/:listId/add" element={<AddPersonPage />} /><Route path="/recommendations/people/:listId" element={<p>Saved list</p>} /></Routes></MemoryRouter></MockedProvider>); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return {promise, resolve}; }
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const draft = () => vi.mocked(PeopleClient.prepareManualIntent).mock.calls[0][1];
const sectorId='00000000-0000-4000-8000-000000000123';
const catalog=()=>({complete:true,category:'people',state:'CONFIGURED',catalogVersion:2,defaultLocale:'en',requestedLocale:null,items:[{id:sectorId,category:'people',parentId:null,label:'Approved sector',slug:'approved-sector',position:0,resolvedLocale:'en'}],nextCursor:null});
beforeEach(()=>{vi.mocked(PeopleClient.readSectorCatalog).mockResolvedValue(catalog() as never);});
// WP8: a sector is required whenever the catalog offers one.
const chooseSector=async()=>{await screen.findByRole('option',{name:'Approved sector'});fill('Sector',sectorId);};

describe('native manual People', () => {
 beforeEach(() => {
  vi.clearAllMocks(); fixture.loading = false; fixture.error = undefined; fixture.content.view.lists = []; fixture.content.details.clear();
  useAuthStore.getState().login({id: 'u1', documentId: 'u1', username: 'owner',email:'owner@example.invalid',blocked:false, token: 'fixture'}); useAuthStore.setState({accountId: 'a1'});
  vi.mocked(PeopleClient.observeCollection).mockResolvedValue({detail: {id: 'list-1'}} as never);
  vi.mocked(PeopleClient.prepareManualIntent).mockImplementation((parent, d) => ({parent, draft: d, entityKey: 'entity-key', recommendationKey: 'recommendation-key'}) as never);
  vi.mocked(PeopleClient.createManual).mockResolvedValue({id: 'person-1'} as never);
 });
 afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

 it('selects the canonical sector and keeps it in the retry signature',async()=>{
  vi.mocked(PeopleClient.createManual).mockRejectedValueOnce(new Error('Retry save'));
  mount();fill('Full Name','Alex');await screen.findByRole('option',{name:'Approved sector'});fill('Sector',sectorId);
  fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByText('Retry save');
  expect(draft()).toHaveProperty('peopleSectorTermId',sectorId);
  fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByText('Saved list');expect(PeopleClient.prepareManualIntent).toHaveBeenCalledTimes(1);
 });
 it('reports unconfigured sector and saves an unassigned person',async()=>{
  vi.mocked(PeopleClient.readSectorCatalog).mockResolvedValue({...catalog(),state:'UNCONFIGURED',catalogVersion:0,defaultLocale:null,items:[]} as never);
  mount();await screen.findByText('Sector catalog is not configured.');fill('Full Name','Alex');fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByText('Saved list');expect(draft()).not.toHaveProperty('peopleSectorTermId');
 });
 it('restarts catalog loading after a conflict without losing entered fields',async()=>{
  vi.mocked(PeopleClient.readSectorCatalog).mockRejectedValueOnce(new Error('Catalog changed'));
  mount();fill('Full Name','Retained');await screen.findByText('Catalog changed');fireEvent.click(screen.getByRole('button',{name:'Retry loading sectors'}));await screen.findByRole('option',{name:'Approved sector'});expect(screen.getByLabelText('Full Name')).toHaveValue('Retained');
 });
 it('ignores late catalog replies after the owner changes',async()=>{
  const old=deferred<never>();vi.mocked(PeopleClient.readSectorCatalog).mockReturnValueOnce(old.promise).mockResolvedValueOnce({...catalog(),items:[],state:'UNCONFIGURED',catalogVersion:0,defaultLocale:null} as never);
  mount();act(()=>useAuthStore.setState({generation:useAuthStore.getState().generation+1}));await screen.findByText('Sector catalog is not configured.');await act(async()=>old.resolve(catalog() as never));expect(screen.queryByRole('option',{name:'Approved sector'})).not.toBeInTheDocument();
 });
 it.each(['category','child','unknown'])('refuses a forged %s sector choice before dispatch',async kind=>{
  if(kind!=='unknown')vi.mocked(PeopleClient.readSectorCatalog).mockResolvedValue({...catalog(),items:[{...catalog().items[0],...(kind==='category'?{category:'places'}:{parentId:'root-id'})}]} as never);
  mount();fill('Full Name','Retained');await waitFor(()=>expect(screen.queryByText('Loading sectors…')).not.toBeInTheDocument());
  const forgedId=kind==='unknown'?'00000000-0000-4000-8000-000000000999':sectorId;
  const select=screen.getByLabelText('Sector') as HTMLSelectElement;const option=document.createElement('option');option.value=forgedId;option.text='Forged';select.add(option);fill('Sector',forgedId);
  fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByText('Reload sectors and choose an available sector before saving');expect(PeopleClient.prepareManualIntent).not.toHaveBeenCalled();expect(PeopleClient.createManual).not.toHaveBeenCalled();
 });

 it('creates a person from the owner-entered fields, with the link under both keys', async () => {
  mount(); await chooseSector();
  fill('Full Name', 'Alex Lee'); fill('Profile link', 'https://x.com/alex');
  fill('Handle / Username', 'alexlee');
  fill('Headline / Role', 'Designer'); fill('Location', 'Lisbon');
  fill('Note', '<p>Great eye</p>');
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByText('Saved list');
  expect(draft()).toMatchObject({title: 'Alex Lee', usernameHandle: 'alexlee', headline: 'Designer',
   locationText: 'Lisbon', externalFollowerCountText: null, userRating: null, primaryPlatform: 'twitter',
   // Keyed under both so the projection can resolve a primary either way.
   socialUrls: {primary: 'https://x.com/alex', twitter: 'https://x.com/alex'}});
 });

 it('requires the name and a sector; every other column is nullable', async () => {
  mount();
  expect(screen.getByRole('button', {name: 'Save'})).toBeDisabled();
  fill('Full Name', 'Just A Name');
  await screen.findByRole('option',{name:'Approved sector'});
  expect(screen.getByRole('button', {name: 'Save'})).toBeDisabled();
  fill('Sector', sectorId);
  expect(screen.getByRole('button', {name: 'Save'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByText('Saved list');
  expect(draft()).toMatchObject({title: 'Just A Name', usernameHandle: null, headline: null,
   locationText: null, primaryPlatform: null, socialUrls: {}, skillsTags: [], externalFollowerCountText: null});
 });

 it('shows X for a detected twitter link and renders no platform select', async () => {
  mount(); await chooseSector();
  fill('Profile link', 'https://twitter.com/alex');
  expect(screen.getByText('X', {selector: '[data-detected-platform]'})).toBeInTheDocument();
  expect(screen.queryByLabelText('Platform')).toBeNull();
 });

 it('reports a malformed profile address before dispatching, and keeps the draft', async () => {
  mount(); await chooseSector(); fill('Full Name', 'Bad Link'); fill('Profile link', 'notaurl');
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a web address starting with http');
  expect(screen.getByRole('button', {name: 'Save'})).toBeDisabled();
  expect(PeopleClient.observeCollection).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Full Name')).toHaveValue('Bad Link');
  fill('Profile link', 'https://example.com/ok');
  await waitFor(() => expect(screen.getByRole('button', {name: 'Save'})).toBeEnabled());
 });

 it('collects distinct skills up to the stored bound', async () => {
  mount(); await chooseSector(); fill('Full Name', 'Tagged');
  for (const tag of ['design', 'type', 'design']) { fill('Skills', tag); fireEvent.keyDown(screen.getByLabelText('Skills'), {key: 'Enter'}); }
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByText('Saved list');
  expect(draft()).toMatchObject({skillsTags: ['design', 'type']});
 });

 it('waits for uploaded snapshot readiness before saving', async () => {
  const upload = deferred<{id: string}>(); vi.mocked(PeopleClient.upload).mockReturnValue(upload.promise as never);
  mount(); await chooseSector(); fill('Full Name', 'Shot');
  fireEvent.change(screen.getByLabelText('Photos'), {target: {files: [new File(['bytes'], 'shot.png', {type: 'image/png'})]}});
  expect(screen.getByRole('button', {name: 'Save'})).toBeDisabled();
  await act(async () => upload.resolve({id: 'media-1'}));
  await waitFor(() => expect(screen.getByRole('button', {name: 'Save'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByText('Saved list');
  expect(draft()).toMatchObject({mediaIds: ['media-1']});
 });

 it('preserves every typed field when the save fails and retries the same intent', async () => {
  vi.mocked(PeopleClient.createManual).mockRejectedValueOnce(new Error('Temporarily unavailable')).mockResolvedValueOnce({id: 'person-1'} as never);
  mount(); await chooseSector(); fill('Full Name', 'Retained'); fill('Headline / Role', 'Retained role');
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Full Name')).toHaveValue('Retained');
  expect(screen.getByLabelText('Headline / Role')).toHaveValue('Retained role');
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await screen.findByText('Saved list');
  expect(PeopleClient.prepareManualIntent).toHaveBeenCalledTimes(1);
  expect(vi.mocked(PeopleClient.createManual).mock.calls[0][0]).toBe(vi.mocked(PeopleClient.createManual).mock.calls[1][0]);
 });

 it('cannot create a person once the account is replaced while the parent read is pending', async () => {
  const parent = deferred<never>(); vi.mocked(PeopleClient.observeCollection).mockReturnValue(parent.promise);
  mount(); await chooseSector(); fill('Full Name', 'Old owner');
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  act(() => useAuthStore.getState().logout());
  await act(async () => parent.resolve({detail: {id: 'list-1'}} as never));
  expect(PeopleClient.prepareManualIntent).not.toHaveBeenCalled();
  expect(PeopleClient.createManual).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Full Name')).toHaveValue('');
 });

 it('publishes the list from the publish pill without a per-recommendation publish control', async () => {
  mockDisabledAccess('list-1');
  const person = {documentId: 'person-a', name: 'Manual Person', full_name: 'Manual Person', username_handle: null, headline: null,
   location: null, avatar_path: null, media_details: null, primary_platform: null, social_urls: {}, skills_tags: null,
   user_recommendation_note: '', user_rating: null, is_pinned: false, pin_order: null, display_order: 0,
   person_list: {documentId: 'list-1', List_Name: 'Published list', slug: 'published'}, person_category: null};
  fixture.content.view.lists = [{documentId: 'list-1', List_Name: 'Draft list', slug: 'published', Visibility: false, top_picks_heading: null, recommended_people: [person], account: {documentId: 'a1', username: 'owner'}}];
  const observed = {detail: {id: 'list-1', revision: 1, category: 'people'}};
  vi.mocked(PeopleClient.observeCollection).mockResolvedValue(observed as never);
  vi.mocked(PeopleClient.updateCollection).mockResolvedValue({} as never);
  render(<MockedProvider><MemoryRouter initialEntries={['/recommendations/people/list-1']}><Routes><Route path="/recommendations/people/:listId" element={<PersonListView />} /></Routes></MemoryRouter></MockedProvider>);
  // LP-04: the per-recommendation publish row is gone; publication is the list's.
  expect(screen.queryByText(/Recommendation is/)).toBeNull();
  expect(screen.queryByRole('button', {name: 'Publish Manual Person'})).toBeNull();
  fireEvent.click(document.querySelector('[aria-haspopup="menu"]')!);
  fireEvent.click(screen.getByRole('menuitemradio', {name: /public/i}));
  await waitFor(() => expect(PeopleClient.updateCollection).toHaveBeenCalledWith(observed, {visibility: 'public', publicationState: 'published'}, expect.any(String), expect.any(AbortSignal)));
  expect(PeopleClient.updateRecommendation).not.toHaveBeenCalled();
 });
});

describe('manual People edit', () => {
 function editElement() { return <MockedProvider><MemoryRouter initialEntries={['/people/list-1/edit/person-a']}><Routes><Route path="/people/:listId/edit/:personId" element={<AddPersonPage />} /><Route path="/recommendations/people/:listId" element={<p>Saved list</p>} /></Routes></MemoryRouter></MockedProvider>; }
 function loaded(mediaIds: string[] = []) {
  const person = {documentId: 'person-a', name: 'Alex Lee', full_name: 'Alex Lee', username_handle: 'alexlee', headline: 'Designer',
   location: 'Lisbon', avatar_path: null, media_details: null, primary_platform: 'twitter', platform: 'x',
   social_urls: {twitter: 'https://example.com/alex'}, profile_url: 'https://example.com/alex',
   skills_tags: ['design'], follower_count: '12.4k', user_recommendation_note: '<p>Note</p>', user_rating: 7,
   is_pinned: false, pin_order: null, display_order: 0, person_list: null, person_category: null};
  fixture.content.view.lists = [{documentId: 'list-1', recommended_people: [person]}];
  fixture.content.details.set('person-a', {detail: {id: 'person-a', revision: 1, category: 'people', mediaIds,
   peopleSector: {sector: {id: sectorId, slug: 'approved-sector', label: 'Approved sector', unavailable: false}, catalogState: 'CONFIGURED', catalogVersion: 2, defaultLocale: 'en', selectionUnavailable: false}}});
  fixture.content = {...fixture.content}; fixture.loading = false; fixture.error = undefined;
 }
 beforeEach(() => { vi.clearAllMocks(); fixture.content = {view: {lists: []}, details: new Map(), observation: {}}; fixture.loading = false; fixture.error = undefined; useAuthStore.getState().login({id: 'u1', documentId: 'u1', username: 'owner',email:'owner@example.invalid',blocked:false, token: 'fixture'}); useAuthStore.setState({accountId: 'a1'}); });
 afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

 it('hydrates a sector from the owner read and omits untouched assignments',async()=>{
  loaded();fixture.content.details.get('person-a').detail.peopleSector={sector:{id:sectorId,slug:'approved-sector',label:'Approved sector',unavailable:false},catalogState:'CONFIGURED',catalogVersion:2,defaultLocale:'en',selectionUnavailable:false};
  render(editElement());await screen.findByRole('option',{name:'Approved sector'});expect(screen.getByLabelText('Sector')).toHaveValue(sectorId);
  fireEvent.click(screen.getByRole('button',{name:'Save'}));await waitFor(()=>expect(PeopleClient.updateRecommendation).toHaveBeenCalled());expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).not.toHaveProperty('peopleSectorTermId');
 });
 it.each(['clear','replace'])('allows %s of an unavailable existing sector even with no configured catalog',async action=>{
  loaded();fixture.content.details.get('person-a').detail.peopleSector={sector:{id:'old-sector',slug:'stored-slug',label:null,unavailable:true},catalogState:'UNCONFIGURED',catalogVersion:0,defaultLocale:null,selectionUnavailable:true};
  if(action==='clear')vi.mocked(PeopleClient.readSectorCatalog).mockResolvedValue({...catalog(),state:'UNCONFIGURED',catalogVersion:0,defaultLocale:null,items:[]} as never);
  render(editElement());await screen.findByText(action==='clear'?'Sector catalog is not configured.':'Existing sector is unavailable.');expect(screen.getByLabelText('Sector')).toHaveValue('old-sector');expect(screen.getByRole('option',{name:'stored-slug (unavailable)'})).toBeInTheDocument();
  fill('Sector',action==='clear'?'':sectorId);fireEvent.click(screen.getByRole('button',{name:'Save'}));await waitFor(()=>expect(PeopleClient.updateRecommendation).toHaveBeenCalled());expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).toHaveProperty('peopleSectorTermId',action==='clear'?null:sectorId);
 });

 // Without rehydration the form starts with no media and saves mediaIds: [], silently
 // detaching every snapshot the owner already uploaded.
 it('keeps previously uploaded snapshots through a re-edit', async () => {
  const existing = '22222222-3333-4444-5555-666666666666';
  loaded([existing]); render(editElement());
  expect(await screen.findByAltText('Person photo')).toHaveAttribute('src', `/api/explorers/v1/media/${existing}/content`);
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await waitFor(() => expect(PeopleClient.updateRecommendation).toHaveBeenCalledTimes(1));
  expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).toMatchObject({mediaIds: [existing]});
 });

 it('saves snapshots in the order the owner arranged them', async () => {
  const [a, b] = ['22222222-3333-4444-5555-666666666661', '22222222-3333-4444-5555-666666666662'];
  loaded([a, b]); render(editElement());
  await screen.findAllByAltText('Person photo');
  fireEvent.click(screen.getByRole('button', {name: 'Move Photo 2 up'}));
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await waitFor(() => expect(PeopleClient.updateRecommendation).toHaveBeenCalledTimes(1));
  expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).toMatchObject({mediaIds: [b, a]});
 });

 // Skills are a plain tag input (WP8): added in typing order, no reordering control.
 it('appends skills in the order they are added', async () => {
  loaded(); render(editElement());
  await screen.findByLabelText('Full Name');
  for (const tag of ['writing', 'research']) { fireEvent.change(screen.getByLabelText('Skills'), {target: {value: tag}}); fireEvent.keyDown(screen.getByLabelText('Skills'), {key: 'Enter'}); }
  await screen.findByRole('option',{name:'Approved sector'});
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await waitFor(() => expect(PeopleClient.updateRecommendation).toHaveBeenCalledTimes(1));
  expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).toMatchObject({displayOverrides: {skillsTags: ['design', 'writing', 'research']}});
 });

 it('keeps the stored platform while the stored link is unchanged, and shows no follower field', async () => {
  loaded(); vi.mocked(PeopleClient.updateRecommendation).mockResolvedValue({} as never); render(editElement());
  expect(await screen.findByLabelText('Full Name')).toHaveValue('Alex Lee');
  // example.com would detect as a website; the stored twitter is kept and labelled X.
  expect(screen.getByText('X', {selector: '[data-detected-platform]'})).toBeInTheDocument();
  expect(screen.getByLabelText('Profile link')).toHaveValue('https://example.com/alex');
  expect(screen.getByLabelText('Handle / Username')).toHaveValue('alexlee');
  expect(screen.queryByLabelText('Followers')).toBeNull();
  await screen.findByRole('option',{name:'Approved sector'});
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await waitFor(() => expect(PeopleClient.updateRecommendation).toHaveBeenCalledTimes(1));
  expect(vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1]).toMatchObject({userRating: null, displayOverrides: {primaryPlatform: 'twitter', externalFollowerCountText: null,
   socialUrls: {primary: 'https://example.com/alex', twitter: 'https://example.com/alex'}}});
 });

 it('never sends the handle as a display override', async () => {
  loaded(); vi.mocked(PeopleClient.updateRecommendation).mockResolvedValue({} as never);
  render(editElement());
  fireEvent.change(await screen.findByLabelText('Full Name'), {target: {value: 'Renamed'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  await waitFor(() => expect(PeopleClient.updateRecommendation).toHaveBeenCalledTimes(1));
  const patch = vi.mocked(PeopleClient.updateRecommendation).mock.calls[0][1] as {displayOverrides: Record<string, unknown>};
  expect(patch.displayOverrides).not.toHaveProperty('usernameHandle');
  expect(patch.displayOverrides.title).toBe('Renamed');
  expect(patch.displayOverrides.headline).toBe('Designer');
 });

 it('waits for owner hydration instead of exposing blank editable controls', async () => {
  fixture.loading = true; const view = render(editElement());
  expect(screen.getByRole('status')).toHaveTextContent('Loading person');
  expect(screen.queryByLabelText('Full Name')).not.toBeInTheDocument();
  loaded(); view.rerender(editElement());
  expect(await screen.findByLabelText('Full Name')).toHaveValue('Alex Lee');
 });

 it('preserves an unsaved edit on a background refresh and refuses to rebase its observation', async () => {
  loaded(); const original = fixture.content.details.get('person-a'); const view = render(editElement());
  fireEvent.change(await screen.findByLabelText('Full Name'), {target: {value: 'My unsaved edit'}});
  fixture.content = {view: {lists: []}, details: new Map(), observation: {}}; fixture.error = new Error('Refresh unavailable');
  view.rerender(editElement());
  expect(screen.getByLabelText('Full Name')).toHaveValue('My unsaved edit');
  loaded(); fixture.content.details.set('person-a', {detail: {id: 'person-a', revision: 2, category: 'people'}});
  view.rerender(editElement());
  expect(screen.getByLabelText('Full Name')).toHaveValue('My unsaved edit');
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reload the person before saving');
  expect(PeopleClient.updateRecommendation).not.toHaveBeenCalled();
  expect(fixture.content.details.get('person-a')).not.toBe(original);
 });
});
