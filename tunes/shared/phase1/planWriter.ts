import {z} from "zod";
import {guideCollectionDetailsSchema,guideReadableBlocksSchema,GUIDE_SECTION_LIMIT} from "../explorersGuideContract";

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
    z.strictObject({type:z.literal("section"),sectionId:id,section:planSection}),
    z.strictObject({type:z.literal("title"),title,description}),
  ])).min(1).max(GUIDE_SECTION_LIMIT)
});
