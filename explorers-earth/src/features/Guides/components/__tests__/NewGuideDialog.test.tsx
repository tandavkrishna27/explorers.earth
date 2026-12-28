import {cleanup, render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, describe, expect, it, vi} from 'vitest';
vi.mock('react-i18next', async () => (await import('../../GuideEditor/__tests__/i18nMock')).i18nMock);
const {createTripGuide, navigate, places} = vi.hoisted(() => ({createTripGuide: vi.fn().mockResolvedValue({collectionId: 'g1'}), navigate: vi.fn(),
 places: [{placeId:'place-goa',name:'Goa',formattedAddress:'Goa, India',lat:15.2993,lng:74.124,types:['locality']}]}));
vi.mock('../../api/guideCreation', () => ({createTripGuide}));
vi.mock('../../GuideEditor/GooglePlaceResults',()=>({useGooglePlaceResults:(query:string)=>query.trim().length>=3?places:[]}));
vi.mock('react-router-dom', async (orig) => ({...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate}));
import NewGuideDialog from '../NewGuideDialog';
afterEach(()=>{cleanup();vi.clearAllMocks();vi.unstubAllEnvs();});
describe('NewGuideDialog (GD-03/04/05)', () => {
 it('creates an itinerary Guide draft with title, a destination and no date, then lands in the editor', async () => {
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  expect(screen.getByRole('radio', {name: "Collection"})).toBeDisabled();
  await userEvent.type(screen.getByLabelText('Guide name'), '3 days in Goa');
  await userEvent.clear(screen.getByLabelText('Days'));
  await userEvent.type(screen.getByLabelText('Days'), '3');
  expect(screen.queryByLabelText(/Start date/i)).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Destination'), 'Kochi');
  expect(screen.getByText('Starts as a draft only you can see')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', {name: 'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({title: '3 days in Goa', days: 3, startDate: null, tags: [], destination:expect.objectContaining({name:'Kochi'})}), undefined, expect.any(String));
  expect(navigate).toHaveBeenCalledWith('/recommendations/guides/g1', expect.anything());
 });
 it('blocks a missing or whitespace itinerary destination and makes no write on cancellation', async () => {
  const close=vi.fn();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={close} defaultTitle="My itinerary" /></MemoryRouter>);
  const submit=screen.getByRole('button',{name:'Create guide'});
  expect(submit).toBeDisabled();
  await userEvent.type(screen.getByLabelText('Destination'),'   ');
  expect(submit).toBeDisabled();
  await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
  expect(close).toHaveBeenCalledWith(false);
  expect(createTripGuide).not.toHaveBeenCalled();
 });
 it('allows an undated Collection draft with no destination even after exploring route mode',async()=>{
  vi.stubEnv('VITE_PHASE1_GUIDE_WRITER','true');
  render(<MemoryRouter><NewGuideDialog open onOpenChange={()=>{}} defaultTitle="Coastal ideas" /></MemoryRouter>);
  await userEvent.selectOptions(screen.getByRole('combobox',{name:'Destination type'}),'route');
  await userEvent.click(screen.getByRole('radio',{name:'Collection'}));
  expect(screen.getByRole('radio',{name:'Collection'})).toHaveAccessibleDescription('A list of places and ideas without a day-by-day plan.');
  expect(screen.getByRole('radio',{name:'Itinerary'})).toHaveAccessibleDescription('A day-by-day plan for a destination or route.');
  expect(screen.getByLabelText('Destination (optional)')).toHaveValue('');
  expect(screen.queryByLabelText('Days')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({theme:true,destination:null,startDate:null}),undefined,expect.any(String));
 });
 it('uses the selected Google destination identity and coordinates while retaining manual fallback',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Guide name'),'Goa plan');
  await userEvent.type(screen.getByLabelText('Destination'),'Goa');
  await userEvent.click(screen.getByRole('button',{name:/Goa, India/}));
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({destination:{name:'Goa',address:'Goa, India',placeId:'place-goa',lat:15.2993,lng:74.124}}),undefined,expect.any(String));
 });
 it('stores pasted destination coordinates without inventing a provider identity',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Guide name'),'Coordinate plan');
  await userEvent.type(screen.getByLabelText('Destination'),'-16.409, -71.537');
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({destination:{name:'-16.409, -71.537',address:null,placeId:null,lat:-16.409,lng:-71.537}}),undefined,expect.any(String));
 });
 it('uses current location only after an explicit click and keeps it as a draft until Create',async()=>{
  createTripGuide.mockClear();
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(success:PositionCallback)=>success({coords:{latitude:37.4219999,longitude:-122.0840575}} as GeolocationPosition)}});
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Guide name'),'My location guide');
  expect(createTripGuide).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Use my current location'}));
  expect(screen.getByLabelText('Destination')).toHaveValue('37.422000, -122.084058');
  expect(createTripGuide).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  await waitFor(()=>expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({destination:expect.objectContaining({lat:37.422,lng:-122.084058})}),undefined,expect.any(String)));
 });
 it('shows a useful message when current location is denied and keeps manual entry available',async()=>{
  createTripGuide.mockClear();
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(_success:PositionCallback,failure:PositionErrorCallback)=>failure({code:1,message:'denied'} as GeolocationPositionError)}});
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.click(screen.getByRole('button',{name:'Use my current location'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Check browser permission');
  await userEvent.type(screen.getByLabelText('Guide name'),'Manual guide');
  await userEvent.type(screen.getByLabelText('Destination'),'Kochi');
  expect(screen.getByRole('button',{name:'Create guide'})).toBeEnabled();
  expect(createTripGuide).not.toHaveBeenCalled();
 });
 it('creates an ordered multi-destination route and requires every route stop',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Guide name'),'Coast to coast');
  await userEvent.selectOptions(screen.getByRole('combobox',{name:'Destination type'}),'route');
  const destinations=screen.getAllByLabelText('Destination');
  expect(screen.getByRole('button',{name:'Create guide'})).toBeDisabled();
  await userEvent.type(destinations[0],'Goa');
  await userEvent.type(destinations[1],'Kochi');
  await userEvent.click(screen.getByRole('button',{name:'Add route destination'}));
  const reordered=screen.getAllByLabelText('Destination');
  await userEvent.type(reordered[2],'Mysuru');
  await userEvent.click(screen.getByRole('button',{name:'Move Mysuru up'}));
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({route:[
   expect.objectContaining({name:'Goa'}),expect.objectContaining({name:'Mysuru'}),expect.objectContaining({name:'Kochi'}),
  ],destination:null}),undefined,expect.any(String));
 });
 it('starts fresh on every open and honours the new defaultTitle', async () => {
  const view = (open: boolean, defaultTitle: string) => <MemoryRouter><NewGuideDialog open={open} onOpenChange={() => {}} defaultTitle={defaultTitle} /></MemoryRouter>;
  const {rerender} = render(view(true, 'First'));
  await userEvent.type(screen.getByLabelText('Destination'), 'Goa');
  rerender(view(false, 'First'));
  rerender(view(true, 'Second'));
  expect(screen.getByLabelText('Guide name')).toHaveValue('Second');
  expect(screen.getByLabelText('Destination')).toHaveValue('');
 });
});
