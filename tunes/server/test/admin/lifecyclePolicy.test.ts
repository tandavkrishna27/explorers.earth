import { describe, expect, it } from "vitest";
import {
  decideLifecycle, lifecycleAccess, type AccountLifecycle, type LifecycleCommand, type LifecycleApproval, cleanupEffectAllowed,
} from "../../../shared/admin/lifecyclePolicy";

const now = Date.UTC(2026, 2, 1);
const due = now + 720 * 3600000;
const account: AccountLifecycle = {
  accountId: "a", username: "green", bindingRevision: 3, manager: "user-1", neverOwned: false,
  reviewDueAt: null, founderDeactivated: false, ownerOperation: null,
  schedule: null, lastScheduleId: null, version: 1,
  securityBlocked: false, publicEligible: true, disputed: false, recovering: false,
  quarantined: false,
};
const founder = { reasonCode: "review", explanation: "Private note", verifiedAt: now };
const schedule = {
  ...founder, type: "schedule_account_deletion", scheduleId: "first", confirmation: "green",
} as const;
const claim = {
  type: "claim", scheduleId: "first", scheduleVersion: 2,
  workerCurrent: true, uploadsClear: true, storageVerified: true, musicVerified: true,
} as const;
const cancel = {
  ...founder, type: "cancel_account_deletion", scheduleId: "first", scheduleVersion: 2,
} as const;
const deactivate = { ...founder, type: "deactivate_account" } as const;
const inactive = { ...account, founderDeactivated: true };
function authority(state: AccountLifecycle, command: LifecycleCommand): LifecycleApproval | undefined {
  if (!("verifiedAt" in command)) return;
  const expected = {
    founderId: "founder", sessionId: "session", previewId: "preview", operationId: "decision",
    payloadDigest: "server-digest", accountId: state.accountId, version: state.version, action: command.type,
  };
  return {
    expected, approved: { ...expected }, previewAt: command.verifiedAt - 1,
    verifiedAt: command.verifiedAt, consumed: false, confirmed: true,
  };
}
function apply(state: AccountLifecycle, command: LifecycleCommand, at = now) {
  const result = decideLifecycle(state, command, at, authority(state, command));
  if (!result.ok) throw new Error(result.reason);
  return result.state;
}
function deny(state: AccountLifecycle, command: LifecycleCommand, at = now) {
  expect(decideLifecycle(state, command, at, authority(state, command)).ok).toBe(false);
}

