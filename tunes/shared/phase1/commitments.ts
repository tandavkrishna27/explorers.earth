import {z} from "zod";
import {runEdit} from "./runs";

export const commitmentChange=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("move"),schedule:runEdit}),
  z.strictObject({action:z.literal("capacity"),capacity:z.int().positive().nullable()}),
  z.strictObject({action:z.literal("cancel")}),
]);
export const commitmentPreview=z.strictObject({change:commitmentChange});
export const commitmentApply=commitmentPreview.extend({
  token:z.string().min(1).max(65536).regex(/^[A-Za-z0-9_-]+$/)
});
export type CommitmentChange=z.infer<typeof commitmentChange>;
