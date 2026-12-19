import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { Inbox } from './Inbox';
import { MemoryContext, useRead } from '../ui';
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

function mount(path:string, onUpdate:() => unknown = () => ({ok:true}), enabled=true, snapshot=thread) {
  vi.mocked(adminFetch).mockImplementation(async (route,init) => {
    if (route === '/inbox') return queue;
    if (route === '/inbox/'+id) return snapshot;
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
  screen.getByText('Requester',{selector:'summary'}).closest('details')!.open=true;
  expect(screen.getByText('someone@example.invalid')).toBeVisible();
  fireEvent.click(screen.getByRole('link',{name:/Back to results/}));
  expect(await screen.findByRole('link',{name:/A missing book/})).toHaveFocus();
});
it('keeps message controls in one composer and previews the requester text before sending', async () => {
  mount('/inbox/'+id);
  const composer = within(await screen.findByRole('group',{name:'Ticket composer'}));
  const note = composer.getByRole('textbox',{name:'Private note'});
  expect(note).toHaveAccessibleDescription('Private to the founder. Keep credentials out of this note.');
  expect(composer.getByRole('button',{name:'Private note',pressed:true})).toBeVisible();
  expect(composer.getByRole('button',{name:'Save note'})).toBeDisabled();
  expect(composer.queryByRole('button',{name:'Resolve'})).toBeNull();
  fireEvent.change(note,{target:{value:'confidential context'}});
  fireEvent.click(composer.getByRole('button',{name:'Reply'}));
  const text = composer.getByRole('textbox',{name:'Reply to requester'});
  expect(composer.getByRole('button',{name:'Reply',pressed:true})).toBeVisible();
  expect(text).toHaveAccessibleDescription(/the requester can read it/i);
  expect(text).toHaveValue('');
  fireEvent.change(text,{target:{value:'Found it'}});
  fireEvent.click(composer.getByRole('button',{name:'Preview reply'}));
  expect(calls).toHaveLength(0);
  const confirm = within(screen.getByRole('dialog',{name:'Send reply'}));
  expect(confirm.getByText('Found it')).toBeVisible();
  expect(confirm.queryByText('confidential context')).toBeNull();
  fireEvent.click(confirm.getByRole('button',{name:'Cancel'}));
  fireEvent.click(composer.getByRole('button',{name:'Private note'}));
  expect(composer.getByRole('textbox',{name:'Private note'})).toHaveValue('confidential context');
  fireEvent.click(composer.getByRole('button',{name:'Reply'}));
  expect(composer.getByRole('textbox',{name:'Reply to requester'})).toHaveValue('Found it');
  expect(calls).toHaveLength(0);
  fireEvent.click(composer.getByRole('button',{name:'Preview reply'}));
  fireEvent.click(screen.getByRole('button',{name:'Send reply'}));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({version:'4',operation:'reply',body:'Found it'});
  expect(JSON.stringify(calls[0])).not.toContain('confidential');
});

it.each([{userId:null},{status:'resolved'}])('keeps the private note composer for guests or resolved tickets', async patch => {
  mount('/inbox/'+id,undefined,true,{...thread,...patch});
  const composer = within(await screen.findByRole('group',{name:'Ticket composer'}));
  expect(composer.queryByRole('button',{name:'Reply'})).toBeNull();
  fireEvent.change(composer.getByRole('textbox',{name:'Private note'}),{target:{value:'Founder only'}});
  fireEvent.click(composer.getByRole('button',{name:'Save note'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({version:'4',operation:'note',body:'Founder only'});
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

const previewTicketId = '5eb870aa-991f-481b-9edc-341bca5f8bda';
const unassociatedTicketId = '4dd4b06e-ba00-49d5-9b9e-47e4b923b239';
const previewPath = '/inbox/' + id + '/conversation-preview';
const preview = {
  tickets:[
    {id,reference:thread.reference,subject:thread.subject,status:'new',updatedAt:at},
    {id:previewTicketId,reference:'f8637847-e0cc-4b21-9fcb-668b1319ad09',subject:'Earlier request',status:'waiting',updatedAt:at},
  ],
  messages:[
    {ticketId:previewTicketId,id:'abf89196-e8f2-4963-a13b-108a144f8938',body:'Private investigation detail',kind:'note',at},
    {ticketId:id,id:'631689f3-6bab-4fd2-a1c7-7753299fcdd4',body:null,kind:'reply',at},

  ],
  moreTickets:true,moreMessages:true,coverage:'partial',
};

function mountConversationPreview({
  environment = 'test', userId = thread.userId, onPreview = () => preview,
}: {environment?:'test'|'production';userId?:string|null;onPreview?:()=>unknown} = {}) {
  vi.mocked(adminFetch).mockImplementation(async (route,init) => {
    if (route==='/inbox') {
      const query=JSON.parse(String(init?.body));
      return {...queue,items:[{...item,id:previewTicketId,subject:query.status==='resolved'?'Resolved request':'Earlier request'}]};
    }
    if (route === '/inbox/'+id) return {...thread,userId};
    if (route === '/inbox/'+previewTicketId) return {...thread,id:previewTicketId,subject:'Earlier request',userId,status:'waiting',version:'7'};
    if (route === '/inbox/'+previewTicketId+'/update') return {ok:true};
    if (route === previewPath) return onPreview();
    throw new Error('Unexpected request');
  });
  render(<MemoryRouter initialEntries={['/inbox/'+id+'?status=waiting']}>
    <SessionContext.Provider value={{session:{...session,environment,capabilities:['support']},lock:vi.fn()}}>
      <MemoryContext.Provider value={new Map()}><Inbox/></MemoryContext.Provider>
    </SessionContext.Provider>
  </MemoryRouter>);
  return () => vi.mocked(adminFetch).mock.calls.filter(([route])=>route===previewPath);
}

it('shows one conversation and puts its ticket history and private notes in Details', async () => {
  const calls=mountConversationPreview();
  const conversation=within(await screen.findByRole('region',{name:'Requester conversation'}));
  const notesDisclosure=await screen.findByLabelText('Other private notes');
  (notesDisclosure as HTMLDetailsElement).open=true;
  const notes=within(notesDisclosure);
  expect(notes.getByText('Private investigation detail')).toBeVisible();
  expect(conversation.queryByText('Private investigation detail')).toBeNull();
  expect(screen.queryByRole('button',{name:'Open conversation preview'})).toBeNull();
  const history=within(screen.getByRole('navigation',{name:'Conversation tickets'}));
  const earlier=history.getByRole('link',{name:/Earlier request.*Waiting/});
  const card=conversation.getByRole('article',{name:'Earlier request'});
  expect(within(card).getByRole('link',{name:'Open actions for Earlier request'})).toHaveAttribute('href',earlier.getAttribute('href'));
  expect(calls()[0][1]).toMatchObject({method:'POST',body:'{}'});
  fireEvent.click(earlier,{button:0});
  expect(await screen.findByRole('heading',{name:'Earlier request',level:1})).toBeVisible();
  expect(screen.getByRole('region',{name:'Requester conversation'})).toBe(conversation.getByLabelText('Conversation history').closest('section'));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Actions for this ticket'})).toHaveFocus());
});

it('lists past tickets using the exact requester filter in Details', async () => {
  mountConversationPreview();
  const summary=await screen.findByText('Browse ticket history',{exact:true});
  const details=summary.closest('details')!;
  details.open=true;
  fireEvent(details,new Event('toggle'));
  const history=within(await screen.findByRole('navigation',{name:'Ticket history'}));
  expect(await history.findByRole('link',{name:/Earlier request/})).toBeVisible();
  fireEvent.change(screen.getByLabelText('Ticket history filter'),{target:{value:'resolved'}});
  expect(await screen.findByRole('link',{name:/Resolved request/})).toBeVisible();
  const requests=vi.mocked(adminFetch).mock.calls.filter(([route])=>route==='/inbox');
  expect(requests.map(([,init])=>JSON.parse(String(init?.body)))).toEqual([
    {status:'all',userId:'requester'},
    {status:'resolved',userId:'requester'},
  ]);
});

it('selects a related ticket by subject without typing its ID', async()=>{
  mountConversationPreview();
  const actions=within(await screen.findByRole('region',{name:'Actions for this ticket'}));
  const more=actions.getByText('More actions').closest('details')!;
  more.open=true;
  fireEvent(more,new Event('toggle'));
  fireEvent.click(actions.getByRole('button',{name:'Link related ticket'}));
  const picker=actions.getByText('Find tickets by subject or reference').closest('details')!;
  picker.open=true;
  fireEvent(picker,new Event('toggle'));
  const search=actions.getByLabelText('Search this page');
  fireEvent.change(search,{target:{value:'Earlier request'}});
  fireEvent.click(await actions.findByRole('button',{name:/Earlier request/}));
  expect(actions.getByLabelText('Primary ticket ID')).toHaveValue(previewTicketId);
  expect(actions.getByRole('button',{name:'Review link'})).toBeEnabled();
});

it('cancels pending conversation history when returning to results', async () => {
  let deliver: (value:unknown)=>void = () => undefined;
  const delayed = new Promise(resolve => { deliver = resolve; });
  const calls = mountConversationPreview({onPreview:()=>delayed});
  await waitFor(()=>expect(calls()).toHaveLength(1));
  const signal = calls()[0][1]?.signal;
  fireEvent.click(screen.getByRole('link',{name:'Back to results'}));
  expect(signal?.aborted).toBe(true);
  await act(async()=>deliver(preview));
  expect(screen.queryByText('Private investigation detail')).toBeNull();
});

it('keeps the exact ticket usable when conversation history is unavailable', async () => {
  let unavailable = true;
  const calls = mountConversationPreview({onPreview:()=>{
    if (unavailable) throw new AdminError(503);
    return {...preview,tickets:[preview.tickets[0]],messages:[],moreTickets:false,moreMessages:false,coverage:'complete'};
  }});
  const region = within(await screen.findByRole('region',{name:'Requester conversation'}));
  expect(await region.findByText('Conversation history is unavailable.')).toBeVisible();
  expect(screen.getByText('Please check')).toBeVisible();
  expect(screen.getByRole('button',{name:'Save note'})).toBeVisible();
  unavailable = false;
  fireEvent.click(region.getByRole('button',{name:'Refresh conversation'}));
  expect(await region.findByText('No messages are available in this preview.')).toBeVisible();
  expect(calls()).toHaveLength(2);
  expect(vi.mocked(adminFetch).mock.calls.filter(([path])=>path==='/inbox/'+id)).toHaveLength(1);
});

it.each([
  {environment:'production',userId:thread.userId},
  {environment:'test',userId:null},
] as const)('hides the preview outside an eligible authenticated test ticket (%j)', async options => {
  const calls = mountConversationPreview(options);
  expect(await screen.findByText('Please check')).toBeVisible();
  expect(screen.queryByRole('region',{name:'Requester conversation'})).toBeNull();
  expect(calls()).toHaveLength(0);
});

it('withholds a response that references a ticket outside the verified timeline set', async () => {
  mountConversationPreview({onPreview:()=>({
    ...preview,
    messages:[...preview.messages,{...preview.messages[0],ticketId:unassociatedTicketId,
      id:'0e1abacd-c35e-4ca1-a243-7d4cd5943c62',body:'Outside the conversation'}],
  })});
  const region = within(await screen.findByRole('region',{name:'Requester conversation'}));
  expect(await region.findByText('Conversation history is unavailable.')).toBeVisible();
  expect(region.queryByText('Outside the conversation')).toBeNull();
  expect(region.queryByText('Private investigation detail')).toBeNull();
  expect(screen.getByRole('button',{name:'Save note'})).toBeVisible();
});

it('does not display an initial protected read that ends after a newer denial',async()=>{
  let finish!:(value:unknown)=>void;
  const initial=new Promise(resolve=>{finish=resolve;});
  let firstSignal:AbortSignal|undefined|null;
  vi.mocked(adminFetch)
    .mockImplementationOnce((_path,init)=>{firstSignal=init?.signal;return initial;})
    .mockRejectedValueOnce(new AdminError(403,'denied'));
  const view=renderHook(()=>useRead('/inbox/conversations/'+id,undefined,0,true));
  fireEvent(window,new Event('online'));
  await waitFor(()=>expect(view.result.current.error).toBeInstanceOf(AdminError));
  expect(firstSignal?.aborted).toBe(true);
  await act(async()=>finish({secret:'previously retained'}));
  expect(view.result.current.data).toBeUndefined();
  expect(view.result.current.error).toBeInstanceOf(AdminError);
});
