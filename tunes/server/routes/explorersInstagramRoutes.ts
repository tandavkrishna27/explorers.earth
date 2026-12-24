import type { Express, Request, Response } from "express";
import { instagramCallbackPath } from "../auth/instagramLoginConfig";
import { InstagramLoginProviderError } from "../auth/instagramLoginProvider";
import { AuthorizationError } from "../application/authorization";

type InstagramSession = { userId: string; sessionId: string; sessionVersion: number };
type InstagramConnection = { username: string; verifiedAt: string };
type InstagramConnectionActions = {
  read(userId: string): Promise<InstagramConnection | null>;
  begin(session: InstagramSession): Promise<string>;
  cancel(session: InstagramSession, state: string): Promise<void>;
  complete(session: InstagramSession, state: string, code: string): Promise<InstagramConnection>;
  disconnect(session: InstagramSession): Promise<void>;
};

const connectionPath = "/api/explorers/v1/instagram/connection";

function privateResponse(response: Response) {
  response.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
}

function sendConnectionError(response: Response, error: unknown) {
  if (error instanceof AuthorizationError) {
    response.status(error.status).json({ error: error.code });
    return;
  }
  response.status(503).json({ error: "connection_unavailable" });
}

export function setupExplorersInstagramRoutes(
  app: Express,
  origin: string,
  requireSession: (request: Request) => Promise<InstagramSession>,
  connections: InstagramConnectionActions,
) {
  app.get(connectionPath, async (request, response) => {
    privateResponse(response);
    try {
      const session = await requireSession(request);
      const current = await connections.read(session.userId);
      response.json({ connection: current && { username: current.username, verifiedAt: current.verifiedAt } });
    } catch (error) {
      sendConnectionError(response, error);
    }
  });

  app.post(connectionPath + "/start", async (request, response) => {
    privateResponse(response);
    if (request.get("origin") !== origin) {
      response.status(403).json({ error: "FORBIDDEN" });
      return;
    }
    try {
      const session = await requireSession(request);
      response.json({ authorizationUrl: await connections.begin(session) });
    } catch (error) {
      sendConnectionError(response, error);
    }
  });

  app.delete(connectionPath, async (request, response) => {
    privateResponse(response);
    if (request.get("origin") !== origin) {
      response.status(403).json({ error: "FORBIDDEN" });
      return;
    }
    try {
      await connections.disconnect(await requireSession(request));
      response.status(204).end();
    } catch (error) {
      sendConnectionError(response, error);
    }
  });

  app.get(instagramCallbackPath, async (request, response) => {
    privateResponse(response);
    const { state, code, error } = request.query;
    let result = "error";
    try {
      const session = await requireSession(request);
      if (typeof state === "string" && typeof code === "string" && error === undefined) {
        await connections.complete(session, state, code);
        result = "connected";
      } else if (typeof state === "string" && typeof error === "string" && code === undefined) {
        await connections.cancel(session, state);
        result = error === "access_denied" ? "canceled" : "error";
      }
    } catch (failure) {
      if (failure instanceof InstagramLoginProviderError && failure.code === "unsupported_account") result = "unsupported";
    }
    response.redirect(303, `/settings?tab=account&instagram=${result}`);
  });
}
