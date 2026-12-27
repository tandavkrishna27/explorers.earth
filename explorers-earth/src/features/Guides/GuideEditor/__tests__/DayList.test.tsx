import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
vi.mock('react-i18next', async () => (await import('./i18nMock')).i18nMock);
import DayList from '../DayList';
import DayStrip from '../DayStrip';
import {guideEmptySectionBlocks, type GuideDayItem} from '../../../../../../tunes/shared/explorersGuideContract';
afterEach(cleanup);
const note = (localId: string, timeLabel: GuideDayItem['timeLabel'] = null): GuideDayItem => ({kind: 'note', localId, timeLabel, text: `Note ${localId}`});
const day = (id: string, items: GuideDayItem[]) => ({id, title: '', items, blocks: {...guideEmptySectionBlocks, items}});
const days = [day('d1', [note('a'), note('b'), note('c')]), day('d2', [note('x', 'morning')])];
const actions = () => ({onMoveItem: vi.fn(), onSetTimeLabel: vi.fn(), onRemoveItem: vi.fn(), onEditNote: vi.fn(), onOpenAdd: vi.fn(),
 onInsertDay: vi.fn(), onDuplicateDay: vi.fn(), onClearDay: vi.fn(), onDeleteDay: vi.fn(), onReorderDay: vi.fn().mockResolvedValue(true)});

