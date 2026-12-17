/** Aggregate reports never carry visitor identities, private locations or requester content. */
export const ranges = ["7", "today", "30", "90", "custom"] as const;
export const layers = ["views", "qr", "profiles", "places"] as const;
export const categories = ["places", "guides", "books", "movies", "games", "apps", "products", "people"] as const;
export const accountTypes = ["Personal", "Business", "Creator"] as const;
export const sources = ["direct", "referral", "campaign", "instagram", "facebook", "google", "youtube",
  "linkedin", "newsletter", "whatsapp", "qr_code_scan"] as const;

export type ReportFilter = {
  range?: typeof ranges[number];
  from?: string;
  through?: string;
  category?: typeof categories[number];
  source?: typeof sources[number];
  layer?: typeof layers[number];
  accountType?: typeof accountTypes[number];
};
export type Period = {start: string; end: string; priorStart: string; priorEnd: string};
type Report = {asOf: string; version: number; coverage: "partial" | "complete"};
export type Ranked = {name: string; count: number};
type Inventory = {
  publicProfiles: number; owned: number; unclaimed: number; lists: number; guides: number;
  recommendations: number; people: number; endorsements: number; authors: number;
  categories: {category: string; collections: number; recommendations: number}[];
};
export type GrowthCapture = {
  value: number | null;
  coverage: "complete" | "partial" | "unavailable" | "missing";
  capturedAt: string | null;
};
export const growthBreakdownKeys = ["organicCreated", "seededCreated", "unknownOrigin", "handovers"] as const;
export type GrowthBreakdownKey = typeof growthBreakdownKeys[number];
export type GrowthDay = {
  day:string; users:GrowthCapture; accounts:GrowthCapture;
  breakdowns?: Record<GrowthBreakdownKey, GrowthCapture>;
};
export type GrowthActivation = {
  definitionVersion: 1;
  cohort: "retained_organic";
  coverage: "complete" | "partial" | "unavailable";
  rateStatus: "available" | "empty" | "only_deleted" | "source_gap" | "source_unavailable" | "before_coverage" | "awaiting_maturity";
  sourceCoverageStart: string | null;
  firstCoveredDay: string | null;
  matureThroughExclusive: string;
  observedFrom: string | null;
  observedToExclusive: string | null;
  starters: number | null;
  activated: number | null;
  funnel?: {setupCompleted: number; originalSaved: number} | null;
  excludedUncovered: number;
  younger: number;
  excludedDeleted: number;
  excludedSourceGap: number;
};

export type GrowthSeriesReport = {
  asOf: string; definitionVersion: 2; from: string; toExclusive: string; rows: GrowthDay[]; activation?: GrowthActivation;
};

export type GrowthReport = {
  users: number; accounts: number; organicCreated: number; seededCreated: number; unknownOrigin: number;
  firstOwned: number; complete: number; handovers: number; handoverComplete: number;
  organicOwned: number; organicComplete: number; mature: number; activated: number;
};
export type TrafficDay = {day: string; views: number; clicks: number; interactions: number; qr: number};
type Traffic = {
  views: number | null; clicks: number | null; interactions: number | null; qr: number | null;
  daily: TrafficDay[]; sources: Ranked[]; creators: Ranked[]; listsRanked: (Ranked & {creator:string})[];
};
export type AnalyticsReport = Report & {
  period: Period; filter: ReportFilter; support: null;
  current: GrowthReport & Inventory & Traffic; previous: GrowthReport & Traffic;
  sessions: number; verified: number; activeHolds: number; signIns: number; inspections: number;
  snapshots: {day:string; value:number | null; capturedAt:string; coverage:string}[];
  retention: "within" | "partial" | "outside";
};
export type GeoRow = Ranked & {
  trend?: {day:string; count:number}[] | null; authors?:number | null; recommendations?:number;
};
export type GeoReport = Report & {
  period: Period | null; filter: ReportFilter; rows: GeoRow[];
  total: number | null; known: number | null; comparable?:number; authors?:number; recommendations?:number;
  sources?: Ranked[]; protectedTraffic?: boolean; retention: AnalyticsReport["retention"];
};
export type TodayReport = Report & {
  support: null; conflicts:number; dueHolds:number; exceptions:number; pendingActions:number;
  issues:{kind:"conflict"|"operation"|"hold"|"pending"; account:string|null; at:string; due:string|null}[];
  decisions:{action:string; at:string; outcome:string; target:string}[];
};

export type HealthState = "Healthy" | "Paused" | "Warning" | "Critical" | "Unknown" | "Unavailable";
export type JobRun = {
  key:"lifecycle"|"media"|"analytics"|"reporting"; state:"running"|"succeeded"|"failed"|"paused"|"partial";
  startedAt:string; finishedAt:string|null; successAt:string|null; reference:string; code:string|null;
  processed:number|null; skipped:number|null; failed:number|null;
};
export const probes = ["live", "ready", "dns", "tls", "sign-in", "storage", "pool", "latency",
  "errors", "deployment", "backup", "restore"] as const;
export type Probe = {name:typeof probes[number]; at:string; state:HealthState; durationMs:number};
export type OperationsReport = Report & {
  environment:string; probeSource?:"available"|"missing"|"unavailable"; probes:Probe[]; jobs:(JobRun & {health:HealthState})[];
  pending:number; overdue:number; exceptions:number; latestSnapshot:string|null;
  media:{pending:number; uploads:number; unreferenced:number; oldest:string|null; accounts:number} | null;
  lifecycle:{
    account:string; reference:string|null; kind:string; state:string; first_seen:string; changed:string;
    eligible:string|null; overdue:boolean; issue:boolean; code:string|null; initiator:string;
  }[];
};

export const trafficTargets = ["profile", "list", "guide", "recommendation", "category", "other"] as const;
export const trafficModes = ["traffic", "qr", "geo_views", "geo_qr"] as const;
export type TrafficFilter = Omit<ReportFilter, "layer" | "accountType"> & {
  mode: typeof trafficModes[number];
  target?: typeof trafficTargets[number];
};
export type TrafficCounts = Record<"views" | "qr" | "clicks" | "interactions", number | null>;
export type TrafficReport = Report & Partial<TrafficCounts> & {
  status: "available" | "limited" | "no_coverage" | "outside";
  filter: TrafficFilter;
  account: string | null;
  period: Period;
  retention: AnalyticsReport["retention"];
  known?: number | null;
  comparable?: number | null;
  daily?: (TrafficCounts & {day: string})[];
  groups?: (Ranked & {dimension:"target" | "source" | "basis" | "country"})[];
  accounts?: {id:string; handle:string; count:number}[];
};
