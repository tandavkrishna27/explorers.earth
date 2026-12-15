import {z} from "zod";
export const claimOfferSchema=z.object({publicationId:z.uuid(),revision:z.int().positive(),handle:z.string().regex(/^[a-z][a-z0-9-]{2,29}$/)});
export const claimAttemptSchema=claimOfferSchema.omit({handle:true}).extend({
  accountId:z.uuid(),id:z.uuid(),state:z.enum(["pending","approved","cancelled","conflict","rejected","expired"])
});
export type ClaimAttempt=z.infer<typeof claimAttemptSchema>;
export type ClaimOffer=z.infer<typeof claimOfferSchema>;
