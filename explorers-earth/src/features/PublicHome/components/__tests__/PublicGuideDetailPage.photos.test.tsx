import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PublicGuideDetailPage from '../PublicGuideDetailPage';
import { mergePublicPage } from '../../api/publicProfilePagination';
import {PublicCategoryThemeProvider} from '../PublicCategoryThemeContext';
const state = vi.hoisted(() => ({ data: {} as any, seen: { journey: [] as any[], stay: [] as any[], map: [] as any[], transportVisibility: [] as boolean[] } }));
vi.mock('../../api/usePublicProfileDetail', () => ({ usePublicProfileDetail: () => ({ data: state.data, loading: false, error: null, refetch: vi.fn(), hasMore: false, loadingMore: false, loadMoreError: null, loadMore: vi.fn() }) }));
vi.mock('../../api/usePublicProfileShell', () => ({ usePublicProfileShell: () => ({ loading: false, error: null, refetch: vi.fn() }) }));
vi.mock('../PublicHeaderDescriptorContext', () => ({ usePublicHeaderDescriptor: () => {} }));
vi.mock('../../../../components/SEO', () => ({ default: () => null }));
vi.mock('../PublicGuideViews/DayNavigationView', () => ({ default: ({ sections, transportVisible }: any) => { state.seen.journey.push(sections); state.seen.transportVisibility.push(transportVisible); return <div>journey child</div>; } }));
vi.mock('../PublicGuideViews/PublicGuideStayView', () => ({ default: ({ sections }: any) => { state.seen.stay.push(sections); return <div>stay child</div>; } }));
vi.mock('../PublicGuideViews/GuideMapView', () => ({ default: ({ sections, onCloseMap }: any) => { state.seen.map.push(sections); return <button onClick={onCloseMap}>close fixture map</button>; } }));
const media = '11111111-1111-4111-8111-111111111111';
const place = (localId: string) => ({ localId, placeId: 'shared-provider', name: localId, formattedAddress: 'Street', geometry: { location: { lat: 15, lng: 74 } }, types: [], tips: null, photos: [{ mediaId: media, fileName: localId, width: 800, height: 600, aspectRatio: '4:3' }], priceLevel: null, priceRange: null, customBudget: null, budgetAmount: null, budgetCurrency: null, source: 'manual', verified: false });
const section = (id: string, Sequence: number) => ({ documentId: id, Sequence, Title: id, Timeline: { morning: [place(`${id}-morning`)], afternoon: [place(`${id}-afternoon`)], evening: [place(`${id}-evening`)] }, Stay: { accommodations: [place(`${id}-stay`)] }, Recommendation_Activity: { activities: [place(`${id}-activity`)] } });
const payload = (sections: unknown[]) => ({ guides: [{ documentId: 'guide-one', Title: 'Fixture guide', slug: 'fixture', Guide_Media: [], guide_sections: sections }] });
function freeze<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function LocationProbe() { const location = useLocation(); return <output data-testid="guide-location">{location.search}</output>; }
function tree(entry='/reader/guides/fixture') { return <PublicCategoryThemeProvider styles={{'--category-page':'#102030','--category-card':'#203040','--category-panel':'#304050',
  '--category-text':'#F1F5F9','--category-muted':'#CBD5E1','--category-control-border':'#506070','--category-accent':'#1464D2','--category-accent-ink':'#FFFFFF','--category-focus':'#7DD3FC'}}>
  <MemoryRouter initialEntries={[entry]}><LocationProbe /><Routes><Route path="/:username/guides/:guideSlug" element={<PublicGuideDetailPage />} /></Routes></MemoryRouter>
 </PublicCategoryThemeProvider>; }
