import type { Pool } from "pg";
import { z } from "zod";
import { timelineItem, timelinePage, type TimelinePage } from "../../../shared/phase1/timeline";
import type { SharingKeys } from "./invitations";
import { commandActor, CommandError, type CommandActor } from "./command";
import { deliveryAddress } from "../emailSuppression";

const cursorSchema = z.tuple([z.iso.datetime(), z.int().min(0).max(2), z.iso.datetime(), z.uuid()]);
type Cursor = z.infer<typeof cursorSchema>;
type Options = { cursor?: string; limit: number; targetId?: string };

function decodeCursor(raw: string): Cursor {
  try {
    const decoded = Buffer.from(raw, "base64url");
    if (decoded.toString("base64url") !== raw) throw Error("Unexpected cursor encoding");
    return cursorSchema.parse(JSON.parse(decoded.toString("utf8")));
  } catch {
    throw new CommandError("INVALID_INPUT");
  }
}

function recipientEvidence(keys: SharingKeys | undefined, email: string | undefined) {
  if (!keys || !email) return null;
  try {
    return Buffer.from(keys.addressDigest(deliveryAddress(email)), "hex");
  } catch {
    return null;
  }
}

const selectTimeline = "SELECT * FROM public.phase1_timeline($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";

type Row = {
  target_id: string; run_id: string; offering_id: string; starts_at: Date; ends_at: Date; zone: string | null; title: string | null;
  cancelled: boolean; organizer: boolean; editor: boolean; viewer: boolean; state: string | null;
  invite_id: string | null; expires_at: Date | null; show_details: boolean; bucket: number; sort_at: Date;
};

export async function timeline(pool: Pool, actor: CommandActor, options: Options, keys?: SharingKeys): Promise<TimelinePage> {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50) throw new CommandError("INVALID_INPUT");
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const now = cursor?.[0] ?? new Date().toISOString();
  const { rows: [user] } = await pool.query<{ email: string }>(
    "SELECT email FROM public.auth_user WHERE id = $1 AND email_verified", [actor.userId],
  );
  const { rows } = await pool.query<Row>(selectTimeline, [
    actor.userId, actor.sessionId, user?.email ?? null, recipientEvidence(keys, user?.email), options.targetId ?? null,
    now, cursor?.[1] ?? null, cursor?.[2] ?? null, cursor?.[3] ?? null, options.limit + 1,
  ]);
  // Preserve a typed session error when a session changes between route admission and the snapshot.
  if (rows.length === 0) await commandActor(pool, actor.userId, actor.sessionId);
  if (options.targetId && rows.length === 0) throw new CommandError("NOT_FOUND");
  const pageRows=rows.slice(0, options.limit);
  const tripIds=pageRows.map(row=>row.target_id);
  const endedEarly=new Set<string>();
  if(tripIds.length){
    const states=await pool.query<{target_id:string}>(
      "SELECT target_id FROM public.phase1_ended_early_targets($1,$2,$3::uuid[]) target_id",
      [actor.userId,actor.sessionId,tripIds]);
    for(const state of states.rows)endedEarly.add(state.target_id);
  }
  const items = pageRows.map(row => {
    // Only the policy reader's fixed labels can enter the redacted path.
    const historicalTrip=!row.show_details&&row.title!==null&&
      ["Cancelled Trip","Trip ended early","Completed Trip","Trip"].includes(row.title);
    const endedEarlyBeforeArchive=historicalTrip&&row.title==="Trip ended early";
    return timelineItem.parse({
      targetId: row.target_id,
      title: row.show_details||historicalTrip
        ? (endedEarlyBeforeArchive ? "Trip" : row.title ?? "Experience")
        : (row.cancelled || row.state === "cancelled" ? "Cancelled experience" : "Experience"),
      status: row.cancelled ? "cancelled" : row.state ?? (row.invite_id && !row.organizer && !row.editor ? "invited" : "scheduled"),
      roles: [
        ...(row.organizer ? ["organizer"] : []),
        ...(row.editor ? ["editor"] : []),
        ...(row.viewer ? ["viewer"] : []),
        ...(row.state ? ["attendee"] : []),
        ...(row.invite_id ? ["invitee"] : []),
      ],
      startsAt: row.show_details ? row.starts_at.toISOString() : null,
      endsAt: row.show_details ? row.ends_at.toISOString() : null,
      timeZone: row.show_details ? row.zone : null,
      ...(row.organizer && row.run_id ? (row.offering_id?{ offeringId: row.offering_id, runId: row.run_id }:{tripId:row.run_id}) : {}),
      ...(historicalTrip?{historicalTrip:true}:{}),
      ...(endedEarly.has(row.target_id)||endedEarlyBeforeArchive?{endedEarly:true}:{}),
      ...(row.invite_id && row.expires_at ? { invitation: { id: row.invite_id, expiresAt: row.expires_at.toISOString() } } : {}),
    });
  });
  const last = rows[options.limit - 1];
  const nextCursor = rows.length > options.limit
    ? Buffer.from(JSON.stringify([now, last.bucket, last.sort_at.toISOString(), last.target_id])).toString("base64url")
    : null;
  return timelinePage.parse({ items, nextCursor });
}
