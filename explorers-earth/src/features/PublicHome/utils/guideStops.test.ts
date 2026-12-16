import {describe, expect, it} from 'vitest';
import {guideStops} from './guideStops';
import {convertPublicGuideSection} from './publicGuidePhotoViewModel';

describe('UAT-001 Guide map geometry', () => {
 it('orders days and slots by entry, retaining two visits to the same venue and longitude zero', () => {
  const twoDayFixture = [
   {Sequence: '2', Timeline: JSON.stringify({evening: [{localId: 'b', placeId: 'venue', geometry: {location: {lat: -8, lng: 115.2}}}]})},
   {Sequence: 1, Timeline: {morning: [{id: 'a', place_id: 'venue', geometry: {location: {lat: () => 51, lng: () => 0}}}]}},
  ];
  expect(guideStops(twoDayFixture).map(x => x.lng)).toEqual([0, 115.2]);
  expect(guideStops(twoDayFixture).map(x => [x.day, x.id])).toEqual([[1, 'a'], [2, 'b']]);
 });
 it('keeps permitted legacy Google LatLng objects through public section conversion', () => {
  const entry = {id: 'old', name: 'Greenwich', place_id: 'venue', formatted_address: 'London'};
  const location = {zero: 0, lat: () => 51, lng() {return this.zero;}};
  const result = convertPublicGuideSection({Sequence: 1, Timeline: {morning: [
   {...entry, geometry: {location}},
   {...entry, id: 'invalid-flat', geometry: {lat: 51, lng: 0}},
   {...entry, id: 'invalid-canonical', localId: 'malformed', geometry: {location}},
  ]}});
  expect(result.ok && guideStops([result.section])).toMatchObject([{id: 'old', lat: 51, lng: 0}]);
  if (result.ok) expect(result.section.Timeline.morning[0].geometry?.location).toEqual({lat: 51, lng: 0});
 });
 it('skips missing, stale, nonnumeric and out-of-range coordinates, including partial method pairs', () => {
  const locations = [null, {lat: () => 0}, {lng: 1}, {lat: '0', lng: 0}, {lat: 91, lng: 0}, {lat: 1, lng: -181},
   {lat() {throw Error('stale');}, lng: () => 0}, {lat: NaN, lng: 10}, {lat: 0, lng: 180}];
  const morning = locations.map((location, i) => ({localId: String(i), geometry: {location}}));
  expect(guideStops([{Sequence: 1, Timeline: {morning}}])).toMatchObject([{id: '8', lat: 0, lng: 180}]);
 });
 it('accepts flat numeric legacy points, ignores empty and malformed sections, and never uses media as coordinates', () => {
  expect(guideStops([{Sequence: 1, Timeline: 'null'}, {Sequence: 2, Timeline: {morning: {}, afternoon: [{photos: [{lat: 1, lng: 2}]}]}}])).toEqual([]);
  expect(guideStops([{Sequence: 2, Timeline: {afternoon: [{id: 'x', geometry: {lat: 0, lng: 3}}]}}]))
   .toMatchObject([{day: 2, id: 'x', lat: 0, lng: 3}]);
 });
});

it("uses the ordered v3 projection and keeps each visit to the same place",()=>{
 const place={placeId:"a-cafe",geometry:{location:{lat:1,lng:0}}};
 const result=guideStops([{Sequence:1,Timeline:{morning:[]},Plan_Items:[
  {kind:"note",localId:"note",text:"Travel safely"},
  {kind:"place",localId:"late",timeLabel:"18:00",place},
  {kind:"place",localId:"early",timeLabel:"06:15",place},
 ]}]);
 expect(result.map(stop=>[stop.id,stop.lng])).toEqual([["late",0],["early",0]]);
});
