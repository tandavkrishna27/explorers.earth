/** Browser-safe DTOs. A target identifies a candidate, never a permission. */
export type Page<T> = {
  items: T[];
  next: string | null;
  asOf: string;
  coverage: "complete" | "partial" | "unavailable";
};

export type TargetType =
  | "user" | "account" | "profile" | "list" | "guide"
  | "recommendation" | "person" | "media" | "operation";
export type Target = { type: TargetType; id: string; version: string };

// Stored decision vocabulary in 0072. No invitations or outreach.
export type ActionType =
  | "revoke_sessions" | "connect" | "disconnect" | "reconnect" | "replace_login"
  | "hide" | "restore" | "edit_profile" | "change_type" | "change_handle"
  | "deactivate_account" | "reactivate_account" | "schedule_account_deletion" | "cancel_account_deletion"
  | "suspend" | "reinstate" | "create_draft" | "archive_draft" | "review_unclaimed"
  | "publish_unclaimed" | "unpublish_unclaimed" | "correct_unclaimed" | "remove_unclaimed"
  | "verify" | "revoke_verification";

export type VisibilityVerification = { actionId:string; verified:boolean; guestVisible:boolean };
export type HoldReviewResult = { id:string; version:string; reviewDueAt:string };
type EnabledChanges = {
  hide: {accountId:string; notice:"under_review"};
  restore: {accountId:string; holdId:string; holdVersion:string};
  edit_profile: {displayName:string; bio:string|null};
  change_type: {accountType:import("./records").AccountType};
  change_handle: {handle:string};
  verify: {};
  revoke_verification: {};
};
export type DecisionPreview = {
  requestKey:string;
  previewId:string;
  expiresAt:string;
  confirmation:string;
  summary:string;
};
type EnabledAction = keyof EnabledChanges & ActionType;
export type ActionPayload<K extends EnabledAction = EnabledAction> =
  K extends EnabledAction ? { type: K } & EnabledChanges[K] : never;

export type DecisionInput = {
  [K in EnabledAction]: {
    requestKey: string;
    action: K;
    target: Target;
    reasonCode: string;
    explanation?: string;
    ticket?: { id: string; version: number };
    change: ActionPayload<K>;
  }
}[EnabledAction];
export type DecisionRequest = DecisionInput & { previewId: string; confirmation?: string };
export type DecisionReceipt = {
  requestKey: string;
  state: "previewed" | "pending" | "applied" | "rejected" | "cancelled" | "expired";
  receiptId: string | null;
  target: Target;
  at: string;
  outcome: string;
};
