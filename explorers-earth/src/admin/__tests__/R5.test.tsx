import { fireEvent,screen,waitFor } from '@testing-library/react';
import { afterEach,expect,it,vi } from 'vitest';
import { openApp } from './fixtures';
afterEach(()=>{localStorage.clear();vi.unstubAllGlobals();});

it('keeps audit filters in memory, resets the cursor and shows pending decisions separately',async()=>{
  const {requests}=openApp('/audit',{'/audit':{items:[],next:null,coverage:'complete',asOf:'2026-12-15T00:00:00Z'}});
  fireEvent.click(await screen.findByRole('button',{name:'Pending results'}));
  fireEvent.click(screen.getByText('Filter events'));
  fireEvent.change(screen.getByLabelText('Target'),{target:{value:'private-reference'}});
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await waitFor(()=>expect(requests.filter(r=>r.route==='/audit').at(-1)?.json)
    .toMatchObject({filter:'pending',target:'private-reference'}));
  expect(location.href).not.toContain('private-reference');
  expect(JSON.stringify(localStorage)).not.toContain('private-reference');
  expect(screen.queryByRole('button',{name:'Confirm'})).toBeNull();
});
