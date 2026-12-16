/**
 * Pure account policy for locked, server-validated snapshots. Never accept commands
 * directly from clients. The caller must bind and consume the matching action or
 * owner receipt, enforce unique IDs and CAS the version in the same transaction.
 * A proposed claim grants no storage authority until durable and fenced by the worker.
 */
type OwnerOperation = {
  accountId: string;
  userId: string;
  bindingRevision: number;
  operationId: string;
  generation: number;
};
type ScheduleRef = { scheduleId: string; scheduleVersion: number };
type Schedule = ScheduleRef & {
  accountId: string;
  scope: "account";
  origin: "owner" | "founder";
  bindingRevision: number;
  manager: string | null;
  acceptedAt: number;
  eligibleAt: number;
  claimedAt: number | null;
};

export type AccountLifecycle = {
  accountId: string;
  username: string | null;
  version: number;
  bindingRevision: number;
  manager: string | null;
  neverOwned: boolean;
  reviewDueAt: number | null;
  founderDeactivated: boolean;
  ownerOperation: OwnerOperation | null;
  schedule: Schedule | null;
  lastScheduleId: string | null;
  securityBlocked: boolean;
  /** Includes prior privacy, holds and all other public-reader checks. */
  publicEligible: boolean;
  disputed: boolean;
  recovering: boolean;
  /** Includes ambiguous legacy state and partial cleanup. */
  quarantined: boolean;
};

type FounderDecision = { verifiedAt: number; reasonCode: string; explanation: string } & (
  | { type: "suspend"; reviewDueAt: number }
  | { type: "reinstate" | "deactivate_account" | "reactivate_account" }
  | { type: "schedule_account_deletion"; scheduleId: string; confirmation: string }
  | ({ type: "cancel_account_deletion" } & ScheduleRef)
);

type ApprovalScope = {
  founderId: string;
  sessionId: string;
  previewId: string;
  operationId: string;
  /** Recomputed over the exact request, including schedule reference and reason. */
  payloadDigest: string;
  accountId: string;
  version: number;
  action: FounderDecision["type"];
};

export type LifecycleApproval = {
  expected: ApprovalScope;
  approved: ApprovalScope;
  previewAt: number;
  verifiedAt: number;
  consumed: boolean;
  confirmed: boolean;
};

export type LifecycleCommand = FounderDecision
  | ({ type: "recover_owner" | "schedule_owner_deletion" } & OwnerOperation)
  | ({
    type: "claim";
    workerCurrent: boolean;
    uploadsClear: boolean;
    storageVerified: boolean;
    musicVerified: boolean;
  } & ScheduleRef);

export const deletionGraceHours = 720;
const graceMs = deletionGraceHours * 3600000;
const validTime = (time: number) => Number.isSafeInteger(time) && time >= 0;

export function lifecycleAccess(state: AccountLifecycle) {
  const grantsFrozen = state.quarantined || state.schedule !== null;
  const available = !grantsFrozen && !state.founderDeactivated
    && state.reviewDueAt === null && state.ownerOperation === null;
  return {
    canManage: available && !!state.manager && !state.neverOwned && !state.securityBlocked,
    canPublish: available && state.publicEligible,
    grantsFrozen,
  };
}

function matchesOwner(state: AccountLifecycle, proof: OwnerOperation) {
  return !!proof.userId && !state.neverOwned && state.manager === proof.userId
    && proof.accountId === state.accountId && proof.bindingRevision === state.bindingRevision
    && !!proof.operationId.trim() && Number.isSafeInteger(proof.generation) && proof.generation > 0;
}

function matchesSchedule(schedule: Schedule | null, ref: ScheduleRef): schedule is Schedule {
  return !!schedule && schedule.scheduleId === ref.scheduleId && schedule.scheduleVersion === ref.scheduleVersion;
}

type CleanupEffect = ScheduleRef & {
  workerCurrent: boolean;
  uploadsClear: boolean;
  storageVerified: boolean;
  musicVerified: boolean;
  resourceAccountId: string;
  exclusive: boolean;
  mode: "legacy" | "paused" | "account-only";
  generation: number;
  currentGeneration: number;
  leaseUntil: number;
  leaseId: string;
  activeLeaseId: string;
};

/** Re-evaluate from durable state before each account-owned effect, including retries. */
export function cleanupEffectAllowed(state: AccountLifecycle, effect: CleanupEffect, nowMs: number) {
  const schedule = state.schedule;
  if (!schedule || schedule.claimedAt === null || !validTime(schedule.claimedAt) ||
      schedule.claimedAt > nowMs || schedule.claimedAt < schedule.eligibleAt ||
      effect.mode !== "account-only" || !effect.exclusive || effect.resourceAccountId !== state.accountId ||
      !validTime(effect.generation) || effect.generation !== effect.currentGeneration ||
      !effect.leaseId.trim() || effect.leaseId !== effect.activeLeaseId ||
      !validTime(effect.leaseUntil) || effect.leaseUntil <= nowMs) return false;
  return claimChecksPass(state, effect, nowMs);
}

