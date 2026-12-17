import {z} from "zod";

export const exploreCategories=["places","movies","books","games","guides","apps","products","people","experiences"] as const;
export const exploreOccurrenceCategories=["places","experiences"] as const;
export const exploreCategory=z.enum(exploreCategories);
export const exploreSort=z.enum(["relevant","most-recommended","recent","nearest","upcoming"]);
export const exploreGeography=z.enum(["occurrence","origin"]);

export const exploreBounds=z.tuple([
  z.number().min(-180).max(180),z.number().min(-90).max(90),
  z.number().min(-180).max(180),z.number().min(-90).max(90)
]).refine(([,south,,north])=>south<=north);
export type ExploreBounds=z.infer<typeof exploreBounds>;
export type ExploreCategory=z.infer<typeof exploreCategory>;

export const publicRegionChoice=z.strictObject({
  expectedRevision:z.int().nonnegative(),
  region:z.strictObject({
    regionKey:z.string().min(2).max(80).regex(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/),
    precision:z.enum(["country","region","city"])
  }).nullable()
});

export const exploreQuery=z.strictObject({
  mode:z.enum(["items","lists"]).default("items"),
  categories:z.array(exploreCategory).max(exploreCategories.length).default([]),
  author:z.uuid().optional(),
  query:z.string().trim().max(180).default(""),
  area:z.string().trim().min(2).max(80).optional(),
  geography:exploreGeography.default("occurrence"),
  sort:exploreSort.default("relevant"),
  bounds:exploreBounds.optional(),
  zoom:z.number().min(0).max(24).optional(),
  limit:z.int().min(1).max(100).default(24),
  cursor:z.string().min(1).max(4096).regex(/^[a-zA-Z0-9_-]+$/).optional()
});

export function containsPoint(bounds:ExploreBounds,point:{latitude:number;longitude:number}){
  const {latitude,longitude}=point;
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||latitude< -90||latitude>90) return false;
  const normalized=((longitude+180)%360+360)%360-180;
  const [west,south,east,north]=bounds;
  if(latitude<south||latitude>north) return false;
  const includes=(lng:number)=>west<=east?lng>=west&&lng<=east:lng>=west||lng<=east;
  return includes(normalized)||(normalized===-180&&includes(180));
}
