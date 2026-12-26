import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { forwardRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GuideMapView from '../GuideMapView';
vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  AdvancedMarker: forwardRef<HTMLDivElement, { children?: ReactNode; onClick?: () => void }>(({ children, onClick }, ref) => <div ref={ref} tabIndex={0} data-testid="map-marker" onClick={onClick}>{children}</div>),
  Map: ({ children }: { children?: ReactNode }) => <div>{children}</div>, Pin: () => <span />, useMap: () => null, useApiIsLoaded: () => true,
}));
// Maps counts as usable only when the marker library is present.
(window as unknown as { google: unknown }).google = { maps: {
  marker: { AdvancedMarkerElement: class {} },
  LatLng: class { constructor(public lat: number, public lng: number) {} },
  LatLngBounds: class { constructor(public southWest: unknown, public northEast: unknown) {} },
} };
const photo = (id: string) => ({ id, documentId: id, url: `/fixture/${id}`, fileName: id, width: 800, height: 600, aspectRatio: '4:3' });
const place = (photos: unknown[]) => ({ id: 'map-entry', name: 'Map fixture', place_id: 'map-provider', formatted_address: 'Fixture street', geometry: { location: { lat: 15, lng: 74 } }, photos });
function mount(photos: unknown[], activities: unknown[] = []) {
  return render(<GuideMapView sections={[{ Sequence: 1, Timeline: JSON.stringify({ morning: [place(photos)], afternoon: [], evening: [] }), Recommendation_Activity: { activities } }]} guide={{}} isMapView onCloseMap={vi.fn()} />);
}
afterEach(() => { vi.clearAllMocks(); });
describe('GuideMapView entry photos', () => {
  it('renders timeline own photos in map list and selected info window', async () => {
    mount([photo('map-own')]);
    const listImage = screen.getByRole('img', { name: 'Map fixture' });
    fireEvent.click(screen.getByTestId('map-marker'));
    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Map fixture' })).toHaveLength(2));
    expect(listImage).toHaveAttribute('src', '/fixture/map-own');
    screen.getAllByRole('img', { name: 'Map fixture' }).forEach(image => expect(image).toHaveAttribute('src', '/fixture/map-own'));
  });
  it('retains legacy activity fallback when map entry has no own photo', () => {
    mount([], [{ ...place([photo('earlier')]), id: 'earlier' }, { ...place([photo('last'), photo('second')]), id: 'last' }]);
    expect(screen.getByRole('img', { name: 'Map fixture' })).toHaveAttribute('src', '/fixture/last');
  });

  it('uses versioned Place photos and addresses in the same map and viewer', async () => {
    const mediaId='26be9d3c-1e2e-4ab6-99ea-fbc5cedc24e3';
    const entry={kind:'place',localId:'versioned-stop',timeLabel:null,place:{
      localId:'versioned-stop',placeId:'versioned-provider',name:'Versioned harbor',formattedAddress:'1 Harbor Road',
      geometry:{location:{lat:15,lng:74}},types:[],tips:null,
      photos:[{mediaId,fileName:'harbor.jpg',width:800,height:600,aspectRatio:'4:3'}],priceLevel:null,priceRange:null,
      source:'manual',verified:false,
    }};
    render(<GuideMapView sections={[{Sequence:1,Plan_Items:[entry]}]} guide={{}} isMapView onCloseMap={vi.fn()} />);
    expect(screen.getByRole('img',{name:'Versioned harbor'})).toHaveAttribute('src','/api/explorers/v1/media/'+mediaId+'/content');
    fireEvent.click(screen.getByTestId('map-marker'));
    expect(await screen.findByRole('dialog',{name:'Versioned harbor'})).toBeVisible();
  });

  it('keeps repeated provider visits distinct and returns focus after nested Place Escape', async () => {
    const selected = vi.fn();
    const repeated = (localId: string, name: string) => ({ ...place([]), localId, name });
    const empty = { afternoon: [], evening: [] };
    render(<GuideMapView
      sections={[
        { Sequence: 1, Timeline: JSON.stringify({ ...empty, morning: [repeated('first-visit', 'Harbor first visit')] }) },
        { Sequence: 2, Timeline: JSON.stringify({ ...empty, morning: [repeated('return-visit', 'Harbor return visit')] }) },
      ]}
      guide={{}}
      isMapView
      onCloseMap={vi.fn()}
      onSelection={selected}
    />);

    const [firstMarker, returnMarker] = screen.getAllByTestId('map-marker');
    expect(screen.getAllByTestId('map-marker')).toHaveLength(2);

    firstMarker.focus();
    fireEvent.click(firstMarker);
    expect(selected).toHaveBeenLastCalledWith('all', 'first-visit');
    expect(await screen.findByRole('dialog', { name: 'Harbor first visit' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Harbor first visit' })).toBeNull());
    await waitFor(() => expect(firstMarker).toHaveFocus());

    returnMarker.focus();
    fireEvent.click(returnMarker);
    expect(selected).toHaveBeenLastCalledWith('all', 'return-visit');
    expect(await screen.findByRole('dialog', { name: 'Harbor return visit' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Harbor return visit' })).toBeNull());
    await waitFor(() => expect(returnMarker).toHaveFocus());
  });
});
