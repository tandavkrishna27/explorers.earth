import {connectionEdits} from "./connections";
import { z } from "zod";
import { catalogSelection, providerSuggestion } from "./catalog";

const text = (limit:number) => z.string().trim().min(1).max(limit).regex(/^[^\x00]*$/);
const titles = z.array(text(200)).max(50);
export const experiencePlan = z.strictObject({
  summary:text(3000).optional(), delivery:z.enum(["in_person","online","hybrid"]).optional(),
  formatLabel:text(120).optional(), season:text(200).optional(), flexible:z.boolean().optional(),
  durationQty:z.int().positive().max(10000).optional(),
  durationUnit:z.enum(["minute","hour","day","week"]).optional(),
  extraMinutes:z.int().min(0).max(59).optional(),
  steps:titles.optional(), packing:titles.optional(),
}).refine(p => (p.durationQty === undefined) === (p.durationUnit === undefined)
  && (p.extraMinutes === undefined || p.durationUnit === "hour"));

export const recommendExperienceBody = z.strictObject({
  connections:connectionEdits.optional(),
  subject:z.union([catalogSelection,z.strictObject({
    title:text(200), family:z.enum(["tours","outdoor","food","classes","wellness","visits","events","nature"]),
    plan:experiencePlan.optional(),
  })]),
  list:z.union([z.strictObject({listId:z.uuid(),expectedRevision:z.int().positive()}),z.strictObject({title:text(120)})]),
  note:text(5000).optional(), selfGuided:z.boolean().optional(), place:z.uuid().optional(),
  sourceUrl:text(2048).refine(value => {
    try {
      const url = new URL(value);
      return /^https:\/\//i.test(value) && !/[\s\\]/.test(value) && !url.username && !url.password;
    } catch { return false; }
  }).optional(),
  provider:z.union([z.strictObject({profileId:z.uuid()}),providerSuggestion.refine(p=>!p.value.includes("\0"))]).optional(),
  mediaIds:z.array(z.uuid().toLowerCase()).max(20).refine(ids=>new Set(ids).size===ids.length).optional(),
});
export const recommendExperienceCommand = recommendExperienceBody.extend({requestId:z.uuid()});
export const recommendExperienceResult = z.strictObject({
  targetId:z.uuid(), recommendationId:z.uuid(), listId:z.uuid(), revision:z.int().positive(),
});
export type ExperiencePlan = z.infer<typeof experiencePlan>;
export type RecommendExperienceBody = z.infer<typeof recommendExperienceBody>;
export type RecommendExperienceCommand = z.infer<typeof recommendExperienceCommand>;
export type RecommendExperienceResult = z.infer<typeof recommendExperienceResult>;
