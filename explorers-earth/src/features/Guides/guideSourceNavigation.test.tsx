import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter, Route, Routes, useLocation, useNavigate} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import type {GuideDayItem} from '../../../../tunes/shared/explorersGuideContract';
import DayList from './GuideEditor/DayList';
import {guideContent} from './GuideEditor/dayItems';
import {publicPlacesPath} from '../Favorites/placeListRoute';
import {sourceItemPath} from '../../lib/navigation/categoryRoutes';
import {resolveBack} from '../../lib/navigation/originBack';

vi.mock('react-i18next', async () => (await import('./GuideEditor/__tests__/i18nMock')).i18nMock);

const linked: Extract<GuideDayItem, {kind: 'listItem'}> = {
 kind: 'listItem', localId: 'visit', timeLabel: null,
 ref: {category: 'places', collectionId: 'list', recommendationId: 'recommendation'},
 snapshot: {title: 'Chosen title', collectionTitle: 'Nairobi', geometry: {location: {lat: -1, lng: 0}}},
};
const actions = {onMoveItem: vi.fn(), onSetTimeLabel: vi.fn(), onRemoveItem: vi.fn(), onEditNote: vi.fn(), onOpenAdd: vi.fn(),
 onInsertDay: vi.fn(), onDuplicateDay: vi.fn(), onClearDay: vi.fn(), onDeleteDay: vi.fn(), onMoveDay: vi.fn()};
const days = [{id: 'first', title: '', items: []}, {id: 'second', title: '', items: [linked]}];

function Source() {
 const {pathname, search, state} = useLocation();
 const navigate = useNavigate();
 const back = resolveBack({currentPathname: pathname, search, state, fallback: {to: '/', label: ''}});
 return <button onClick={() => navigate(-1)}>{pathname}{search} from {back.to}</button>;
}
function Editor() {
 const {search} = useLocation();
 return <><output>{search}</output><DayList days={days} startDate={null} {...actions} /></>;
}
describe('M0 Guide navigation', () => {
 it('UAT-014 opens the exact source from Day 2 and restores both browser and in-app Back', () => {
  render(<MemoryRouter initialEntries={['/recommendations/guides/g']}><Routes>
   <Route path="/recommendations/guides/g" element={<Editor />} /><Route path="*" element={<Source />} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', {name: 'Actions for Chosen title'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Open source item'}));
  fireEvent.click(screen.getByText('/recommendations/places/list?item=recommendation from /recommendations/guides/g?day=second&entry=visit'));
  expect(screen.getByRole('status')).toHaveTextContent('?day=second&entry=visit');
 });
 it('keeps orphan references neutral and addresses all seven list categories', () => {
  expect(sourceItemPath({...linked.ref, collectionId: null})).toBeNull();
  for (const category of ['places','movies','books','games','people','products','apps'] as const) {
   expect(sourceItemPath({...linked.ref, category})).toBe('/recommendations/' + category + '/list?item=recommendation');
  }
 });
 it('UAT-013 preserves the selected public slug and item in either view', () => {
  expect(publicPlacesPath('maya', 'nairobi-kenya', true, 'r')).toBe('/maya/places/nairobi-kenya/map?item=r');
  expect(publicPlacesPath('maya', 'nairobi-kenya', false, 'r')).toBe('/maya/places/nairobi-kenya?item=r');
 });
 it('UAT-004 separates loading, saved content and valid mapped stops', () => {
  expect(guideContent(undefined)).toBeNull();
  expect(guideContent([[]])).toEqual({stops: 0, hasContent: false});
  const note = {kind: 'note', localId: 'n', timeLabel: null, text: 'Text'} as const;
  expect(guideContent([[note]])).toEqual({stops: 0, hasContent: true});
  expect(guideContent([[linked, note], [{...linked, snapshot: {...linked.snapshot, geometry: null}}, linked]]))
   .toEqual({stops: 2, hasContent: true});
 });
});
