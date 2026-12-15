import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { Inbox } from './Inbox';
import { MemoryContext } from '../ui';
import { SessionContext } from '../session';
import { at, session } from '../__tests__/records';
import { AdminError, adminFetch } from '../api';

vi.mock('../api', async importOriginal => ({
  ...await importOriginal<typeof import('../api')>(), adminFetch:vi.fn(),
}));
const id = 'c43e9174-4074-4e1d-b83b-46f343e403f3';
const item = {id, reference:'f230f814-7780-4c17-ba98-9c8a514dc576',subject:'A missing book',type:'technical',source:'dashboard',
  status:'new', priority:'urgent',receivedAt:at,updatedAt:at,version:'4',nextReviewAt:null,firstReviewDueAt:at,
  needsReview:true,threadCount:3,email:'someone@example.invalid', name:'Reader',userId:'requester',accountId:null};
const queue = {items:[item],next:null,asOf:at,coverage:'complete',needsReviewCount:1};
const thread = {...item,related:[],messages:[{kind:'requester',body:'Please check',at}]};
const calls:Record<string,string>[] = [];

function mount(path:string, onUpdate:() => unknown = () => ({ok:true}), enabled=true) {
  vi.mocked(adminFetch).mockImplementation(async (route,init) => {
    if (route === '/inbox') return queue;
    if (route === '/inbox/'+id) return thread;
    if (route === '/inbox/'+id+'/update') {
      calls.push(JSON.parse(String(init?.body)));
      return onUpdate();
    }
    throw new Error('Unexpected request');
  });
  render(<MemoryRouter initialEntries={[path]}>
    <SessionContext.Provider value={{session:{...session,environment:'test',capabilities:enabled?['support']:[]},lock:vi.fn()}}>
      <MemoryContext.Provider value={new Map()}><Inbox/></MemoryContext.Provider>
    </SessionContext.Provider>
  </MemoryRouter>);
}
afterEach(() => { cleanup(); vi.resetAllMocks(); calls.length=0; });
it('denies a direct thread route without a support capability', () => {
  mount('/inbox/'+id,undefined,false);
  expect(screen.getByText(/Inbox unavailable/)).toBeVisible();
  expect(adminFetch).not.toHaveBeenCalled();
});
it('shows one investigation and restores its queue after opening the requester thread', async () => {
  mount('/inbox?status=needs_review');
  const row = await screen.findByRole('link',{name:/A missing book/});
  expect(row).toHaveTextContent(/3 threads/);
  fireEvent.click(row);
  expect(await screen.findByText('Please check')).toBeVisible();
  expect(screen.getByText('someone@example.invalid')).toBeVisible();
  fireEvent.click(screen.getByRole('link',{name:/Back to results/}));
  expect(await screen.findByRole('link',{name:/A missing book/})).toHaveFocus();
});
it('keeps private notes out of replies and previews the actual requester text before sending', async () => {
  mount('/inbox/'+id);
  const note = await screen.findByRole('textbox',{name:/Private note/});
  fireEvent.change(note,{target:{value:'confidential context'}});
  fireEvent.click(screen.getByRole('button',{name:'Reply'}));
  const text = screen.getByRole('textbox',{name:/Reply to requester/});
  expect(text).toHaveValue('');
  fireEvent.change(text,{target:{value:'Found it'}});
  fireEvent.click(screen.getByRole('button',{name:'Preview reply'}));
  expect(calls).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Send reply'}));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({version:'4',operation:'reply',body:'Found it'});
  expect(JSON.stringify(calls[0])).not.toContain('confidential');
});
it('keeps one mutation key across uncertain retries and stops on conflicting versions',async () => {
  mount('/inbox/'+id,() => { throw new AdminError(calls.length===1?503:409); });
  fireEvent.change(await screen.findByRole('textbox',{name:/Private note/}),{target:{value:'Check owner'}});
  fireEvent.click(screen.getByRole('button',{name:'Save note'}));
  fireEvent.click(await screen.findByRole('button',{name:/Retry same request/}));
  expect(await screen.findByText(/changed since/)).toBeVisible();
  expect(calls).toHaveLength(2);
  expect(calls[0].key).toBeTruthy();
  expect(calls[0]).toEqual(calls[1]);
  expect(screen.queryByRole('button',{name:'Save note'})).toBeNull();
});
