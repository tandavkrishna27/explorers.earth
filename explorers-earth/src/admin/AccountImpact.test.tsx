import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { openApp, river, session } from './__tests__/fixtures';

const path = '/accounts/' + river.id;
const pilot = { ...session, capabilities: [...session.capabilities, 'decisions'] };
afterEach(() => vi.unstubAllGlobals());

it('compares the consequences of account changes without writing, changing the login or starting a timer', async () => {
  const { requests } = openApp(path + '/account', { '/session': pilot });
  fireEvent.click(await screen.findByText('Preview account changes'));
  const select = screen.getByLabelText('Proposed change');
  expect(screen.getByText(/review date does not restore/i)).toBeVisible();
  fireEvent.change(select, { target: { value: 'deactivate' } });
  expect(screen.getByText(/no deletion timer/i)).toBeVisible();
  fireEvent.change(select, { target: { value: 'delete' } });
  expect(screen.getByText(/720 hours/)).toBeVisible();
  expect(screen.getByText(/Deactivate this account first/)).toBeVisible();
  expect(screen.getByText(/login stays separate/)).toBeVisible();
  expect(requests.filter(r => r.init.method === 'POST')).toEqual([]);
});

it('keeps impact previews out of production and flags unresolved ownership', async () => {
  const {unmount}=openApp(path + '/account', { '/session': {...pilot,environment:'production'} });
  await screen.findByText('Account controls');
  expect(screen.queryByText('Preview account changes')).toBeNull();
  unmount();
  openApp(path + '/account',{ '/session':pilot, [path]:{...river,managerState:'conflict'} });
  fireEvent.click(await screen.findByText('Preview account changes'));
  expect(screen.getByText(/Resolve ownership before scheduling/)).toBeVisible();
});
