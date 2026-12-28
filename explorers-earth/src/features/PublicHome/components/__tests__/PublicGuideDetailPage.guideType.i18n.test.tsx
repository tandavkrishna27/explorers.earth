import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../../../i18n/index.js';
import ar from '../../../../i18n/resources/ar.json';
import PublicGuideDetailPage from '../PublicGuideDetailPage';

const state = vi.hoisted(() => ({ data: {} as any }));
vi.mock('../../api/usePublicProfileDetail', () => ({ usePublicProfileDetail: () => ({ data: state.data, loading: false, error: null, refetch: vi.fn(), hasMore: false, loadingMore: false, loadMoreError: null, loadMore: vi.fn() }) }));
vi.mock('../../api/usePublicProfileShell', () => ({ usePublicProfileShell: () => ({ loading: false, error: null, refetch: vi.fn() }) }));
vi.mock('../PublicHeaderDescriptorContext', () => ({ usePublicHeaderDescriptor: () => {} }));
vi.mock('../../../../components/SEO', () => ({ default: () => null }));
vi.mock('../useMapsUsable', () => ({ useMapsUsable: () => false }));
vi.mock('../../../../components/GoogleMapsProvider', () => ({
  GoogleMapsProvider: ({children}:{children:ReactNode}) => children,
  withGoogleMapsProvider: (component:unknown) => component,
}));

afterEach(async () => { state.data = {}; await i18n.changeLanguage('en'); });

it('shows the guide type badge in Arabic (UAT-04)', async () => {
  i18n.addResourceBundle('ar', 'translation', ar, true, true);
  await i18n.changeLanguage('ar');
  state.data = { guides: [{ documentId: 'guide-one', Title: 'Fixture guide', slug: 'fixture', Guide_Type: 'Itinerary', Guide_Media: [], guide_sections: [] }] };
  render(<MemoryRouter initialEntries={['/reader/guides/fixture']}><Routes><Route path="/:username/guides/:guideSlug" element={<PublicGuideDetailPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText('خط سير الرحلة')).toBeTruthy();
  expect(screen.queryByText('Itinerary')).toBeNull();
});

function LocationProbe() {
  return <output data-testid="guide-search">{useLocation().search}</output>;
}

function renderGuideRoute(query:string) {
  render(<MemoryRouter initialEntries={['/reader/guides/fixture'+query]}><LocationProbe/><Routes>
    <Route path="/:username/guides/:guideSlug" element={<PublicGuideDetailPage/>}/>
  </Routes></MemoryRouter>);
}

function renderMappedGuide(guideType:string, query='') {
  const mapped=[{id:'s1',name:'River overlook'},{id:'s2',name:'Forest trail'}];
  state.data={guides:[{documentId:'guide-one',Title:'Fixture guide',slug:'fixture',Guide_Type:guideType,
    Number_Of_Days:2,Guide_Media:[],guide_sections:mapped.map(({id,name},index)=>{
      const place={localId:id,name,placeId:'provider-'+id,formattedAddress:'Old Road',
        geometry:{location:{lat:15+index,lng:74}},types:[],photos:[],tips:null,priceLevel:null,
        priceRange:null,source:'manual',verified:false};
      return {documentId:id,Title:index?'Day 2: Trail ideas':'',Sequence:index+1,
        Timeline:{morning:[place]},...(guideType==='Theme'&&{Plan_Items:[{kind:'place',localId:id,timeLabel:null,place}]}),
      };
    }),
  }]};
  renderGuideRoute(query);
}

it('retains both Theme visits and map focus without calendar state or labels', async () => {
  const user=userEvent.setup();
  renderMappedGuide('Theme','?day=day-2&keep=1');
  expect(await screen.findByRole('button',{name:'View details for River overlook'})).toBeVisible();
  expect(screen.getByRole('button',{name:'View details for Forest trail'})).toBeVisible();
  const cover=within(screen.getByRole('banner',{name:'Guide cover'}));
  expect(cover.getByRole('heading',{name:'Fixture guide'})).toBeVisible();
  expect(cover.queryByText(/^(Theme( Guide)?|Collection)$/i)).toBeNull();
  expect(screen.getByRole('heading',{name:'Items'})).toBeVisible();
  expect(screen.getByRole('heading',{name:'Trail ideas'})).toBeVisible();
  expect(screen.queryByRole('navigation',{name:'Guide itinerary days'})).toBeNull();
  expect(screen.queryByText(/^Day \d|^2 days$/i)).toBeNull();
  const openMap=screen.getByRole('button',{name:'Map View'});
  await user.click(openMap);
  expect(screen.getByTestId('guide-search')).toHaveTextContent('?keep=1&view=map');
  const selectedStop=screen.getByRole('button',{name:'River overlook',exact:true});
  expect(screen.getByRole('button',{name:'Forest trail',exact:true})).toBeVisible();
  await user.click(selectedStop);
  expect(selectedStop).toHaveAttribute('aria-pressed','true');
  expect(screen.getByTestId('guide-search')).toHaveTextContent('entry=s1');
  await user.click(screen.getByRole('button',{name:'Back to list'}));
  await waitFor(()=>expect(openMap).toHaveFocus());
  expect(screen.getByTestId('guide-search')).toHaveTextContent('?keep=1&entry=s1');
  expect(screen.getByRole('button',{name:'View details for Forest trail'})).toBeVisible();
});

it.each(['Itinerary','City','Experience'])('keeps calendar navigation and URL selection for %s',async guideType=>{
  renderMappedGuide(guideType,'?day=day-2');
  const rail=await screen.findByRole('navigation',{name:'Guide itinerary days'});
  expect(within(rail).getByRole('button',{name:'Day 2'})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('button',{name:'View details for Forest trail'})).toBeVisible();
  expect(screen.queryByRole('button',{name:'View details for River overlook'})).toBeNull();
});

function practicalGuide(guideType:string, display=true) {
  const place=(id:string,name:string,providerId=id)=>({localId:id,name,placeId:providerId,formattedAddress:'Old Road',
    geometry:{location:{lat:15,lng:74}},types:[],photos:[],tips:null,priceLevel:null,priceRange:null,source:'manual',verified:false});
  const section=(sequence:number,title:string)=>{
    const prefix='p'+sequence;
    const theme=guideType==='Theme';
    const from=place(prefix+'-from','North pier',prefix+'-park');
    const to=place(prefix+'-to','South pier',theme?from.placeId:prefix+'-beach');
    const other=place(prefix+'-unlinked','Unlinked pier',from.placeId);
    const stay=place(prefix+'-stay','Surf hostel');
    const endpointKeys=theme?{fromLocalId:from.localId,toLocalId:to.localId}:{fromPlaceId:from.placeId,toPlaceId:to.placeId};
    return {documentId:prefix,Title:title,Sequence:sequence,
      Timeline:{morning:theme?[other,{...from,tips:'Bring a windbreaker'},to]:[{...from,tips:'Bring a windbreaker'},to]},
      Transport:{segments:[{...endpointKeys,mode:'walk',estimatedMinutes:14,distanceKm:1}]},
      Stay:{accommodations:[stay]},Stay_Checkouts:[{localId:stay.localId,sequence:2}],
    };
  };
  return {documentId:'guide-one',Title:'Fixture guide',slug:'fixture',Guide_Type:guideType,Guide_Media:[],
    publicSections:{stay:display,tips:display,transport:display},
    guide_sections:[section(1,''),section(2,'Day 2: Trail ideas')],
  };
}

it('shows eligible Theme practical content with only undated headings and no checkout day',async()=>{
  const user=userEvent.setup();
  state.data={guides:[practicalGuide('Theme')]};
  renderGuideRoute('?day=day-2&section=stay');
  expect(await screen.findByRole('heading',{name:'Stay'})).toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'Trail ideas'})).toBeInTheDocument();
  expect(screen.getAllByRole('heading',{name:'Surf hostel'})).toHaveLength(2);
  expect(screen.queryByText(/Check out Day|^Day \d/i)).toBeNull();
  await user.click(screen.getByRole('button',{name:'Transport'}));
  expect(screen.getByRole('heading',{name:'Transport'})).toBeVisible();
  expect(screen.getByRole('heading',{name:'Trail ideas'})).toBeVisible();
  expect(screen.getAllByText('North pier')).toHaveLength(2);
  expect(screen.getAllByText('South pier')).toHaveLength(2);
  expect(screen.queryByText(/Unlinked pier|Morning Routes|^Day \d/i)).toBeNull();
  expect(screen.getByTestId('guide-search')).toHaveTextContent('?section=transportation');
  await user.click(screen.getByRole('button',{name:'Tips'}));
  expect(screen.getByRole('heading',{name:'Tips'})).toBeVisible();
  expect(screen.getByRole('heading',{name:'Trail ideas'})).toBeVisible();
  expect(screen.getAllByText('Bring a windbreaker')).toHaveLength(2);
  expect(screen.queryByText(/^Day \d|for this day/i)).toBeNull();
});

