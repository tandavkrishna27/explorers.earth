import { z } from "zod";
import { catalogSelection } from "./catalog";

const id = z.uuid().toLowerCase();
const text = (max:number) => z.string().trim().min(1).max(max).regex(/^[^\x00]*$/);
const positive = z.int().positive();
const practical = text(1000).optional();
const uniqueIds = (rows:{id:string}[]) => new Set(rows.map(row=>row.id)).size === rows.length;

const location = z.strictObject({
  id, kind:z.enum(["venue","area","stop"]), name:text(200), address:text(500).optional(),
  latitude:z.number().min(-90).max(90).optional(), longitude:z.number().min(-180).max(180).optional(),
  placeId:id.optional(),
}).refine(row=>(row.latitude===undefined)===(row.longitude===undefined));

const step = z.strictObject({
  id, title:text(200), description:text(2000).optional(), day:positive.max(10000).optional(),
  minutes:positive.max(1440).optional(), locationId:id.optional(), mediaId:id.optional(),
});

const fields = {
  title:text(200), family:z.enum(["tours","outdoor","food","classes","wellness","visits","events","nature"]),
  base:catalogSelection.optional(), managedTargetId:id.optional(),
  summary:text(3000).optional(), formatLabel:text(120).optional(),
  delivery:z.enum(["in_person","online","hybrid"]).optional(),
  onlineMethod:text(500).optional(), season:text(200).optional(),
  flexible:z.boolean().optional(), durationQty:positive.max(10000).optional(),
  durationUnit:z.enum(["minute","hour","day","week"]).optional(), extraMinutes:z.int().min(0).max(59).optional(),
  locations:z.array(location).max(100).refine(uniqueIds).optional(),
  steps:z.array(step).max(100).refine(uniqueIds).optional(),
  packing:z.array(z.strictObject({label:text(200),targetId:id.optional(),collectionId:id.optional()}).refine(item=>!item.collectionId || !!item.targetId)).max(100).optional(),
  languages:practical, skill:practical, age:practical, fitness:practical, intensity:practical,
  accessibility:practical, equipment:practical, preparation:practical,
  inclusions:practical, exclusions:practical, safety:practical, coverId:id.optional(),
};
const create = z.strictObject(fields);
function check(d:z.infer<typeof create>,ctx:z.RefinementCtx) {
  if (d.base && d.managedTargetId)
    ctx.addIssue({code:"custom",path:["base"],message:"Choose one starting point"});
  if ((d.durationQty===undefined)!==(d.durationUnit===undefined) ||
      (d.flexible && d.durationQty!==undefined) || (d.extraMinutes!==undefined && d.durationUnit!=="hour"))
    ctx.addIssue({code:"custom",path:["durationQty"],message:"Invalid duration"});
  const stops=new Set(d.locations?.map(row=>row.id));
  d.steps?.forEach((row,index)=>{
    if (row.locationId && !stops.has(row.locationId))
      ctx.addIssue({code:"custom",path:["steps",index,"locationId"],message:"Unknown stop"});
  });
}
export const offeringCreate=create.superRefine(check);
export const offeringEdit=z.strictObject({...fields,expectedRevision:positive}).superRefine(check);
export const offeringDraft=z.strictObject({...fields,expectedRevision:positive.optional()}).superRefine(check);
export const offeringReceipt=z.strictObject({offeringId:id,targetId:id,revision:positive});
export type OfferingDraft=z.infer<typeof offeringDraft>;
export type OfferingReceipt=z.infer<typeof offeringReceipt>;
export type OfferingView=OfferingReceipt & {draft:OfferingDraft;artwork?:string;organizer:string};
