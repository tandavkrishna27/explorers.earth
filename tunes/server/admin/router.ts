import { createHash, randomUUID } from "node:crypto";
import { Router, json, urlencoded, type Request, type RequestHandler, type Response } from "express";
import { adminApi, EntryDenied, safeReturnPath, type SessionGeneration, type VerifiedFounder,
  type createAdminAuth } from "./auth/attempts";

// Use a separate host-only cookie for each tab's pending state. Never clear
// a newer callback binding when an older Google redirect arrives late.
export function cookieName(state: string | null) {
  if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw new EntryDenied();
  return "__Secure-ee_admin_attempt_" + createHash("sha256").update(state).digest("base64url");
}
export const cookie = { path: adminApi + "/auth", secure: true, httpOnly: true, sameSite: "lax" as const };
function readBinding(req: Request, name: string) {
  const values = (req.headers.cookie ?? "").split(";").map(pair => pair.trim())
    .filter(pair => pair.startsWith(name + "="));
  if (values.length !== 1) return "";
  return values[0].slice(name.length + 1);
}

type AuthBoundary = {
  origin: string;
  browserRedirect?: boolean;
  auth: ReturnType<typeof createAdminAuth>;
  activeSession?: (request: Request) => Promise<SessionGeneration | null>;
  // F5 must revalidate the grant, exact attempt receipt and current session
  // before issuing or rotating a cookie. There is no default sign-in handler.
  handoff: (verified: VerifiedFounder, req: Request, res: Response) => Promise<void>;
};

// Mount only on the private service under adminApi. This router has no
// enrollment endpoint and never uses creator cookies or the creator router.
export function adminAuthRouter(options: AuthBoundary) {
  const router = Router({ caseSensitive: true, strict: true });
  router.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" });
    next();
  });
  const handle: RequestHandler = async (req, res) => {
    const requestId = randomUUID();
    const fail = (status: number) => {
      if(options.browserRedirect && (status===403||status===503)) {
        return res.status(303).location("/super-admin?entry="+(status===403?"denied":"unavailable")).end();
      }
      return res.status(status).json({ code: "ENTRY_UNAVAILABLE", requestId });
    };
    try {
      const path = req.originalUrl.split("?")[0];
      if (path === adminApi + "/auth/start") {
        if (req.method !== "POST") { fail(405); return; }
        const body = req.body ?? {};
        if (req.get("origin") !== options.origin || req.originalUrl !== path ||
            !req.is(["application/json", "application/x-www-form-urlencoded"]) || Array.isArray(body) ||
            Object.keys(body).some(key => key !== "returnPath") ||
            (body.returnPath !== undefined && typeof body.returnPath !== "string") ||
            await options.activeSession?.(req)) throw new EntryDenied();
        const redirect = await options.auth.startAdminAuth({
          purpose: "sign_in", origin: options.origin, returnPath: safeReturnPath(body.returnPath ?? "/super-admin"),
        });
        res.cookie(cookieName(redirect.location.searchParams.get("state")), redirect.browserBinding, { ...cookie, maxAge: 300_000 });
        res.status(303).location(redirect.location.href).end();
        return;
      }
      if (path === adminApi + "/auth/callback/google") {
        if (req.method !== "GET") { fail(405); return; }
        const callback = new URL(req.originalUrl, options.origin);
        const name = cookieName(callback.searchParams.get("state"));
        const binding = readBinding(req, name);
        if (!/^[A-Za-z0-9_-]{43}$/.test(binding)) {
          await options.auth.discardAdminAuth(callback);
          throw new EntryDenied();
        }
        res.clearCookie(name, cookie);
        const session = await options.activeSession?.(req) ?? null;
        const verified = await options.auth.finishAdminAuth(callback, binding, session);
        const next = safeReturnPath(verified.returnPath);
        await options.handoff(verified, req, res);
        res.status(303).location(next).end();
        return;
      }
      fail(404);
    } catch (error) {
      if (!res.headersSent) fail(error instanceof EntryDenied ? 403 : 503);
    }
  };
  const wrongMethod: RequestHandler = (_req, res) => {
    res.status(405).json({ code: "ENTRY_UNAVAILABLE", requestId: randomUUID() });
  };
  router.post("/auth/start",
    urlencoded({ extended: false, limit: "2kb", parameterLimit: 3 }),
    json({ limit: "2kb", strict: true }), handle);
  router.all("/auth/start", wrongMethod);
  router.get("/auth/callback/google", handle);
  router.all("/auth/callback/google", wrongMethod);
  router.use((_: unknown, _req: Request, res: Response, _next: import("express").NextFunction) => {
    res.status(400).json({ code: "INVALID_REQUEST", requestId: randomUUID() });
  });
  return router;
}
