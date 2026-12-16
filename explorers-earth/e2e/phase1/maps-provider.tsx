// Only the external provider is substituted. Marker identity, position, selection
// and reload state are all supplied by the real map components.
import {createContext, forwardRef, useContext, useEffect, useMemo, useRef, type RefObject, type ReactNode} from 'react';
import {createPortal} from 'react-dom';

type Props = {children?: ReactNode};
export function APIProvider({children, libraries}: Props & {libraries?: string[]}) {
 const w = window as unknown as {google?: {maps: Record<string, unknown>}};
 w.google ??= {maps: {LatLng: class {}, LatLngBounds: class {}}};
 if (libraries?.includes('marker')) w.google.maps.marker = {AdvancedMarkerElement: class {}};
 return <>{children}</>;
}
export const useApiIsLoaded = () => true;
export const useMap = () => null;
// Exercise the same SDK selection branch as the dashboard. No requests leave the fixture.
const museum = 'Fixture museum';
const places = {
 AutocompleteSessionToken: class {},
 AutocompleteSuggestion: {
  async fetchAutocompleteSuggestions({input}: {input: string}) {
   return {suggestions: input === museum ? [{placePrediction: {
    placeId: 'phase1-museum', mainText: {text: museum}, secondaryText: {text: 'Museum Road'}
   }}] : []};
  },
 },
 Place: class {
  id: string;
  displayName = museum;
  formattedAddress = '8 Museum Road';
  location = {lat: () => 12.123456789, lng: () => 0};
  types = ['museum'];
  constructor({id}: {id: string}) { this.id = id; }
  async fetchFields() { if (this.id !== 'phase1-museum') throw Error('Unexpected catalog selection'); }
 },
};
export const useMapsLibrary = (name: string) => name === 'places' ? places : null;
type FixtureCamera={bounds:{west:number;south:number;east:number;north:number};center:{lat:number;lng:number};zoom:number};
export function Map({children,onCameraChanged}:Props & {onCameraChanged?:(event:{detail:FixtureCamera})=>void}){
 const map=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const current=map.current;
  if(!current||!onCameraChanged)return;
  const camera=(event:Event)=>onCameraChanged({detail:(event as CustomEvent<FixtureCamera>).detail});
  current.addEventListener("fixture-camera",camera);
  return ()=>current.removeEventListener("fixture-camera",camera);
 },[onCameraChanged]);
 return <div ref={map} data-testid="provider-map" style={{paddingTop:166,minHeight:"100vh"}}>{children}</div>;
}
// Like vis.gl, Pin owns the entire marker anchor. A wrapper around Pin is
// discarded; only Pin's children are portalled into its glyph.
const Anchor = createContext<RefObject<HTMLDivElement> | null>(null);
export function Pin({children}: Props) {
 const anchor = useContext(Anchor);
 const glyph = useMemo(() => document.createElement('span'), []);
 useEffect(() => {
  anchor?.current?.replaceChildren(glyph);
  return () => glyph.remove();
 }, [anchor, glyph]);
 return createPortal(children ?? 'Pin', glyph);
}
export const AdvancedMarker = forwardRef<HTMLDivElement, Props & {
 position: {lat: number; lng: number}; onClick?: () => void; title?: string;
}>(({children, position, onClick, title}, ref) => {
 const anchor = useRef<HTMLDivElement>(null);
 return <div ref={ref} data-lng={position.lng} data-lat={position.lat} title={title} onClick={onClick}>
  <Anchor.Provider value={anchor}><div ref={anchor}>{children}</div></Anchor.Provider>
 </div>;
});
