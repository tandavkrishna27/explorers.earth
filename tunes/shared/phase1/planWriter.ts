import {z} from "zod";
import {firstThemeItemInputSchema,guideCollectionDetailsSchema,guideReadableBlocksSchema,guideTimeLabelSchema,GUIDE_DAY_ITEM_LIMIT,GUIDE_SECTION_LIMIT} from "../explorersGuideContract";

const id=z.uuid();
const blocks=z.unknown().transform((input,ctx)=>{
  const result=guideReadableBlocksSchema.safeParse(input);
  if(result.success) return result.data;
  ctx.addIssue({code:"custom",message:"Invalid Guide section blocks"});
  return z.NEVER;
});
const details=z.unknown().transform((input,ctx)=>{
  const result=guideCollectionDetailsSchema.safeParse(input);
  if(result.success) return result.data;
  ctx.addIssue({code:"custom",message:"Invalid Guide details"});
  return z.NEVER;
});
const timeLabel=z.unknown().transform((input,ctx)=>{
  const result=guideTimeLabelSchema.nullable().safeParse(input);
  if(result.success)return result.data;
  ctx.addIssue({code:"custom",message:"Invalid Guide time label"});
  return z.NEVER;
}).default(null);
const firstThemeItem=z.unknown().transform((input,ctx)=>{
  const result=firstThemeItemInputSchema.safeParse(input);
  if(result.success) return result.data;
  ctx.addIssue({code:"custom",message:"Invalid first Theme Guide item"});
  return z.NEVER;
});
const title=z.string().trim().min(1).max(200);
const description=z.string().trim().max(5000).nullable();
export const planSection=z.strictObject({
  title:z.string().trim().max(200),
  description,
  blocks
});
export const createPlan=z.strictObject({
  title,description,details,
  sections:z.array(planSection).max(GUIDE_SECTION_LIMIT),
  coverMediaId:id.optional()
});
export const updatePlan=z.strictObject({
  expectedRevision:z.int().positive(),
  expectedLegacyRevision:z.int().nonnegative(),
  changes:z.array(z.discriminatedUnion("type",[
    z.strictObject({type:z.literal("details"),details}),
    z.strictObject({type:z.literal("section"),sectionId:id,section:planSection}),
    z.strictObject({type:z.literal("addOwnedListItem"),sectionId:id,recommendationId:id,collectionId:id.nullable(),
      timeLabel,at:z.int().nonnegative().max(GUIDE_DAY_ITEM_LIMIT).optional()}),
    z.strictObject({type:z.literal("firstThemeItem"),item:firstThemeItem}),
    z.strictObject({type:z.literal("title"),title,description}),
    z.strictObject({type:z.literal("setCover"),mediaId:id.nullable()}),
    z.strictObject({type:z.literal("sections"),sections:z.array(z.strictObject({
      id:id.optional(),copyFromId:id.optional(),title:z.string().trim().max(200),description,blocks,
    }).refine(section=>!(section.id&&section.copyFromId),{message:"A section cannot update and copy at once"})).max(GUIDE_SECTION_LIMIT)}),
  ])).min(1).max(GUIDE_SECTION_LIMIT)
});
