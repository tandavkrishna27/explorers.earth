import type {SeedContent,SeedWrite} from "./seeding";
export type SeedOpportunity={
  category:string;subject:string;displayName:string|null;count:number;threshold:number;
  status:"research"|"account_review"|"manual_review";updatedAt:string;evidence:string[];
  existingMatches:string[];privateMatchCount:number;
};
export const seedCategories=["places","guides","movies","books","games","apps","products","people"] as const;
export type SeedEditionSummary={
  revision:number;runId:string|null;listCount:number;guideCount:number;recommendationCount:number;
  categories:Partial<Record<typeof seedCategories[number],{lists:number;guides:number;recommendations:number}>>;
};
export type SeedPublicationState={
  ownership:"claimed"|"unclaimed"|"unpublished";publicationStatus:"published"|"withdrawn"|"unpublished";
  publishedRevision:number|null;firstPublishedAt:string|null;lastPublishedAt:string|null;withdrawnAt:string|null;
  accountId:string|null;
};
type Snapshot={source?:string;profile:SeedWrite["payload"];content:SeedContent};
export type SeedReviewEvidence={
  id:string; revision:number; event:"approved"|"changes_requested"|"published"; at:string; name:string;
};
export type SeedReviewHistory={items:SeedReviewEvidence[]; more:boolean};
export type SeedHistoricalEdition={event:SeedReviewEvidence; edition:Snapshot};
export type SeedRow=Snapshot & SeedPublicationState & {draftId:string;revision:number;status:string;digest:string;username:string;updatedAt:string;
 runId:string|null;previous?:Snapshot;published:boolean;claimed:boolean;guestPath?:string|null};
export type SeedLocation={placeId:string;username:string;label:string;address:string;mapsUrl:string;primary:boolean};
export const seedPageSize=25;
export const seedStatuses=["draft","submitted","changes_requested","approved","published","withdrawn","frozen"] as const;
export type SeedSummary=Pick<SeedRow,"draftId"|"revision"|"status"|"username"|"updatedAt"|"claimed"|"published"|"guestPath"> & SeedPublicationState &
  {reviewRevision:number;reviewEdition:SeedEditionSummary;publishedEdition:SeedEditionSummary|null} &
  Pick<SeedWrite["payload"],"name"|"accountType">;
export type SeedPage={total:number;claimed:number;published:number;seeded:number;rows:SeedSummary[]};
export const seedRunReceiptLimit=25;
export type SeedRun={
  id:string;clientId:string;saved:number;failed:number;startedAt:string;
  savedReceipts:{draftId:string;revision:number;currentRevision:number}[];
  errors:{request?:string;outcome:string}[];
};
export const seedPauseReasons=["operator_requested","maintenance","investigation"] as const;
export type SeedPauseReason=typeof seedPauseReasons[number];
export type SeedPauseChange={actor:"Founder"; at:string; paused:boolean; reason:SeedPauseReason};
export type SeedWorkspace={locations:SeedLocation[];opportunities:SeedOpportunity[];
 runs:SeedRun[];
 clients:{id:string;enabled:boolean;revoked:boolean;scopes:string[];lastActivity:string|null}[];
 thresholds:Record<string,number>;paused:boolean;version:number;lastPauseChange?:SeedPauseChange|null};

export function reviewDestination(path:string){
  return /^\/super-admin\/seeding\?draftId=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}&revision=[1-9][0-9]{0,9}$/.test(path);
}
