import { z } from "zod";

const id = z.uuid().toLowerCase();
const revision = z.int().nonnegative();
const note = z.string().max(2000).refine(value => !value.includes("\0")).nullable();

export const saveInput = z.strictObject({
  kind: z.enum(["target","entity","collection","recommendation","saved"]).optional(),
  scope: z.literal("public-guide").optional(),
  recommendationId: id.optional(), collectionId: id.optional(), dishId: id.optional(),
  note: note.optional()
}).refine(value => {
  if (value.scope === "public-guide")
    return value.kind === "collection" && !value.recommendationId && !value.collectionId && !value.dishId && value.note === undefined;
  if (value.kind === "recommendation") return !value.recommendationId;
  if (value.kind === "saved" || value.kind === "collection")
    return !value.recommendationId && !value.collectionId && !value.dishId &&
      (value.kind !== "saved" || value.note !== undefined);
  return !!value.recommendationId || (!value.collectionId && !value.dishId);
});

export const removeInput = z.strictObject({
  confirm: z.literal(true).optional(), recommendationId: id.optional(), collectionId: id.optional()
}).refine(value => value.confirm ? !value.recommendationId && !value.collectionId : !!value.recommendationId);

export const copyInput = z.strictObject({
  sourceId:id,revision,legacyRevision:revision.optional(),
  sourceKind:z.literal("trip").optional(),planRevision:revision.optional(),
}).refine(value=>value.sourceKind==="trip"
  ?value.planRevision!==undefined&&value.legacyRevision===undefined
  :value.planRevision===undefined);
export const copyEdit = z.strictObject({
  revision, entryId:id.optional(), note:note.optional(), remove:z.literal(true).optional(),
  order:z.array(id).max(1000).optional()
}).refine(value => value.order
  ? !value.entryId && value.note === undefined && !value.remove && new Set(value.order).size === value.order.length
  : !!value.entryId && (value.note !== undefined) !== !!value.remove);

export type SaveInput = z.infer<typeof saveInput>;
export type RemoveInput = z.infer<typeof removeInput>;
export type CopyInput = z.infer<typeof copyInput>;
export type CopyEdit = z.infer<typeof copyEdit>;
export type BookmarkReceipt = {savedId:string};
export type SavedItem = {
  savedId:string; targetId:string|null; title:string|null; category:string|null; note:string|null;
  collectionId?:string; revision?:number; unavailable?:boolean; url?:string;
  sources:{recommendationId:string; collectionId?:string; author:string; tip?:string|null;
    dishes:{id:string;label:string}[]}[];
};
export type CopyDraft = {
  draftId:string; category?:string; title:string; author:string|null; revision:number;
  entries:{id:string;position:number;title:string|null;localNote:string|null;local?:true}[];
};
