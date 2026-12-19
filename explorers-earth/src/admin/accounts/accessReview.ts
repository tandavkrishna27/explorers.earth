import type { AccountRecord } from '../../../../tunes/shared/admin/records';

export function restrictions(record: AccountRecord) {
  const evidence = record.managerEvidence;
  const blocks: string[] = [];
  if (record.status === 'pending_deletion') blocks.push('Deletion scheduled');
  else if (record.status === 'deleted') blocks.push('Deleted');
  else if (!['active', 'suspended'].includes(record.status)) blocks.push('Lifecycle unknown');
  if (record.status === 'suspended' || evidence?.suspended) blocks.push('Suspended');
  if (evidence?.deactivated) blocks.push('Deactivated');
  if (record.held) blocks.push('On hold');
  if (!evidence) blocks.push('Restrictions unconfirmed');
  return blocks;
}

// Membership alone cannot establish ownership, and a missing membership
// cannot establish eligibility. Only display independently supported states.
export function relationship(record: AccountRecord) {
  const binding = record.managerEvidence?.binding;
  if (record.managerState === 'connected' && record.manager && binding === 'matched') return 'connected';
  if (!record.manager && (binding === 'unknown' || binding === 'missing')) {
    if (record.managerState === 'disconnected') return 'disconnected';
    if (record.managerState === 'unclaimed' && !record.formerManagers.length) return 'unclaimed';
  }
  return 'review';
}
