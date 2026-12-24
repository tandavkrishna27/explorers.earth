import { z } from "zod";

export const timelineRole = z.enum(["organizer", "editor", "viewer", "attendee", "invitee"]);
export const timelineStatus = z.enum([
  "scheduled", "invited", "requested", "confirmed", "withdrawn", "declined", "removed", "cancelled",
]);
export const timelineItem = z.strictObject({
  targetId: z.uuid(),
  title: z.string(),
  status: timelineStatus,
  roles: z.array(timelineRole),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timeZone: z.string().nullable(),
  offeringId: z.uuid().optional(),
  runId: z.uuid().optional(),
  tripId: z.uuid().optional(),
  endedEarly: z.boolean().optional(),
  historicalTrip: z.boolean().optional(),
  invitation: z.strictObject({ id: z.uuid(), expiresAt: z.iso.datetime() }).optional(),
});
export const timelinePage = z.strictObject({
  items: z.array(timelineItem),
  nextCursor: z.string().nullable(),
});
export type TimelineItem = z.infer<typeof timelineItem>;
export type TimelinePage = z.infer<typeof timelinePage>;
