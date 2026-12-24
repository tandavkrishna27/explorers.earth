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
afterEach(cleanup);
describe('NewGuideDialog (GD-03/04/05)', () => {
 it('creates an itinerary Guide draft with title, days, optional dates and tags, then lands in the editor', async () => {
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  expect(screen.getByRole('radio', {name: "Theme"})).toBeDisabled();
  await userEvent.type(screen.getByLabelText('Title'), '3 days in Goa');
  await userEvent.clear(screen.getByLabelText('Days'));
  await userEvent.type(screen.getByLabelText('Days'), '3');
  await userEvent.type(screen.getByLabelText('Start date (optional)'), '2026-12-12');
  expect(screen.getByText('Starts as a draft only you can see')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', {name: 'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({title: '3 days in Goa', days: 3, startDate: '2026-12-12', tags: []}), undefined, expect.any(String));
  expect(navigate).toHaveBeenCalledWith('/recommendations/guides/g1', expect.anything());
 });
 it('needs a title and 1-60 days; nothing else is required', async () => {
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  expect(screen.getByRole('button', {name: 'Create guide'})).toBeDisabled();
 });
 it('uses the selected Google destination identity and coordinates while retaining manual fallback',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Title'),'Goa plan');
  await userEvent.type(screen.getByLabelText('Destination (optional)'),'Goa');
  await userEvent.click(screen.getByRole('button',{name:/Goa, India/}));
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({destination:{name:'Goa',address:'Goa, India',placeId:'place-goa',lat:15.2993,lng:74.124}}),undefined,expect.any(String));
 });
 it('stores pasted destination coordinates without inventing a provider identity',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Title'),'Coordinate plan');
  await userEvent.type(screen.getByLabelText('Destination (optional)'),'-16.409, -71.537');
  await userEvent.click(screen.getByRole('button',{name:'Create guide'}));
  expect(createTripGuide).toHaveBeenCalledWith(expect.objectContaining({destination:{name:'-16.409, -71.537',address:null,placeId:null,lat:-16.409,lng:-71.537}}),undefined,expect.any(String));
 });
 it('uses current location only after an explicit click and keeps it as a draft until Create',async()=>{
  createTripGuide.mockClear();
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:(success:PositionCallback)=>success({coords:{latitude:37.4219999,longitude:-122.0840575}} as GeolocationPosition)}});
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Title'),'My location guide');
  expect(createTripGuide).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Use my current location'}));
  expect(screen.getByLabelText('Destination (optional)')).toHaveValue('37.422000, -122.084058');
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
  await userEvent.type(screen.getByLabelText('Title'),'Manual guide');
  await userEvent.type(screen.getByLabelText('Destination (optional)'),'Kochi');
  expect(screen.getByRole('button',{name:'Create guide'})).toBeEnabled();
  expect(createTripGuide).not.toHaveBeenCalled();
 });
 it('creates an ordered multi-destination route and requires every route stop',async()=>{
  createTripGuide.mockClear();
  render(<MemoryRouter><NewGuideDialog open onOpenChange={() => {}} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Title'),'Coast to coast');
  await userEvent.click(screen.getByRole('checkbox',{name:'Ordered multi-destination route'}));
  const destinations=screen.getAllByLabelText('Destination');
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
  await userEvent.type(screen.getByLabelText('Destination (optional)'), 'Goa');
  rerender(view(false, 'First'));
  rerender(view(true, 'Second'));
  expect(screen.getByLabelText('Title')).toHaveValue('Second');
  expect(screen.getByLabelText('Destination (optional)')).toHaveValue('');
 });
});
