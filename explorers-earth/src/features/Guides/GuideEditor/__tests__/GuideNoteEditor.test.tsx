import {act,cleanup,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,expect,it,vi} from 'vitest';
import GuideNoteEditor from '../GuideNoteEditor';

vi.mock('react-i18next',async()=>(await import('./i18nMock')).i18nMock);
afterEach(cleanup);

it('focuses the current note and cancels an unsaved edit without calling the writer',async()=>{
 const onSave=vi.fn(),onClose=vi.fn();
 render(<GuideNoteEditor note="Bring water" onSave={onSave} onClose={onClose}/>);
 const input=screen.getByRole('textbox',{name:'Note'});
 expect(input).toHaveFocus();
 expect(input).toHaveValue('Bring water');
 expect(screen.getByRole('button',{name:'Save note'})).toBeDisabled();
 await userEvent.clear(input);
 await userEvent.type(input,'  ');
 expect(screen.getByRole('button',{name:'Save note'})).toBeDisabled();
 await userEvent.type(input,'Bring a flashlight');
 await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(onSave).not.toHaveBeenCalled();
 expect(onClose).toHaveBeenCalledOnce();
});

it('keeps the failed draft and closes only after the explicit retry succeeds',async()=>{
 let finish!:(value:boolean)=>void;
 const pending=new Promise<boolean>(resolve=>{finish=resolve;});
 const onSave=vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(true),onClose=vi.fn();
 render(<GuideNoteEditor note="Bring water" onSave={onSave} onClose={onClose}/>);
 const input=screen.getByRole('textbox',{name:'Note'});
 await userEvent.clear(input);
 await userEvent.type(input,'  Bring a flashlight  ');
 await userEvent.click(screen.getByRole('button',{name:'Save note'}));
 expect(onSave).toHaveBeenCalledWith('Bring a flashlight');
 expect(screen.getByRole('button',{name:'Cancel'})).toBeDisabled();
 expect(input).toBeDisabled();
 expect(onClose).not.toHaveBeenCalled();

 await act(async()=>{finish(false);});
 expect(screen.getByRole('alert')).toHaveTextContent('Could not save this note. Try again.');
 expect(input).toHaveValue('  Bring a flashlight  ');
 await userEvent.click(screen.getByRole('button',{name:'Save note'}));
 expect(onSave).toHaveBeenCalledTimes(2);
 expect(onSave).toHaveBeenLastCalledWith('Bring a flashlight');
 expect(onClose).toHaveBeenCalledOnce();
});
