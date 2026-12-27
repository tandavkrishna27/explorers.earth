import {act, fireEvent, render, screen, within} from '@testing-library/react';
import {useState, type ReactNode} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import GuideMapView from '../GuideMapView';
import GuideCoverMapView from '../GuideCoverMapView';

const provider = vi.hoisted(() => ({loaded: true, libraries: [] as string[]}));
// Exercise the installed Pin component: it replaces the anchor contents with
// PinElement and portals its only supported child into the glyph.
class PinElement {
 element = document.createElement('span');
 set glyph(node: HTMLElement) {this.element.replaceChildren(node);}
}
vi.mock('@vis.gl/react-google-maps', async importOriginal => {
 const {Pin, AdvancedMarkerContext} = await importOriginal<typeof import('@vis.gl/react-google-maps')>();
 function AdvancedMarker({children, onClick, title}: {children: ReactNode; onClick?: () => void; title?: string}) {
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  return <div ref={setContent} onClick={onClick} title={title}>
   <div>{content && <AdvancedMarkerContext.Provider value={{marker: {content} as google.maps.marker.AdvancedMarkerElement}}>
    {children}
   </AdvancedMarkerContext.Provider>}</div>
  </div>;
 }
 return {
  APIProvider: ({children, libraries}: {children: ReactNode; libraries: string[]}) => {provider.libraries = libraries; return children;},
  AdvancedMarker, Pin,
  Map: ({children}: {children: ReactNode}) => <div data-testid="ready">{children}</div>,
  useMap: () => null, useApiIsLoaded: () => provider.loaded,
 };
});
const sections = [{Sequence: 2, Timeline: {morning: [{localId: 'abc', name: 'Zero', geometry: {location: {lat: 2, lng: 0}}}]}}];
const mount = () => render(<GuideMapView sections={sections} guide={{}} isMapView onCloseMap={vi.fn()} />);
afterEach(() => {vi.unstubAllGlobals(); provider.loaded = true;});
describe('UAT-001 map availability', () => {
 it('requests marker support, waits for its late arrival, and keeps selection when auth fails', async () => {
  const maps: Record<string, unknown> = {};
  vi.stubGlobal('google', {maps});
  mount();
  expect(provider.libraries).toContain('marker');
  expect(screen.queryByTestId('ready')).toBeNull();
  maps.marker = {AdvancedMarkerElement: class {}, PinElement};
  expect(await screen.findByTestId('ready')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name: 'Day 2'}));
  const pin = () => document.querySelector('[data-guide-pin="abc"]');
  expect(pin()).toHaveTextContent('1');
  expect(pin()).toHaveAttribute('data-selected', 'false');
  fireEvent.click(screen.getByTitle('Zero'));
  expect(pin()).toHaveAttribute('data-selected', 'true');
  act(() => (window as any).gm_authFailure());
  expect(screen.queryByTestId('ready')).toBeNull();
  expect(screen.getByRole('list')).toHaveTextContent('Zero');
  expect(screen.getByRole('button', {name: 'Retry'})).toBeVisible();
  expect(screen.getByRole('button', {name: /Zero/})).toHaveAttribute('aria-pressed', 'true');
 });
 it('keeps ordered text available when Maps is disabled and distinguishes an empty Guide', () => {
  provider.loaded = false;
  const view = mount();
  expect(screen.getByRole('list')).toHaveTextContent('Zero');
  expect(screen.queryByTestId('ready')).toBeNull();
  view.rerender(<GuideMapView sections={[]} guide={{}} isMapView onCloseMap={vi.fn()} />);
  expect(screen.getByText('No places with coordinates found')).toBeVisible();
  expect(screen.queryByText('Map Unavailable')).toBeNull();
 });
 it('keeps both Theme map markers and stop details without a calendar filter', () => {
  vi.stubGlobal('google', {maps:{marker:{AdvancedMarkerElement:class {},PinElement},LatLng:class {},LatLngBounds:class {}}});
  const onSelection=vi.fn();
  render(<GuideMapView sections={[...sections,{Sequence:3,Timeline:{morning:[
   {localId:'trail',name:'Trail',geometry:{location:{lat:3,lng:0}}},
  ]}}]} guide={{}} isMapView undated initialDay="day-2" onCloseMap={vi.fn()} onPlaceClick={vi.fn()} onSelection={onSelection}/>);
  expect(screen.queryByRole('button',{name:'All'})).toBeNull();
  expect(screen.queryByRole('button',{name:/^Day \d+$/})).toBeNull();
  expect(screen.getByTitle('Zero')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('Trail'));
  expect(onSelection).toHaveBeenCalledWith('all','trail');
  const popup=within(screen.getByRole('button',{name:'Close',exact:true}).parentElement!);
  expect(popup.getByRole('heading',{name:'Trail'})).toBeVisible();
  expect(popup.getByText('Stop #2')).toBeVisible();
  expect(popup.queryByText(/^Day \d+$/)).toBeNull();
 });
 it('renders the cover sequence and opens its details from the marker', () => {
  vi.stubGlobal('google', {maps: {marker: {AdvancedMarkerElement: class {}, PinElement}}});
  render(<GuideCoverMapView sections={sections} isVisible />);
  expect(screen.getByText('1')).toBeVisible();
  fireEvent.click(screen.getByTitle('Zero'));
  expect(screen.getByText('Zero')).toBeVisible();
  expect(screen.getByText('1')).toBeVisible();
 });
 it('does not touch bounds or markers on an unavailable cover map', () => {
  provider.loaded = false;
  render(<GuideCoverMapView sections={[...sections, {...sections[0], Sequence: 3}]} isVisible />);
  expect(screen.queryByTestId('ready')).toBeNull();
 });
});