describe("account lifecycle", () => {
  it("keeps suspension until a separate decision and deactivation indefinitely", () => {
    const suspend = { ...founder, type: "suspend", reviewDueAt: now + 1 } as const;
    deny(account, { ...suspend, reviewDueAt: now });
    const suspended = apply(account, suspend);
    expect(lifecycleAccess(suspended)).toMatchObject({ canManage: false, canPublish: false });
    const both = apply(suspended, deactivate, now + 2);
    expect(both.reviewDueAt).toBe(now + 1);
    const lifted = apply(both, { ...founder, type: "reinstate" }, now + 2);
    expect(lifted).toMatchObject({ reviewDueAt: null, founderDeactivated: true, schedule: null });
    expect(lifecycleAccess(lifted).canManage).toBe(false);
    const restored = apply({ ...lifted, publicEligible: false }, { ...founder, type: "reactivate_account" });
    expect(lifecycleAccess(restored)).toMatchObject({ canManage: true, canPublish: false });
  });

  it("rejects missing reasons, invalid explanations and expired or future verification", () => {
    for (const patch of [{ reasonCode: " " }, { explanation: " " }, { explanation: "x".repeat(501) },
      { verifiedAt: now - 300000 }, { verifiedAt: now + 1 }]) deny(account, { ...deactivate, ...patch });
    const state = apply(account, { ...deactivate, explanation: "x".repeat(500), verifiedAt: now - 299999 });
    expect(JSON.stringify(state)).not.toContain("xxx");
  });

  it("requires unused, explicitly confirmed Google authority for this founder and preview", () => {
    const approval = authority(inactive, schedule)!;
    expect(decideLifecycle(inactive, schedule, now).ok).toBe(false);
    for (const patch of [{ consumed: true }, { confirmed: false }, { previewAt: now }, { verifiedAt: now - 300000 }])
      expect(decideLifecycle(inactive, schedule, now, { ...approval, ...patch }).ok).toBe(false);
    for (const key of Object.keys(approval.approved)) {
      const approved = { ...approval.approved, [key]: "different" };
      expect(decideLifecycle(inactive, schedule, now, { ...approval, approved }).ok).toBe(false);
    }
    expect(decideLifecycle({ ...inactive, version: 2 }, schedule, now, approval).ok).toBe(false);
  });

  it("binds owner recovery to the voluntary operation, login, account and generation", () => {
    const owner = { accountId: "a", operationId: "voluntary", userId: "user-1", bindingRevision: 3, generation: 4 };
    const blocked = { ...inactive, ownerOperation: owner, securityBlocked: true };
    const recover = { type: "recover_owner", ...owner } as const;
    for (const patch of [{ userId: "other" }, { bindingRevision: 2 }, { operationId: "old" },
      { generation: 1 }, { accountId: "b" }]) deny(blocked, { ...recover, ...patch });
    deny({ ...blocked, manager: "other" }, recover);
    const recovered = apply(blocked, recover);
    expect(recovered).toEqual({ ...blocked, version: 2, ownerOperation: null });
    deny(recovered, recover);
    deny(apply(inactive, schedule), recover);
  });

  it("recovers only the matching pending owner deletion before claim", () => {
    const proof = { accountId: "a", operationId: "first", userId: "user-1", bindingRevision: 3, generation: 4 };
    const request = { ...proof, type: "schedule_owner_deletion" } as const;
    deny({ ...account, manager: "other" }, request);
    const pending = apply(account, request);
    expect(pending.schedule?.origin).toBe("owner");
    deny(pending, cancel);
    deny(pending, { ...proof, type: "recover_owner", generation: 1 });
    const recovered = apply(pending, { ...proof, type: "recover_owner" });
    expect(recovered).toMatchObject({ ownerOperation: null, schedule: null });
    expect(lifecycleAccess(recovered).canManage).toBe(true);
    const claimed = apply(pending, claim, due);
    deny(claimed, { ...proof, type: "recover_owner" }, due);
  });

  it("requires separate deactivation, exact confirmation and known ownership", () => {
    deny(account, schedule);
    deny(inactive, { ...schedule, confirmation: "a" });
    deny(inactive, { ...schedule, confirmation: "Green" });
    for (const patch of [{ disputed: true }, { recovering: true }, { manager: null }, { quarantined: true }])
      deny({ ...inactive, ...patch }, schedule);
    const seed = apply({ ...inactive, username: null, manager: null, neverOwned: true }, { ...schedule, confirmation: "a" });
    expect(seed.schedule?.eligibleAt).toBe(due);
    expect(apply(seed, claim, due).schedule?.claimedAt).toBe(due);
  });

  it("allows cancellation after eligibility, restarts the wait and rejects stale commands", () => {
    const pending = apply(inactive, schedule);
    expect(lifecycleAccess(pending).grantsFrozen).toBe(true);
    deny(pending, schedule);
    deny(pending, { ...founder, type: "reactivate_account" });
    deny(pending, { ...cancel, scheduleVersion: 1 });
    deny(pending, cancel, due);
    const cancelled = apply(pending, { ...cancel, verifiedAt: due }, due);
    expect(cancelled).toMatchObject({ founderDeactivated: true, schedule: null });
    deny(cancelled, { ...schedule, verifiedAt: due }, due);
    const next = apply(cancelled, { ...schedule, scheduleId: "second", verifiedAt: due }, due);
    expect(next.schedule?.eligibleAt).toBe(due + (due - now));
    deny(next, { ...cancel, verifiedAt: due }, due);
    deny(next, claim, next.schedule!.eligibleAt);
  });

  it("permits only a current worker on this claimed account and its exclusive resources", () => {
    const pending = apply(inactive, schedule);
    const claimed = apply(pending, claim, due);
    const effect = {
      ...claim, resourceAccountId: "a", exclusive: true, mode: "account-only" as const,
      generation: 4, currentGeneration: 4, leaseUntil: due + 5000, leaseId: "lease", activeLeaseId: "lease",
    };
    expect(cleanupEffectAllowed(pending, effect, due)).toBe(false);
    expect(cleanupEffectAllowed(claimed, effect, due)).toBe(true);
    for (const patch of [{ generation: 3 }, { leaseUntil: due }, { activeLeaseId: "new" }, { exclusive: false },
      { resourceAccountId: "sibling" }, { scheduleId: "other" }, { mode: "paused" as const },
      { musicVerified: false }, { storageVerified: false }, { uploadsClear: false }])
      expect(cleanupEffectAllowed(claimed, { ...effect, ...patch }, due)).toBe(false);
    expect(cleanupEffectAllowed({ ...claimed, quarantined: true }, effect, due)).toBe(false);
  });

  it("claims only at 720 hours and never reopens cancellation or broadens scope", () => {
    const pending = apply(inactive, schedule);
    deny(pending, claim, due - 1);
    deny(pending, { ...claim, scheduleVersion: 1 }, due);
    for (const key of ["workerCurrent", "uploadsClear", "storageVerified", "musicVerified"])
      deny(pending, { ...claim, [key]: false }, due);
    for (const patch of [{ bindingRevision: 4 }, { manager: null }, { manager: "other" }, { disputed: true },
      { recovering: true }, { quarantined: true }, { accountId: "b" }]) deny({ ...pending, ...patch }, claim, due);
    const claimed = apply(pending, claim, due);
    expect(claimed).toEqual({ ...pending, version: 3, schedule: { ...pending.schedule, claimedAt: due } });
    expect(claimed.schedule).toMatchObject({ accountId: "a", scope: "account", origin: "founder" });
    deny(claimed, { ...cancel, verifiedAt: due }, due);
    deny(claimed, { ...founder, type: "reactivate_account", verifiedAt: due }, due);
    deny(claimed, claim, due);
  });
});
