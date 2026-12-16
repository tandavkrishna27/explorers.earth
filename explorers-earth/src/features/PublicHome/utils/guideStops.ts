import {parseTimeline} from '../../Guides/utils/guideDataParser';

type Section = {Sequence?: unknown; Timeline?: unknown; Plan_Items?: unknown};
type Point = {lat: number; lng: number};

export function guidePoint(geometry: unknown): Point | null {
 if (!geometry || typeof geometry !== 'object') return null;
 const point = 'location' in geometry ? geometry.location : geometry;
 if (!point || typeof point !== 'object' || !('lat' in point) || !('lng' in point)) return null;
 try {
  // Keep the receiver for Google LatLng methods. Never coerce a missing value to zero.
  const lat = typeof point.lat === 'function' ? point.lat() : point.lat;
  const lng = typeof point.lng === 'function' ? point.lng() : point.lng;
  return typeof lat === 'number' && Math.abs(lat) <= 90 && typeof lng === 'number' && Math.abs(lng) <= 180
   ? {lat, lng} : null;
 } catch {
  return null;
 }
}

export function guideStops(sections: readonly Section[] = []) {
 const stops: Array<Point & {day: number; id: string; place: Record<string, any>}> = [];
 const days = sections.map(section => ({section, day: Number(section?.Sequence)}))
  .filter(({section, day}) => (section?.Timeline || Array.isArray(section?.Plan_Items)) && Number.isInteger(day) && day > 0)
  .sort((a, b) => a.day - b.day);
 for (const {section, day} of days) {
  if(Array.isArray(section.Plan_Items)){
   for(const item of section.Plan_Items){
    if(item?.kind!=="place"||typeof item.localId!=="string") continue;
    const point=guidePoint(item.place?.geometry);
    if(point) stops.push({day,id:item.localId,...point,place:item.place});
   }
   continue;
  }
  const timeline = parseTimeline(section.Timeline as Parameters<typeof parseTimeline>[0]);
  for (const slot of ['morning', 'afternoon', 'evening'] as const) {
   const visits = timeline[slot];
   if (!Array.isArray(visits)) continue;
   visits.forEach((visit, index) => {
    const place = visit as Record<string, any>;
    const point = guidePoint(place?.geometry ?? place?.Geometry);
    if (!point) return;
    // Legacy entries without their own id get a slot-local display key. A provider
    // place ID may recur in the itinerary and is never used as a source link.
    const id = String(place.localId || place.id || day + '-' + slot + '-' + index);
    stops.push({day, id, ...point, place});
   });
  }
 }
 return stops;
}
