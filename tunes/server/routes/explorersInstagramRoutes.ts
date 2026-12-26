import type { Express, Request, Response } from "express";
import { instagramCallbackPath } from "../auth/instagramLoginConfig";
import { InstagramLoginProviderError, isInstagramAuthorizationCode } from "../auth/instagramLoginProvider";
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
  async function requireSettingsSession(request: Request) {
    const session = await requireSession(request);
    if (request.get("x-explorers-expected-user") !== session.userId) {
      throw new AuthorizationError(403, "FORBIDDEN", "The signed-in account changed");
    }
    return session;
  }

  app.get(connectionPath, async (request, response) => {
    privateResponse(response);
    try {
      const session = await requireSettingsSession(request);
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
      const session = await requireSettingsSession(request);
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
      await connections.disconnect(await requireSettingsSession(request));
      response.status(204).end();
    } catch (error) {
      sendConnectionError(response, error);
    }
  });

  app.get(instagramCallbackPath, async (request, response) => {
    privateResponse(response);
    if (request.path !== instagramCallbackPath) {
      response.status(404).end();
      return;
    }
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).end();
      return;
    }
    const { state, code, error } = request.query;
    let result = "error";
    try {
      if (typeof state === "string" && /^[A-Za-z0-9_-]{43}$/.test(state)) {
        if (isInstagramAuthorizationCode(code) && error === undefined) {
          await connections.complete(await requireSession(request), state, code);
          result = "connected";
        } else if (error === "access_denied" && code === undefined) {
          await connections.cancel(await requireSession(request), state);
          result = "canceled";
        }
      }
    } catch (failure) {
      if (failure instanceof InstagramLoginProviderError && failure.code === "unsupported_account") result = "unsupported";
    }
    response.redirect(303, `/settings?tab=account&instagram=${result}`);
  });
}
