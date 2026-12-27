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
  render(<MemoryRouter initialEntries={['/reader/guides/fixture'+query]}><LocationProbe/><Routes>
    <Route path="/:username/guides/:guideSlug" element={<PublicGuideDetailPage/>}/>
  </Routes></MemoryRouter>);
}

it('retains both Theme visits and map focus without calendar state or labels', async () => {
  const user=userEvent.setup();
  renderMappedGuide('Theme','?day=day-2&keep=1');
  expect(await screen.findByRole('button',{name:'View details for River overlook'})).toBeVisible();
  expect(screen.getByRole('button',{name:'View details for Forest trail'})).toBeVisible();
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