function claimChecksPass(state: AccountLifecycle, checks: ScheduleRef & Pick<CleanupEffect,
  "workerCurrent" | "uploadsClear" | "storageVerified" | "musicVerified">, nowMs: number) {
  const { schedule, ownerOperation } = state;
  if (!matchesSchedule(schedule, checks) || state.quarantined || !validTime(nowMs) ||
      !state.accountId.trim() || schedule.scope !== "account" || schedule.accountId !== state.accountId ||
      !deletionEligible(state) || schedule.bindingRevision !== state.bindingRevision ||
      schedule.manager !== state.manager || !validTime(schedule.acceptedAt) ||
      schedule.eligibleAt !== schedule.acceptedAt + graceMs || nowMs < schedule.eligibleAt ||
      !checks.workerCurrent || !checks.uploadsClear || !checks.storageVerified || !checks.musicVerified)
    return false;
  return schedule.origin === "owner"
    ? !!ownerOperation && matchesOwner(state, ownerOperation) && ownerOperation.operationId === schedule.scheduleId
    : schedule.origin === "founder" && state.founderDeactivated && !ownerOperation;
}

function deletionEligible(state: AccountLifecycle) {
  const bindingKnown = state.manager === null ? state.neverOwned : !state.neverOwned && !!state.manager.trim();
  return bindingKnown && !state.disputed && !state.recovering && validTime(state.bindingRevision);
}

function approvalMatches(state: AccountLifecycle, command: FounderDecision, approval: LifecycleApproval) {
  const { expected, approved } = approval;
  return approval.consumed === false && approval.confirmed === true && validTime(approval.previewAt)
    && approval.previewAt < approval.verifiedAt && approval.verifiedAt === command.verifiedAt
    && expected.accountId === state.accountId && approved.accountId === expected.accountId
    && expected.version === state.version && approved.version === expected.version
    && expected.action === command.type && approved.action === expected.action
    && (["founderId", "sessionId", "previewId", "operationId", "payloadDigest"] as const)
      .every(key => !!expected[key].trim() && expected[key] === approved[key]);
}

export function decideLifecycle(
  state: AccountLifecycle, command: LifecycleCommand, nowMs: number, approval?: LifecycleApproval,
) {
  const deny = (reason: string) => ({ ok: false as const, reason });
  const update = (changes: Partial<AccountLifecycle>) => ({
    ok: true as const, state: { ...state, ...changes, version: state.version + 1 },
  });
  const { schedule, ownerOperation, accountId, manager, bindingRevision } = state;
  if (state.quarantined || !validTime(nowMs) || !accountId.trim()) return deny("quarantined");
  if (schedule && (schedule.claimedAt !== null || schedule.scope !== "account" ||
      schedule.accountId !== accountId)) return deny("locked");

  function scheduleDeletion(scheduleId: string, owner: OwnerOperation | null) {
    if (!deletionEligible(state) || schedule || ownerOperation || !scheduleId.trim() ||
        scheduleId === state.lastScheduleId || !validTime(nowMs + graceMs)) return deny("ineligible");
    return update({
      ownerOperation: owner, lastScheduleId: scheduleId,
      schedule: {
        scheduleId, scheduleVersion: state.version + 1, accountId, scope: "account",
        origin: owner ? "owner" : "founder", bindingRevision, manager,
        acceptedAt: nowMs, eligibleAt: nowMs + graceMs, claimedAt: null,
      },
    });
  }

  if (command.type === "claim") {
    if (!schedule || !claimChecksPass(state, command, nowMs)) return deny("unsafe_cleanup");
    return update({ schedule: { ...schedule, claimedAt: nowMs } });
  }

  if (command.type === "recover_owner" || command.type === "schedule_owner_deletion") {
    if (!matchesOwner(state, command)) return deny("owner_mismatch");
    if (command.type === "schedule_owner_deletion") {
      if (!lifecycleAccess(state).canManage) return deny("restricted");
      const { operationId, generation, userId } = command;
      return scheduleDeletion(operationId, { operationId, generation, userId, accountId, bindingRevision });
    }
    if (!ownerOperation || !matchesOwner(state, ownerOperation) ||
        ownerOperation.operationId !== command.operationId || ownerOperation.generation !== command.generation ||
        (schedule && (schedule.origin !== "owner" || schedule.scheduleId !== command.operationId ||
          schedule.manager !== manager || schedule.bindingRevision !== bindingRevision))) return deny("stale_proof");
    return update({ ownerOperation: null, schedule: null });
  }

  if (!("verifiedAt" in command) || !approval || !approvalMatches(state, command, approval) ||
      !validTime(command.verifiedAt) || command.verifiedAt > nowMs ||
      nowMs - command.verifiedAt >= 300000) return deny("verification_required");
  const length = Array.from(command.explanation.trim()).length;
  if (!command.reasonCode.trim() || length < 1 || length > 500) return deny("reason_required");

  switch (command.type) {
    case "suspend":
      if (state.reviewDueAt !== null || !validTime(command.reviewDueAt) || command.reviewDueAt <= nowMs)
        return deny("invalid_review");
      return update({ reviewDueAt: command.reviewDueAt });
    case "reinstate":
      return state.reviewDueAt === null ? deny("not_suspended") : update({ reviewDueAt: null });
    case "deactivate_account":
      return state.founderDeactivated ? deny("already_inactive") : update({ founderDeactivated: true });
    case "reactivate_account":
      if (!state.founderDeactivated || schedule) return deny("cannot_reactivate");
      return update({ founderDeactivated: false });
    case "schedule_account_deletion":
      if (!state.founderDeactivated || !command.confirmation ||
          command.confirmation !== (state.username ?? accountId)) return deny("confirmation_required");
      return scheduleDeletion(command.scheduleId, null);
    case "cancel_account_deletion":
      if (!matchesSchedule(schedule, command) || schedule.origin !== "founder" ||
          !state.founderDeactivated) return deny("schedule_mismatch");
      return update({ schedule: null });
    default:
      return deny("unsupported");
  }
}
