import type { Express, Request, Response } from "express";
import { claimContinuationPath, claimIntentCookie, claimIntentLifetimeSeconds, createClaimIntent, readClaimIntent } from "../auth/claimContinuation";
import { isInstagramAuthorizationCode } from "../auth/instagramLoginProvider";

type ClaimSession = { userId: string; sessionId: string };
type ClaimContext = { intentId: string; session: ClaimSession | null };
type ClaimPage = {
  target: { username: string; displayName: string; photoUrl: string | null; expectedInstagramHandle: string | null };
  state: { kind: "signedOut" } | { kind: "signedIn"; connectedInstagramHandle: string | null } |
    { kind: "blocked"; reason: "alreadyClaimed" | "ambiguous" | "existingProfile" };
};

export interface ProfileClaimActions {
  available(handle: string): Promise<boolean>;
  start(context: ClaimContext, handle: string): Promise<boolean>;
  read(context: ClaimContext): Promise<ClaimPage | null>;
  startInstagram(context: ClaimContext & { session: ClaimSession }): Promise<string>;
  finishInstagram(context: ClaimContext & { session: ClaimSession }, state: string, code: string): Promise<void>;
  confirm(context: ClaimContext & { session: ClaimSession }): Promise<void>;
}

const claimApi = "/api/explorers/v1/claim";
const handlePattern = /^[a-z][a-z0-9-]{2,29}$/;
export const claimInstagramCallbackPath = claimApi + "/instagram/callback";

function privateResponse(response: Response) {
  response.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
}

export function setupExplorersProfileClaimRoutes(
  app: Express,
  config: { baseURL: string; secret: string },
  findSession: (request: Request) => Promise<ClaimSession | null>,
  claims: ProfileClaimActions,
) {
  const cookie = claimIntentCookie(config);
  const clear = (response: Response) => response.clearCookie(cookie.name, cookie.options);
  const intentFrom = (request: Request) => readClaimIntent(request.cookies?.[cookie.name], config.secret);
  const trustedWrite = (request: Request) => request.get("origin") === config.baseURL;

  app.get(claimApi + "/availability/:handle", async (request, response) => {
    privateResponse(response);
    const handle = request.params.handle;
    if (typeof handle !== "string" || !handlePattern.test(handle)) return response.status(404).end();
    try {
      return response.status(await claims.available(handle) ? 204 : 404).end();
    } catch {
      return response.status(503).end();
    }
  });

  app.post(claimApi + "/start", async (request, response) => {
    privateResponse(response);
    if (!trustedWrite(request)) return response.status(403).end();
    const handle: unknown = request.body?.handle;
    if (typeof handle !== "string" || !handlePattern.test(handle)) return response.status(422).end();
    try {
      const { intentId, value } = createClaimIntent(config.secret);
      if (!(await claims.start({ intentId, session: await findSession(request) }, handle))) return response.status(404).end();
      return response.cookie(cookie.name, value, {
        ...cookie.options, maxAge: claimIntentLifetimeSeconds * 1000,
      }).status(204).end();
    } catch {
      return response.status(503).end();
    }
  });

  app.get(claimApi, async (request, response) => {
    privateResponse(response);
    const intentId = intentFrom(request);
    if (!intentId) return response.status(404).end();
    try {
      const page = await claims.read({ intentId, session: await findSession(request) });
      if (!page) return response.status(404).end();
      const { username, displayName, photoUrl, expectedInstagramHandle } = page.target;
      const { state } = page;
      return response.json({
        target: { username, displayName, photoUrl, expectedInstagramHandle },
        state: state.kind === "signedIn"
          ? { kind: state.kind, connectedInstagramHandle: state.connectedInstagramHandle }
          : state.kind === "blocked" ? { kind: state.kind, reason: state.reason } : { kind: state.kind },
      });
    } catch {
      return response.status(503).end();
    }
  });

  app.post(claimApi + "/instagram", async (request, response) => {
    privateResponse(response);
    if (!trustedWrite(request)) return response.status(403).end();
    const intentId = intentFrom(request);
    if (!intentId) return response.status(404).end();
    try {
      const session = await findSession(request);
      if (!session) return response.status(401).end();
      return response.json({ authorizationUrl: await claims.startInstagram({ intentId, session }) });
    } catch {
      return response.status(409).end();
    }
  });

  app.get(claimInstagramCallbackPath, async (request, response) => {
    privateResponse(response);
    if (request.path !== claimInstagramCallbackPath) return response.status(404).end();
    if (request.method !== "GET") return response.set("Allow", "GET").status(405).end();
    const intentId = intentFrom(request);
    const { state, code, error } = request.query;
    if (intentId && error === undefined && typeof state === "string" && /^[A-Za-z0-9_-]{43}$/.test(state) &&
        isInstagramAuthorizationCode(code)) {
      try {
        const session = await findSession(request);
        if (session) {
          await claims.finishInstagram({ intentId, session }, state, code);
          return response.redirect(303, claimContinuationPath);
        }
      } catch {
        // Redirect with a fixed outcome and never include provider or session details.
      }
    }
    return response.redirect(303, claimContinuationPath + "?error=claim_unavailable");
  });

  app.post(claimApi + "/confirm", async (request, response) => {
    privateResponse(response);
    if (!trustedWrite(request)) return response.status(403).end();
    const intentId = intentFrom(request);
    if (!intentId) return response.status(404).end();
    try {
      const session = await findSession(request);
      if (!session) return response.status(401).end();
      await claims.confirm({ intentId, session });
      return clear(response).status(204).end();
    } catch {
      return response.status(409).end();
    }
  });
}
