import type { Express } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { AuthorizationError } from "../application/authorization";
import { CommandError } from "../application/phase1/command";
import type { SharingKeys } from "../application/phase1/invitations";
import { timeline } from "../application/phase1/timeline";
import type { ExplorersAuth } from "../auth/betterAuth";
import { requestIdFor } from "../http/requestId";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer } from "../middleware/viewer";

const querySchema = z.strictObject({
  cursor: z.string().regex(/^[\w-]{1,240}$/).optional(),
  limit: z.string().regex(/^([1-9]|[1-4][0-9]|50)$/).optional(),
  targetId: z.uuid().optional(),
}).refine(query => !query.targetId || (!query.cursor && !query.limit));

export function setupTimeline(app: Express, pool: Pool, auth: ExplorersAuth, enabled: boolean, keys?: SharingKeys) {
  app.get("/api/explorers/v1/viewer/timeline", async (req, res) => {
    const requestId = requestIdFor(req);
    res.set("Cache-Control", "private, no-store").set("X-Request-Id", requestId);
    if (!enabled) return void res.sendStatus(404);
    try {
      const query = querySchema.safeParse(req.query);
      if (!query.success) throw new AuthorizationError(422, "INVALID_INPUT", "Invalid Timeline request");
      const actor = await requireViewer(req, auth, pool, query.data.targetId ?? query.data);
      if (actor.viewer.state !== "viewer" && actor.viewer.state !== "publisher") {
        throw new CommandError("FORBIDDEN");
      }
      const { cursor, targetId, limit } = query.data;
      res.json(await timeline(pool, actor, { cursor, targetId, limit: Number(limit ?? 20) }, keys));
    } catch (error) {
      if (error instanceof CommandError) {
        return void res.status(error.status).json({ error: { code: error.code, message: error.message, requestId } });
      }
      sendActorError(req, res, error);
    }
  });
}
