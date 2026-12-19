import type { Page } from "./contracts";

export type Category = "places" | "guides" | "movies" | "books" | "games" | "apps" | "products" | "people";
export type AccountType = "Personal" | "Creator" | "Business";
export type ManagerState = "connected" | "disconnected" | "unclaimed" | "unknown" | "conflict";
export type UserLink = { avatarId?: string | null; avatarAccountId?: string | null; id: string; name: string; email: string; verified: boolean };
export type AccountLink = { avatarId?: string | null; id: string; name: string; handle: string | null; type: AccountType | null };
export type AccountRow = AccountLink & {
  version: string;
  manager: UserLink | null;
  managerState: ManagerState;
  guestVisible: boolean;
  verified: boolean;
  status: string;
  onboarding: string;
  held: boolean;
  createdAt: string;
  updatedAt: string;
  matchedBy: string;
};
export type UserRow = UserLink & {
  accounts: AccountLink[];
  blocked: boolean;
  providers: string[];
  createdAt: string;
  matchedBy: string;
};
export type Results<T> = Page<T> & { total: number };
export type LookupInput = {
  query: string;
  accountCursor?: string;
  userCursor?: string;
  contentCursor?: string;
  type?: AccountType;
  managerState?: ManagerState;
  onboarding?: "incomplete" | "complete";
  status?: string;
  held?: boolean;
  linked?: boolean;
  blocked?: boolean;
  from?: string;
  to?: string;
};
export type LookupGroups = {
  accounts: Results<AccountRow>;
  users: Results<UserRow>;
  content: ContentPage;
};
export type HistoryEvent = {
  id: string;
  source: "history" | "audit";
  actor: string;
  event: string;
  outcome: string;
  at: string;
  reason: string | null;
};
export type HistoryFilter = {
  cursor?: string;
  actor?: string;
  event?: string;
  outcome?: string;
  query?: string;
  order?: "newest" | "oldest";
  from?: string;
  to?: string;
};
export type HistoryPage = Page<HistoryEvent> & { coverageStart: string | null };
export type AccountRecord = AccountRow & {
  managerEvidence?: {
    binding: "matched" | "missing" | "conflict" | "unknown";
    suspended: boolean;
    deactivated: boolean;
    provider: string[];
    formerEndedAt: Record<string, string>;
  };
  handleChangeAllowedAt?: string | null;
  bio: string | null;
  locale: string;
  categories: { category: Category; isPublic: boolean }[];
  categoryCounts?: Partial<Record<Category, number>>;
  counts: { lists: number; guides: number; recommendations: number };
  formerManagers: UserLink[];
  activity: HistoryPage;
};
export type UserRecord = UserRow & {
  activeSessions: number;
  lastActivity: string | null;
  formerAccounts: AccountLink[];
  activity: HistoryPage;
};
export type InspectionPurpose = "support" | "moderation" | "diagnosis";
export type InspectionScope = { id: string; accountId: string; purpose: InspectionPurpose; expiresAt: string };
export type PrivateProfile = Record<string, unknown>;
export type ContentKind = "list" | "guide" | "recommendation";
export type HoldFilter = {
  status?: "active" | "due";
  type?: "profile" | ContentKind;
  accountId?: string;
  targetId?: string;
  cursor?: string;
};
export type HoldRow = {
  targetVersion?: string | null;
  id: string;
  version: string; // Hold version. The item view resolves its own target version.
  type: "profile" | ContentKind;
  targetId: string;
  account: AccountLink | null;
  category: Category | null;
  available: boolean;
  imposedAt: string;
  reviewDueAt: string;
  due: boolean;
};
export type HoldPage = Results<HoldRow> & { unverifiedActionId?: string };
export type ContentFilter = {
  query?: string;
  itemId?: string;
  parentId?: string;
  accountId?: string;
  category?: Category;
  type?: ContentKind;
  cursor?: string;
  inspectionId?: string;
  direction?: "asc" | "desc";
  standalone?: boolean;
  sort?: "updated" | "created" | "title" | "size";
  guestVisible?: boolean;
  publication?: "draft" | "published";
  held?: boolean;
  from?: string;
  to?: string;
};
export type ContentRow = {
  type: ContentKind;
  id: string;
  version: string;
  title: string;
  category: Category;
  owner: AccountLink;
  guestVisible: boolean;
  publication: "draft" | "published";
  sample: boolean;
  held: boolean;
  archived: boolean;
  size: number;
  createdAt: string;
  updatedAt: string;
};
export type ContentPage = Results<ContentRow> & {
  restrictedCount: number | null;
  categoryCounts?: Partial<Record<Category, number>> | null;
};
export type ContentDetail = ContentRow & {
  description: string | null;
  details: Record<string, unknown>;
  parents: { id: string; title: string }[];
};
export type PublicTarget = { type: "account" | ContentKind; id: string; version: string; category?: Category };
export type PublicResult = {
  url: string | null;
  qrUrl: string | null;
  observedAt: string;
  guestVisible: boolean;
  eligibleParents: string[];
  checks: { key: string; result: "passed" | "blocked" | "unknown" | "inapplicable" }[];
  preview: { title: string; description: string | null } | null;
};
