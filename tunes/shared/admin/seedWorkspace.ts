import type {SeedContent,SeedWrite} from "./seeding";
export type SeedOpportunity={category:string;subject:string;count:number;status:"research"|"account_review"|"manual_review";updatedAt:string;evidence:string[]};
type Snapshot={source?:string;profile:SeedWrite["payload"];content:SeedContent};
export type SeedRow=Snapshot & {draftId:string;revision:number;status:string;digest:string;username:string;updatedAt:string;
 previous?:Snapshot;published:boolean;claimed:boolean;guestPath?:string};
export type SeedLocation={placeId:string;username:string;label:string;address:string;mapsUrl:string;primary:boolean};
export const seedPageSize=25;
export const seedStatuses=["draft","submitted","changes_requested","approved","published","withdrawn","frozen"] as const;
export type SeedSummary=Pick<SeedRow,"draftId"|"revision"|"status"|"username"|"updatedAt"|"claimed"|"published"> &
  Pick<SeedWrite["payload"],"name"|"accountType">;
export type SeedPage={total:number;claimed:number;published:number;rows:SeedSummary[]};
export type SeedWorkspace={locations:SeedLocation[];opportunities:SeedOpportunity[];
 runs:{id:string;clientId:string;saved:number;failed:number;errors?:{request:string;outcome:string}[];startedAt:string}[];
 clients:{id:string;enabled:boolean;revoked:boolean;scopes:string[];lastActivity:string|null}[];
 thresholds:Record<string,number>;paused:boolean;version:number};

export function reviewDestination(path:string){
  return /^\/super-admin\/seeding\?draftId=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}&revision=[1-9][0-9]{0,9}$/.test(path);
}
