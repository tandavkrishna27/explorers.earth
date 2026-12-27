import { z } from "zod";

export const commandKeySchema = z.uuid();
export const receiptSchema = z.strictObject({
  resultRef: z.uuid(),
  revision: z.int().nonnegative(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const commandErrors = {
  UNAUTHENTICATED: [401, "Sign in to continue."],
  FORBIDDEN: [403, "This action is not permitted."],
  NOT_FOUND: [404, "The resource is unavailable."],
  FULL: [409, "There are no places left."],
  CLOSED: [409, "Registration is closed."],
  CONFLICT: [409, "The resource has changed."],
  REQUEST_MISMATCH: [409, "This request key was used with different input."],
  REQUEST_EXPIRED: [409, "The result of this action is no longer available."],
  RESOURCE_TOO_LARGE: [413, "The request is too large."],
  MAPPED_STOP_REQUIRED: [422, "Add at least one mapped stop before publishing this itinerary."],
  STAY_CHECKOUT_CONFLICT: [422, "Choose or clear the affected checkout in Stay before changing the itinerary days."],
  INVALID_INPUT: [422, "Check the request fields."],
  RATE_LIMITED: [429, "Too many requests. Try again shortly."],
  UNAVAILABLE: [503, "The service is temporarily unavailable."],
} as const;
export type CommandErrorCode = keyof typeof commandErrors;
