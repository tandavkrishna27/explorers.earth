import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {toast,Toaster} from 'sonner';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import i18n from '../../i18n';
import en from '../../i18n/resources/en.json';
import RevisionConflictHost from '../RevisionConflictHost';
import {announceRevisionConflict} from '../../lib/revisionConflict';
import {reportProfileSaveError} from '../../features/Profile/profileSaveError';

const conflict=Object.assign(new Error('Account changed'),{status:409,code:'CONFLICT'});

describe('revision conflict message',()=>{
 beforeEach(async()=>{
  await i18n.changeLanguage('en');
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
 });
 afterEach(()=>{
  cleanup();
  toast.dismiss();
  // Sonner defers publication without an unsubscribe cancel for already queued callbacks.
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
 });

 function publishToast(publish: () => void) {
  act(()=>{
   publish();
   vi.advanceTimersByTime(0);
  });
 }

 it('tells the owner it changed elsewhere and offers Reload',async()=>{
  const reload=vi.fn();
  render(<><Toaster/><RevisionConflictHost reload={reload}/></>);
  publishToast(()=>{announceRevisionConflict(conflict);});
  expect(screen.getByText(en.conflict.changedElsewhere)).toBeInTheDocument();
  expect(en.conflict.changedElsewhere).toBe('This was changed in another tab or device. Reload to see the latest version.');
  fireEvent.click(screen.getByRole('button',{name:en.conflict.reload}));
  expect(reload).toHaveBeenCalledTimes(1);
 });

 it('does not let the screen\'s own generic failure toast replace the explanation',async()=>{
  render(<><Toaster/><RevisionConflictHost reload={vi.fn()}/></>);
  publishToast(()=>{announceRevisionConflict(conflict);toast.error('Failed to update visibility.');});
  expect(screen.getByText(en.conflict.changedElsewhere)).toBeInTheDocument();
  expect(screen.queryByText('Failed to update visibility.')).toBeNull();
 });

 it('maps a Profile save conflict to the same message, not "unexpected error"',async()=>{
  const reload=vi.fn();
  render(<Toaster/>);
  publishToast(()=>{reportProfileSaveError(conflict,i18n.t.bind(i18n) as never,reload);});
  expect(screen.getByText(en.conflict.changedElsewhere)).toBeInTheDocument();
  expect(screen.queryByText(en.dashboard.profile.common.unexpectedError)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:en.conflict.reload}));
  expect(reload).toHaveBeenCalledTimes(1);
 });

 it('keeps the generic message for failures that are not conflicts',async()=>{
  // Past the window in which an earlier conflict hides generic failures.
  const later=Date.now()+60_000;vi.spyOn(Date,'now').mockReturnValue(later);
  render(<Toaster/>);
  publishToast(()=>{reportProfileSaveError(new Error('boom'),i18n.t.bind(i18n) as never);});
  expect(screen.getByText(en.dashboard.profile.common.unexpectedError)).toBeInTheDocument();
 });
});
