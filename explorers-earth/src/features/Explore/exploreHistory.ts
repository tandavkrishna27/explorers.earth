import {z} from "zod";
import {exploreCategories} from "../../../../tunes/shared/phase1/explore";

const id=z.uuid();
const mode=z.enum(["items","lists"]);
const zoom=z.number().min(0).max(24);
const viewport=z.string().max(150);
const bounds=z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90),z.number().min(-180).max(180),z.number().min(-90).max(90)]).refine(([,south,,north])=>south<=north);

export const exploreHistorySchema=z.strictObject({
  state:z.strictObject({
    categories:z.array(z.enum(exploreCategories)).max(9),
    author:id.nullable(),
    search:z.string().max(300),
    draftSearch:z.string().max(300),
    area:z.string().max(80).nullable(),
    viewport:bounds.nullable(),
    listViewport:bounds.nullable(),
    mode,
    layout:z.enum(["list","map"]),
    selection:z.array(id).max(24),
    preview:id.nullable(),
    requestVersion:z.int().nonnegative(),
  }),
  profile:z.strictObject({id,handle:z.string().max(160),name:z.string().max(300)}).nullable(),
  target:id.optional(),
  panels:z.array(z.strictObject({
    target:id,mode,source:id.optional(),author:id.optional(),offset:z.int().nonnegative().optional(),
  })).max(24).optional(),
  camera:z.strictObject({center:z.strictObject({lat:z.number(),lng:z.number()}),zoom}),
  listViewport:viewport.optional(),
  mapQuery:z.strictObject({viewport,zoom}),
  sort:z.string().max(60),
});

export type ExploreHistory=z.infer<typeof exploreHistorySchema>;