it('honors undisclosed Theme practical tabs on direct links',async()=>{
  state.data={guides:[practicalGuide('Theme',false)]};
  renderGuideRoute('?section=stay&day=day-2');
  await waitFor(()=>expect(screen.getByTestId('guide-search')).toBeEmptyDOMElement());
  expect(screen.queryByRole('button',{name:/^(Stay|Transport|Tips)$/})).toBeNull();
  expect(screen.queryByText('Surf hostel')).toBeNull();
});

it('keeps Theme tips copy undated when no section has tips',async()=>{
  const guide=practicalGuide('Theme');
  state.data={guides:[{...guide,guide_sections:[],Tips_Notes:'Bring water.'}]};
  renderGuideRoute('?section=tips&day=day-1');
  expect(await screen.findByText('Bring water.')).toBeVisible();
  expect(screen.queryByText(/for this day/i)).toBeNull();
});

it('keeps dated practical headings, checkout and URL selection for an Itinerary',async()=>{
  const user=userEvent.setup();
  state.data={guides:[practicalGuide('Itinerary')]};
  renderGuideRoute('?day=day-1&section=stay');
  expect(await screen.findByRole('heading',{name:'Day 1',exact:true})).toBeInTheDocument();
  expect(screen.getByText('Check out Day 2')).toBeInTheDocument();
  expect(screen.getAllByRole('heading',{name:'Surf hostel'})).toHaveLength(1);
  await user.click(screen.getByRole('button',{name:'Transport'}));
  expect(screen.getByRole('heading',{name:'Day 1',exact:true})).toBeVisible();
  expect(screen.getByRole('heading',{name:'Morning Routes'})).toBeVisible();
  expect(screen.getByTestId('guide-search')).toHaveTextContent('?day=day-1&section=transportation');
  await user.click(screen.getByRole('button',{name:'Tips'}));
  expect(screen.getByRole('heading',{name:'Day 1',exact:true})).toBeVisible();
  expect(screen.getByText('Bring a windbreaker')).toBeVisible();
});