function inspect(sections: any[], ids: string[]) {
  expect(sections.map((value: any) => value.documentId)).toEqual(ids);
  for (const item of sections) for (const [block, key, suffix] of [['Timeline', 'morning', 'morning'], ['Timeline', 'afternoon', 'afternoon'], ['Timeline', 'evening', 'evening'], ['Stay', 'accommodations', 'stay'], ['Recommendation_Activity', 'activities', 'activity']]) {
    expect(item[block][key][0]).toMatchObject({ id: `${item.documentId}-${suffix}`, place_id: 'shared-provider', geometry: { location: { lat: 15, lng: 74 } }, photos: [{ documentId: media, url: `/api/explorers/v1/media/${media}/content`, fileName: `${item.documentId}-${suffix}`, width: 800, height: 600, aspectRatio: '4:3' }] });
  }
}
async function freshChild(kind: keyof typeof state.seen, previousCount: number) {
  await waitFor(() => {
    expect(state.seen[kind].length).toBeGreaterThan(previousCount);
    if (kind === 'map') expect(screen.getByRole('button', { name: 'close fixture map' })).toBeTruthy();
    else expect(screen.getByText(`${kind} child`)).toBeTruthy();
  });
}
async function visitChildren() {
  const stayCount = state.seen.stay.length;
  fireEvent.click(screen.getByText('Stay'));
  await freshChild('stay', stayCount);
  const mapCount = state.seen.map.length;
  fireEvent.click(screen.getByRole('button', { name: 'Map View' }));
  await freshChild('map', mapCount);
}
afterEach(() => { state.seen = { journey: [], stay: [], map: [], transportVisibility: [] }; state.data = {}; vi.clearAllMocks(); });
describe('PublicGuideDetailPage photo boundary', () => {
  it('passes the server-projected Transport disclosure into Journey rendering', async () => {
    state.data = freeze({ guides: [{ ...payload([section('one', 1)]).guides[0],
      publicSections: { transport: false, stay: true, tips: true },
    }] });
    const initialJourneyCount=state.seen.journey.length;
    render(tree());
    await freshChild('journey', initialJourneyCount);
    expect(state.seen.transportVisibility.at(-1)).toBe(false);
  });

  it('keeps related posts from older projections hidden and shows independent Tips days when enabled', async () => {
    const dayTip={localId:'ferry-tip',title:'Early ferry',scope:'Before departure',advice:'Bring a printed ticket'};
    const blankDay={...section('ferry-day',2),Timeline:{morning:[],afternoon:[],evening:[]},Day_Tips:[dayTip]};
    const guide={...payload([section('one',1),blankDay]).guides[0],Related_Post_Url:'https://example.org/reel?post=5',
      publicSections:{transport:true,stay:true,tips:true}};
    state.data=freeze({guides:[guide]});
    const view=render(tree());
    await screen.findByRole('button',{name:'Tips'});
    expect(screen.queryByRole('link',{name:'View related post'})).not.toBeInTheDocument();
    expect(document.querySelector('a[href="'+guide.Related_Post_Url+'"]')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Tips'}));
    fireEvent.click(screen.getByRole('button',{name:'Day 2'}));
    expect(screen.getByRole('heading',{name:'Early ferry'})).toBeVisible();
    expect(screen.getByText('Before departure')).toBeVisible();
    expect(screen.getByText('Bring a printed ticket')).toBeVisible();
    state.data=freeze({guides:[{...guide,publicSections:{...guide.publicSections,tips:false}}]});
    view.rerender(tree());
    expect(screen.queryByRole('link',{name:'View related post'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Tips'})).not.toBeInTheDocument();
    expect(screen.queryByText('Bring a printed ticket')).not.toBeInTheDocument();
  });

  it('shows the authorized Guide host on the cover and retains source credit', async () => {
    state.data = freeze({ guides: [{ ...payload([]).guides[0], Source_Credit: {
      title: 'Coastal route', author: 'Original author', handle: 'source-owner', slug: 'coastal-route',
    } }] });
    render(tree('/reader/guides/fixture'));
    expect(await screen.findByRole('link', { name: 'Hosted by @reader' })).toHaveAttribute('href', '/reader');
    expect(screen.getByRole('link', { name: /Based on/ })).toHaveAttribute(
      'href', '/source-owner/guides/coastal-route',
    );
  });

  it('uses only the credited hosts in the current Guide projection',async()=>{
    state.data=freeze({guides:[{...payload([]).guides[0],hosts:[
      {handle:'reader',displayName:'Maya Reader',avatarMediaId:media},
      {handle:'coast-host',displayName:'Ari Moon',avatarMediaId:null},
    ]}]});
    render(tree());
    const author=await screen.findByRole('link',{name:'Hosted by @reader'});
    expect(author).toHaveAccessibleDescription('Maya Reader');
    expect(author.querySelector('img')).toHaveAttribute('src',`/api/explorers/v1/media/${media}/content`);
    expect(screen.getByRole('link',{name:'Ari Moon (@coast-host)'})).toHaveAttribute('href','/coast-host');
  });

  it('removes a revoked host when continuing a Guide with a fresh credit list',async()=>{
    const owner={handle:'reader',displayName:'Maya Reader',avatarMediaId:null};
    const credited={handle:'coast-host',displayName:'Ari Moon',avatarMediaId:null};
    const before={guides:[{...payload([section('one',1)]).guides[0],hosts:[owner,credited]}]};
    state.data=freeze(before);
    const view=render(tree());
    expect(await screen.findByRole('link',{name:'Ari Moon (@coast-host)'})).toBeVisible();
    const next={guides:[{...payload([section('two',2)]).guides[0],hosts:[owner]}]};
    state.data=freeze(mergePublicPage(before,next,'guides',true));
    view.rerender(tree());
    expect(screen.queryByRole('link',{name:'Ari Moon (@coast-host)'})).not.toBeInTheDocument();
    expect(screen.getByRole('link',{name:'Hosted by @reader'})).toHaveAccessibleDescription('Maya Reader');
  });

  it('exposes centered icon navigation and explicit day selection while preserving URL state', async () => {
    state.data = freeze(payload([section('first', 1), section('second', 2)]));
    render(tree('/reader/guides/fixture?keep=theme&day=day-2'));
    const journey = await screen.findByRole('button', { name: 'Journey' });
    expect(screen.queryByRole('button', { name: 'Find a stop' })).not.toBeInTheDocument();
    expect(journey).toHaveAttribute('aria-pressed', 'true');
    const days = screen.getByRole('navigation', { name: 'Guide itinerary days' });
    const dayTwo = within(days).getByRole('button', { name: 'Day 2' });
    expect(dayTwo).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('guide-location')).toHaveTextContent('keep=theme');

    const stay = screen.getByRole('button', { name: 'Stay' });
    fireEvent.click(stay);
    expect(stay).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('guide-location')).toHaveTextContent('day=day-2&section=stay');
    fireEvent.click(within(days).getByRole('button', { name: 'Overview' }));
    expect(within(days).getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByTestId('guide-location')).toHaveTextContent('keep=theme'));
    expect(screen.getByTestId('guide-location')).not.toHaveTextContent('day=');
  });

  it('restores the supported Guide section and day directly from the reader URL',async()=>{
    state.data=freeze(payload([section('first',1),section('second',2)]));
    render(tree('/reader/guides/fixture?day=day-2&section=stay'));
    await waitFor(()=>expect(screen.getByText('stay child')).toBeVisible());
    expect(screen.getByRole('button',{name:'Stay'})).toHaveAttribute('aria-pressed','true');
    const days=screen.getByRole('navigation',{name:'Guide itinerary days'});
    expect(within(days).getByRole('button',{name:'Day 2'})).toHaveAttribute('aria-pressed','true');
  });

  it('keeps the public Guide cover and selected day rail on the owner category palette',async()=>{
    state.data=freeze(payload([section('first',1),section('second',2)]));
    render(tree('/reader/guides/fixture?day=day-2'));
    await screen.findByText('journey child');
    const category=document.querySelector<HTMLElement>('[data-category-page="guides"]')!;
    expect(category.className).toContain('bg-[var(--category-page,#000000)]');
    const cover=category.querySelector('[data-public-category-artwork]');
    expect(cover).toBeInTheDocument();
    const day=screen.getByRole('button',{name:'Day 2'});
    expect(day).toHaveAttribute('aria-pressed','true');
    expect(day.className).toContain('aria-pressed:bg-[var(--category-accent');
    expect(day.className).toContain('focus-visible:outline-[var(--category-focus');
  });

  it('does not expose itemized or per-stop costs in a public Budget tab', async () => {
    const privateCosts = {
      ...section('costs', 1),
      Plan_Budget: { entries: [{ name: 'Private fare', budgetAmount: '125.00', budgetCurrency: 'USD' }] },
      Budget: { morning: [{ name: 'Private stay', budgetAmount: '80.00', budgetCurrency: 'USD' }] },
    };
    const initialJourneyCount = state.seen.journey.length;
    state.data = freeze(payload([privateCosts]));
    render(tree());
    await freshChild('journey', initialJourneyCount);
    expect(screen.queryByText('Budget')).toBeNull();
    expect(screen.queryByText(/Private fare|Private stay/)).toBeNull();
  });

  it('keeps the consented Guide estimate in Details and returns to the selected day', async () => {
    state.data = freeze({ guides: [{ ...payload([section('one', 1), section('two', 2)]).guides[0],
      Estimated_Budget: 125, Estimated_Budget_Currency: 'JPY', Estimated_Budget_Basis: 'per-person',
    }] });
    render(tree('/reader/guides/fixture?day=day-2'));
    const map = screen.getByRole('region', { name: 'Itinerary map preview' });
    const sections = screen.getByRole('navigation', { name: 'Guide sections' });
    expect(map.compareDocumentPosition(sections) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Guide estimate' })).toBeNull();
    fireEvent.click(within(sections).getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('region', { name: 'Guide estimate' })).toHaveTextContent('125 per person');
    expect(screen.queryByRole('navigation', { name: 'Guide itinerary days' })).toBeNull();
    expect(screen.getByTestId('guide-location')).toHaveTextContent('day=day-2&section=details');
    fireEvent.click(within(sections).getByRole('button', { name: 'Journey' }));
    expect(screen.getByRole('button', { name: 'Day 2' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('requires a projected estimate currency and a public Guide for the cover share action', async () => {
    const fixture = payload([]).guides[0];
    state.data = freeze({ guides: [{ ...fixture, Estimated_Budget: 925, Visibility: false }] });
    const view = render(tree('/reader/guides/fixture?section=details'));
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
    expect(screen.queryByText('925')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share Guide' })).toBeNull();
    state.data = freeze({ guides: [{ ...fixture, Visibility: true }] });
    view.rerender(tree());
    fireEvent.click(screen.getByRole('button', { name: 'Share Guide' }));
    const share = screen.getByRole('dialog', { name: 'Share Guide' });
    expect(within(share).getByLabelText('Page link')).toHaveValue(window.location.origin+'/reader/guides/fixture');
  });

  it('hydrates first and accumulated continuation sections before all public views receive them', async () => {
    const first = freeze(payload([section('first', 2)]));
    const duplicate = { ...section('first', 99), Title: 'conflicting duplicate title' };
    duplicate.Timeline.morning[0].photos[0].fileName = 'conflicting duplicate photo';
    const next = freeze({ guides: [{ ...payload([duplicate, section('continued', 1)]).guides[0], Title: 'conflicting continuation root title', slug: 'conflicting-root-slug' }] });
    const original = JSON.stringify([first, next]);
    const initialJourneyCount = state.seen.journey.length;
    state.data = first; const view = render(tree());
    await freshChild('journey', initialJourneyCount);
    // Visit every actual child boundary before checking to avoid an early RED masking unvisited wiring.
    await visitChildren();
    const firstProps = { journey: state.seen.journey.at(-1), stay: state.seen.stay.at(-1), map: state.seen.map.at(-1) };
    const returnJourneyCount = state.seen.journey.length;
    fireEvent.click(screen.getByRole('button', { name: 'close fixture map' })); fireEvent.click(screen.getByText('Journey'));
    await freshChild('journey', returnJourneyCount);
    const continuedJourneyCount = state.seen.journey.length;
    state.data = mergePublicPage(first as any, next as any, 'guides', true); view.rerender(tree());
    await freshChild('journey', continuedJourneyCount);
    await visitChildren();
    expect(state.data.guides[0].Title).toBe('Fixture guide'); expect(state.data.guides[0].slug).toBe('fixture'); expect(state.data.guides[0].guide_sections).toHaveLength(2);
    const retained = state.data.guides[0].guide_sections.find((item: any) => item.documentId === 'first');
    expect(retained.Sequence).toBe(2); expect(retained.Title).toBe('first'); expect(retained.Timeline.morning[0].photos[0].fileName).toBe('first-morning');
    for (const kind of ['journey', 'stay', 'map'] as const) {
      inspect(firstProps[kind], ['first']);
      expect(firstProps[kind][0]).toMatchObject({ Sequence: 2, Title: 'first' });
      inspect(state.seen[kind].at(-1), ['continued', 'first']);
      expect(state.seen[kind].at(-1)[1]).toMatchObject({ Sequence: 2, Title: 'first' });
    }
    expect(JSON.stringify([first, next])).toBe(original);
  });
  it('omits an invalid place without omitting its section, and never renders its legacy URL', async () => {
    // Previously one invalid place made convertPublicGuideSection report {ok:false} and this
    // page's flatMap dropped the WHOLE section -- the assertion here used to be `['valid']`,
    // i.e. everything else in the 'invalid' section was deleted from the reader's view too.
    // The section is now retained with the bad place skipped. The legacy-URL assertion is
    // deliberately unchanged and still applies to every view: a rejected place must never
    // reach the reader through its unverified `url`.
    const invalid = section('invalid', 1); invalid.Timeline.morning[0].photos = [{ ...invalid.Timeline.morning[0].photos[0], mediaId: 'invalid', url: '/legacy-rescue' } as any];
    const initialJourneyCount = state.seen.journey.length;
    state.data = freeze(payload([invalid, section('valid', 2)])); render(tree());
    await freshChild('journey', initialJourneyCount);
    await visitChildren();
    for (const kind of ['journey', 'stay', 'map'] as const) {
      const sections = state.seen[kind].at(-1);
      expect(sections.map((value: any) => value.documentId)).toEqual(['invalid', 'valid']);
      expect(JSON.stringify(sections)).not.toContain('/legacy-rescue');
      const retained = sections.find((value: any) => value.documentId === 'invalid');
      // The one rejected place is gone from its own block; every sibling block is untouched.
      expect(retained.Timeline.morning).toEqual([]);
      expect(retained.Timeline.afternoon.map((p: any) => p.id)).toEqual(['invalid-afternoon']);
      expect(retained.Timeline.evening.map((p: any) => p.id)).toEqual(['invalid-evening']);
      expect(retained.Stay.accommodations.map((p: any) => p.id)).toEqual(['invalid-stay']);
      expect(retained.Recommendation_Activity.activities.map((p: any) => p.id)).toEqual(['invalid-activity']);
    }
  });
});
