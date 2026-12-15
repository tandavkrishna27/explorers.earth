import {render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import '../../i18n';
import {DashboardThemeProvider} from '../../contexts/DashboardThemeContext';
import Header from '../Header';
import DialogPanel from '../ui/DialogPanel';
import {PublishPill} from '../controls/PublishPill';
import Sidebar from '../Sidenav';
import DayList from '../../features/Guides/GuideEditor/DayList';

vi.mock('../../store/store', () => ({default: () => ({isAuthenticated: true})}));
vi.mock('../../hooks/useLogout', () => ({useLogout: () => vi.fn()}));
vi.mock('../../features/Profile/api/useCanonicalAccount', () => ({useCanonicalAccount: () => ({data: {handle: 'traveller', publicProfile: true}})}));
function chrome() {
 render(<MemoryRouter initialEntries={['/recommendations/books']}><DashboardThemeProvider>
  <Sidebar /><Header />
 </DashboardThemeProvider></MemoryRouter>);
 return userEvent.setup();
}

describe('Dashboard navigation', () => {
 it('UAT-015 names compact links, announces toggle state and marks a nested destination as current', async () => {
  const user = chrome();
  const toggle = screen.getByRole('button', {name: 'Close navigation menu'});
  await user.click(toggle);
  expect(toggle).toHaveAccessibleName('Open navigation menu');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getAllByRole('link').map(link => link.getAttribute('aria-label')))
   .toEqual(['Home', 'Profile', 'Recommendations', 'Analytics', 'Settings']);
  expect(screen.getByRole('link', {current: 'page'})).toHaveAccessibleName('Recommendations');
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
 });
 it('UAT-016 Escape restores account and category triggers without choosing', async () => {
  const user = chrome();
  const sidebar = within(screen.getByRole('navigation'));
  const account = sidebar.getByRole('button', {name: 'Account'});
  await user.click(account);
  sidebar.getByRole('button', {name: 'View public profile'}).focus();
  await user.keyboard('{Escape}');
  expect(account).toHaveFocus();
  expect(account).toHaveAttribute('aria-expanded', 'false');
  const category = screen.getByRole('button', {name: 'Books'});
  await user.click(category);
  screen.getByRole('button', {name: 'Guides'}).focus();
  await user.keyboard('{Escape}');
  expect(category).toHaveFocus();
  expect(category).toHaveAttribute('aria-expanded', 'false');
 });
 it('UAT-016 lets a popup consume Escape before its parent dialog', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const choose = vi.fn();
  render(<DialogPanel onClose={close}><PublishPill kind='category' value='public' onChange={choose} /></DialogPanel>);
  const trigger = screen.getByRole('button');
  await user.click(trigger);
  expect(screen.getByRole('menu')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(close).not.toHaveBeenCalled();
  expect(choose).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.keyboard('{Escape}');
  expect(close).toHaveBeenCalledOnce();
 });
 it('UAT-016 disables moving a lone day’s item and retains keyboard access', async () => {
  const user = userEvent.setup();
  const noop = vi.fn();
  render(<MemoryRouter><DayList days={[{id: 'one', title: '', items: [{kind: 'note', text: 'Coffee', localId: 'note', timeLabel: null}]}]}
   startDate={null} onClearDay={noop} onInsertDay={noop} onDuplicateDay={noop} onDeleteDay={noop} onEditNote={noop}
   onMoveDay={noop} onMoveItem={noop} onOpenAdd={noop} onRemoveItem={noop} onSetTimeLabel={noop} /></MemoryRouter>);
  const trigger = screen.getByRole('button', {name: 'Actions for Coffee'});
  await user.click(trigger);
  expect(screen.getByRole('menuitem', {name: /Move to day/})).toBeDisabled();
  await user.tab();
  expect(screen.getByRole('menuitem', {name: /Edit note/})).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(noop).not.toHaveBeenCalled();
 });
 it('UAT-016 dismisses one Guide menu at a time and preserves its draft', async () => {
  const user = userEvent.setup();
  const noop = vi.fn();
  render(<MemoryRouter><DayList days={[{id: 'one', title: '', items: [{kind: 'note', text: 'Coffee', localId: 'note', timeLabel: null}]},
   {id: 'two', title: '', items: []}]} startDate={null} onClearDay={noop} onInsertDay={noop} onDuplicateDay={noop}
   onDeleteDay={noop} onEditNote={noop} onMoveDay={noop} onMoveItem={noop} onOpenAdd={noop} onRemoveItem={noop} onSetTimeLabel={noop} /></MemoryRouter>);
  const day = screen.getByRole('button', {name: 'Day 1 options'});
  await user.click(day);
  await user.tab();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(day).toHaveFocus();
  const trigger = screen.getByRole('button', {name: 'Actions for Coffee'});
  await user.click(trigger);
  await user.click(screen.getByRole('menuitem', {name: /Move to day/}));
  await user.keyboard('{Escape}');
  expect(screen.getByRole('menuitem', {name: /Move to day/})).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(noop).not.toHaveBeenCalled();
 });
});
