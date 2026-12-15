import {describe,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,act} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {adapterFixture} from './__tests__/adapterFixture';
import ManageTab from './ManageTab';
vi.mock('./OwnerListLinks',()=>({ManageLinkedLists:()=>null}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(_k:string,d:string)=>d})}));
describe('UAT-007 Manage',()=>{
  it.each(['places','movies','games','apps','products','people','books'] as const)('waits for %s metadata and keeps drafts on refresh',async category=>{
    const initial=adapterFixture({category});
    const list={...initial.list!,description:'A description'};
    const mount=(over:Partial<typeof initial>)=><MemoryRouter><ManageTab adapter={{...initial,list,...over}}/></MemoryRouter>;
    const {rerender}=render(mount({loading:true,list:{...list,title:'',slug:''}}));
    expect(screen.queryByRole('button',{name:'Save details'})).toBeNull();
    rerender(mount({}));
    expect(screen.getByLabelText('List name')).toHaveValue(list.title);
    expect(screen.getByLabelText('List URL')).toHaveValue(list.slug);
    fireEvent.change(screen.getByLabelText('Description'),{target:{value:'Local draft'}});
    rerender(mount({error:new Error('offline')}));
    expect(screen.getByRole('button',{name:'Save details'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Try again'}));
    expect(initial.retry).toHaveBeenCalledOnce();
    rerender(mount({}));
    expect(screen.getByLabelText('Description')).toHaveValue('Local draft');
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:'Save details'})); });
    expect(initial.rename).toHaveBeenCalledWith({title:list.title,description:'Local draft'});
  });
});
