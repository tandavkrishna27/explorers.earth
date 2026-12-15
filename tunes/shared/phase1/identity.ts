import { z } from "zod";

export const viewerSchema = z.object({
  loginId: z.string().min(1),
  publisherId: z.string().uuid().nullable(),
  state: z.enum(["viewer", "publisher", "claim-pending", "restricted", "recovery"]),
}).strict().refine(({state, publisherId}) =>
  state === "restricted" || (state === "publisher" || state === "recovery") === (publisherId !== null));
export type Viewer = z.infer<typeof viewerSchema>;

export const publisherIntentSchema = z.object({ intent: z.literal("publish") }).strict();