describe('DayList', () => {
 it('keeps the day menu next to the heading and dismisses it without writing',async()=>{
  const a=actions();
  render(<DayList days={[{...days[0],title:'Harbor walk'},days[1]]} startDate={null} {...a}/>);
  const first=screen.getByRole('region',{name:'Day 1'});
  const dayOptions=within(first).getByRole('button',{name:'Day 1 options'});
  expect(within(first).getByRole('heading',{name:'Day 1, Harbor walk'})).toBeVisible();
  await userEvent.click(dayOptions);
  expect(dayOptions).toHaveAttribute('aria-expanded','true');
  fireEvent.pointerDown(screen.getByRole('region',{name:'Day 2'}));
  expect(dayOptions).toHaveAttribute('aria-expanded','false');
  await userEvent.click(dayOptions);
  await userEvent.keyboard('{Escape}');
  expect(dayOptions).toHaveFocus();
  expect(a.onReorderDay).not.toHaveBeenCalled();
  expect(a.onDeleteDay).not.toHaveBeenCalled();
 });

 it('shows an owned place photo and retains the same row and action on image failure',()=>{
  const photo={mediaId:'63d505e8-7e7f-4961-af10-dda983670c38',fileName:'cove.jpg',width:640,height:480,aspectRatio:'4:3'};
  const place:GuideDayItem={kind:'place',localId:'visit-1',timeLabel:'morning',place:{
   localId:'visit-1',placeId:'manual-1',name:'Hidden cove',formattedAddress:'Bay road',geometry:null,types:[],tips:null,photos:[photo],
   priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'manual',verified:false,
  }};
  render(<DayList days={[day('d1',[place])]} startDate={null} {...actions()}/>);
  const row=screen.getByText('Hidden cove').closest('li')!;
  const image=row.querySelector('img');
  expect(image).toHaveAttribute('src','/api/explorers/v1/media/'+photo.mediaId+'/content');
  expect(image).toHaveAttribute('alt','');
  fireEvent.error(image!);
  expect(row.querySelector('img')).toBeNull();
  expect(within(row).getByText('Place · Bay road')).toBeVisible();
  expect(within(row).getByRole('button',{name:'Actions for Hidden cove'})).toBeVisible();
 });

 it('previews a dragged day and cancels without writing before confirming a two-day swap',async()=>{
  const a=actions(),user=userEvent.setup();
  render(<DayList days={[...days,day('d3',[])]} startDate={null} {...a}/>);
  const first=screen.getByRole('button',{name:'Reorder Day 1'});
  const third=screen.getByRole('region',{name:'Day 3'});
  const data=new Map<string,string>();
  const transfer={setData:(type:string,value:string)=>data.set(type,value),getData:(type:string)=>data.get(type)??''};
  fireEvent.dragStart(first,{dataTransfer:transfer});
  fireEvent.drop(third,{dataTransfer:transfer});
  const move=screen.getByRole('dialog',{name:'Move to day'});
  expect(within(move).getByRole('combobox',{name:'Destination day'})).toHaveValue('d3');
  expect(within(move).getByRole('list',{name:'Proposed Guide day order'}).children).toHaveLength(3);
  await user.click(within(move).getByRole('button',{name:'Cancel'}));
  expect(a.onReorderDay).not.toHaveBeenCalled();
  await waitFor(()=>expect(first).toHaveFocus());
  await user.click(screen.getByRole('button',{name:'Day 1 options'}));
  await user.click(screen.getByRole('menuitem',{name:'Swap with another day'}));
  const swap=screen.getByRole('dialog',{name:'Swap with another day'});
  await user.selectOptions(within(swap).getByRole('combobox',{name:'Destination day'}),'d3');
  expect(within(swap).getByRole('list',{name:'Proposed Guide day order'}).children).toHaveLength(2);
  await user.click(within(swap).getByRole('button',{name:'Apply day order'}));
  expect(a.onReorderDay).toHaveBeenCalledExactlyOnceWith('d1','d3','swap',['d1','d2','d3']);
 });

 it('previews Stay checkout impact and prevents reordering a checkout before arrival',async()=>{
  const a=actions(),user=userEvent.setup();
  render(<DayList days={[{...days[0],stayCheckouts:['d3']},days[1],day('d3',[])]} startDate={null} {...a}/>);
  await user.click(screen.getByRole('button',{name:'Day 1 options'}));
  await user.click(screen.getByRole('menuitem',{name:'Move to day',exact:true}));
  const dialog=within(screen.getByRole('dialog',{name:'Move to day'}));
  const picker=dialog.getByRole('combobox',{name:'Destination day'});
  const save=dialog.getByRole('button',{name:'Apply day order'});
  await user.selectOptions(picker,'d3');
  expect(dialog.getByText(/Choose or clear the affected checkout/)).toBeVisible();
  expect(save).toBeDisabled();
  await user.click(save);
  expect(a.onReorderDay).not.toHaveBeenCalled();
  await user.selectOptions(picker,'d2');
  expect(dialog.getByText(/Checkouts still point to the same itinerary day/)).toBeVisible();
  expect(save).toBeEnabled();
  await user.click(save);
  expect(a.onReorderDay).toHaveBeenCalledExactlyOnceWith('d1','d2','move',['d1','d2','d3']);
 });

 it('numbers an unlabelled day and heads a labelled one', () => {
  render(<DayList days={days} startDate={null} {...actions()} />);
  const first = screen.getByRole('region', {name: 'Day 1'});
  expect(within(first).getAllByRole('listitem').map((li) => li.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Note a')]));
  expect(within(first).queryByRole('heading', {level: 4})).toBeNull();
  expect(within(screen.getByRole('region', {name: 'Day 2'})).getByRole('heading', {level: 4, name: 'Morning'})).toBeTruthy();
 });
 it('labels only versioned My Lists day entries as owner only',()=>{
  const item:GuideDayItem={kind:'listItem',localId:'private-pick',timeLabel:null,
   ref:{recommendationId:'saved-entry',collectionId:'my-list',category:'books'},
   snapshot:{title:'Personal pick',collectionTitle:'Personal list',geometry:null}};
  render(<DayList days={[{...day('d1',[item,note('a')]),ownerListItems:true},day('d2',[item])]} startDate={null} {...actions()}/>);
  expect(within(screen.getByRole('region',{name:'Day 1'})).getAllByText('Owner only')).toHaveLength(1);
  expect(within(screen.getByRole('region',{name:'Day 2'})).queryByText('Owner only')).toBeNull();
 });
 it('shows themed groups and preserves the command identity without calendar actions',async()=>{
  const a=actions();
  render(<DayList themed days={[{...days[0],title:'Pack ideas'},days[1]]} startDate="2035-02-01" {...a}/>);
  const pack=within(screen.getByRole('region',{name:'Pack ideas'}));
  expect(pack.getByRole('heading',{name:'Pack ideas'})).toBeVisible();
  expect(screen.queryByRole('heading',{name:/Day|Feb/})).toBeNull();
  expect(pack.queryByRole('button',{name:/options/i})).toBeNull();
  await userEvent.click(pack.getByRole('button',{name:'Add item'}));
  expect(a.onOpenAdd).toHaveBeenCalledWith('d1');
  await userEvent.click(pack.getByRole('button',{name:'Actions for Note b'}));
  await userEvent.click(pack.getByRole('menuitem',{name:'Move to section…'}));
  await userEvent.click(pack.getByRole('menuitem',{name:'Section 2'}));
  expect(a.onMoveItem).toHaveBeenCalledWith('d1','b','d2',1,{fromIndex:1});
 });
 it('moves an item to another day from its menu (GD-27 phone/keyboard path)', async () => {
  const a = actions();
  render(<DayList days={days} startDate={null} {...a} />);
  await userEvent.click(screen.getByRole('button', {name: 'Actions for Note b'}));
  await userEvent.click(screen.getByRole('menuitem', {name: 'Move to day…'}));
  await userEvent.click(screen.getByRole('menuitem', {name: 'Day 2'}));
  expect(a.onMoveItem).toHaveBeenCalledWith('d1', 'b', 'd2', 1, {fromIndex: 1});
 });
 it('opens the selected place in the editor form from its item menu',async()=>{
  const onEditPlace=vi.fn();
  const place:GuideDayItem={kind:'place',localId:'visit-1',timeLabel:null,place:{localId:'visit-1',placeId:'manual-1',name:'Hidden cove',formattedAddress:null,geometry:null,types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:'manual',verified:false}};
  render(<DayList days={[day('d1',[place])]} startDate={null} {...actions()} onEditPlace={onEditPlace}/>);
  const trigger=screen.getByRole('button',{name:'Actions for Hidden cove'});
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole('menuitem',{name:'Edit place'}));
  expect(onEditPlace).toHaveBeenCalledWith('d1','visit-1',trigger);
 });
 it('reorders with Space, arrows and Space (GD-26 keyboard path)', async () => {
  const a = actions();
  render(<DayList days={days} startDate={null} {...a} />);
  const grip = screen.getByRole('button', {name: 'Reorder Note a'});
  grip.focus();
  await userEvent.keyboard(' {ArrowDown}{ArrowDown} ');
  expect(a.onMoveItem).toHaveBeenCalledWith('d1', 'a', 'd1', 2, {fromIndex: 0});
 });
 it('drops a dragged item between days at the drop position', () => {
  const a = actions();
  render(<DayList days={days} startDate={null} {...a} />);
  const source = screen.getByText('Note c').closest('li')!;
  const target = screen.getByText('Note x').closest('li')!;
  const data = new Map<string, string>();
  const dataTransfer = {setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: ''};
  fireEvent.dragStart(source, {dataTransfer});
  fireEvent.dragOver(target, {dataTransfer});
  fireEvent.drop(target, {dataTransfer});
  expect(a.onMoveItem).toHaveBeenCalledWith('d1', 'c', 'd2', 0, {fromIndex: 2});
 });
 // The server removes the item first and inserts at toIndex, so a drop "before row j" below the item is j - 1.
 const dragWithinDay = (from: string, to: string | null) => {
  const a = actions();
  render(<DayList days={days} startDate={null} {...a} />);
  const data = new Map<string, string>();
  const dataTransfer = {setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: ''};
  fireEvent.dragStart(screen.getByText(from).closest('li')!, {dataTransfer});
  fireEvent.drop(to ? screen.getByText(to).closest('li')! : screen.getByRole('region', {name: 'Day 1'}), {dataTransfer});
  return a.onMoveItem;
 };
 it('drag down within a day lands before the target row', () => {
  expect(dragWithinDay('Note a', 'Note c')).toHaveBeenCalledWith('d1', 'a', 'd1', 1, {fromIndex: 0});
 });
 it('drag down to the end of a day lands last', () => {
  expect(dragWithinDay('Note a', null)).toHaveBeenCalledWith('d1', 'a', 'd1', 2, {fromIndex: 0});
 });
 it('drag up within a day lands before the target row', () => {
  expect(dragWithinDay('Note c', 'Note a')).toHaveBeenCalledWith('d1', 'c', 'd1', 0, {fromIndex: 2});
 });
 it('dropping an item on itself does nothing', () => {
  expect(dragWithinDay('Note b', 'Note b')).not.toHaveBeenCalled();
 });
 it('keyboard move down one and up one send the final position', async () => {
  const a = actions();
  render(<DayList days={days} startDate={null} {...a} />);
  screen.getByRole('button', {name: 'Reorder Note a'}).focus();
  await userEvent.keyboard(' {ArrowDown} ');
  expect(a.onMoveItem).toHaveBeenLastCalledWith('d1', 'a', 'd1', 1, {fromIndex: 0});
  screen.getByRole('button', {name: 'Reorder Note c'}).focus();
  await userEvent.keyboard(' {ArrowUp} ');
  expect(a.onMoveItem).toHaveBeenLastCalledWith('d1', 'c', 'd1', 1, {fromIndex: 2});
 });
 it('drops a new item from My lists at the drop position', () => {
  const a = actions(), onDropNew = vi.fn();
  render(<DayList days={days} startDate={null} {...a} onDropNew={onDropNew} />);
  const ref = {recommendationId: 'r1', collectionId: 'l1'};
  const dataTransfer = {getData: (k: string) => (k === 'application/x-guide-new-item' ? JSON.stringify(ref) : ''), dropEffect: ''};
  fireEvent.drop(screen.getByText('Note b').closest('li')!, {dataTransfer});
  expect(onDropNew).toHaveBeenCalledWith('d1', 1, ref);
  expect(a.onMoveItem).not.toHaveBeenCalled();
 });
 it('cannot delete the only day', async () => {
  render(<DayList days={[days[0]]} startDate={null} {...actions()} />);
  await userEvent.click(screen.getByRole('button', {name: 'Day 1 options'}));
  expect(screen.getByRole('menuitem', {name: 'Delete day'})).toBeDisabled();
 });
});

describe('DayStrip', () => {
 it('shows dates when set, selects, appends, and accepts a dropped item at the end of a day', () => {
  const onSelect = vi.fn(), onAddDay = vi.fn(), onDropItem = vi.fn();
  render(<DayStrip days={days} startDate="2026-12-12" selectedId="d1" onSelect={onSelect} onAddDay={onAddDay} onDropItem={onDropItem} />);
  fireEvent.click(screen.getByRole('tab', {name: /13 Dec/}));
  expect(onSelect).toHaveBeenCalledWith('d2');
  fireEvent.click(screen.getByRole('button', {name: '+ Day'}));
  expect(onAddDay).toHaveBeenCalled();
  const dataTransfer = {getData: () => JSON.stringify({sectionId: 'd1', localId: 'a', index: 0}), dropEffect: ''};
  fireEvent.drop(screen.getByRole('tab', {name: /13 Dec/}), {dataTransfer});
  expect(onDropItem).toHaveBeenCalledWith('d1', 'a', 'd2', 0);
 });
});
