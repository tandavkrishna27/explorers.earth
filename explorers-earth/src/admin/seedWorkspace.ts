import { useState } from 'react';
import type { SeedLocation, SeedPauseReason, SeedWorkspace } from '../../../tunes/shared/admin/seedWorkspace';
import { AdminError, post } from './api';
import { useRead } from './ui';

type Change = Partial<Pick<SeedWorkspace, 'paused' | 'thresholds'>> & {
  pauseReason?: SeedPauseReason;
  link?: SeedLocation & {operatorReviewed:true};
  unlink?: Pick<SeedLocation,"username"|"placeId">;
  revokeClientId?: string;
  dismiss?: { category: string; subject: string };
};

export function useSeedWorkspace() {
  const resource = useRead<SeedWorkspace>('/seeding');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  async function update(change: Change) {
    if (pending || !resource.data) return;
    setPending(true);
    setMessage('');
    try {
      await post('/seeding/settings', { version: resource.data.version, ...change });
      setMessage(change.dismiss ? 'Opportunity dismissed.' : 'Settings updated.');
      resource.retry();
    } catch (error) {
      setMessage(error instanceof AdminError && error.status === 403
        ? 'Lock and sign in again to verify your identity.'
        : 'Could not confirm the change. Refresh before retrying.');
    } finally { setPending(false); }
  }
  return { resource, pending, update, message };
}
export type Controls = Pick<ReturnType<typeof useSeedWorkspace>, 'pending' | 'update'>;

export type DraftDestination = { id: string; revision: number; accounts: boolean };

export function seedDraftPath({ id, revision, accounts }: DraftDestination) {
  return (accounts ? '/seeding/accounts' : '/seeding') + '?draftId=' + encodeURIComponent(id) + '&revision=' + revision;
}
