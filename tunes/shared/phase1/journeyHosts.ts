import {z} from "zod";

export const publicJourneyHostSchema=z.strictObject({
  handle:z.string().trim().min(1),
  displayName:z.string().trim().min(1),
  avatarMediaId:z.uuid().nullable(),
});

export type PublicJourneyHost= z.infer<typeof publicJourneyHostSchema>;
