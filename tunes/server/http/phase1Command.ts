import { fromNodeHeaders } from "#auth-runtime";
import type { RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { commandKeySchema } from "../../shared/phase1/command";
import { commandActor, CommandError, type CommandActor } from "../application/phase1/command";
import { AuthorizationError } from "../application/authorization";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { requestIdFor } from "./requestId";
import { classifyUnexpectedError, logServerError } from "./unexpectedError";

type CommandRoute<B extends z.ZodObject, P extends z.ZodObject, T> = {
  enabled: boolean;
  auth: ExplorersAuth;
  pool: Pick<Pool, "query">;
  config: Pick<ExplorersAuthConfig, "baseURL">;
  body: B;
  params: P;
  sessionPrecondition?: (actor: CommandActor, header: string | undefined, body: z.output<B>) => boolean;
  execute: (input: { actor: CommandActor; requestId: string; body: z.output<B>; params: z.output<P> }) => Promise<T>;
};

function strictInput<S extends z.ZodObject>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.strict().safeParse(value);
  if (!parsed.success) {
    // Only the route's own field names can be returned. Never echo invalid keys or values.
    const fields = parsed.error.issues.map(issue => issue.path[0])
      .filter((key): key is string => typeof key === "string" && Object.hasOwn(schema.shape, key));
    throw new CommandError("INVALID_INPUT", { fields: [...new Set(fields)] });
  }
  return parsed.data as z.output<S>;
}

export function phase1Command<B extends z.ZodObject, P extends z.ZodObject, T>(
  route: CommandRoute<B, P, T>,
): RequestHandler {
  return async (req, res) => {
    const requestId = requestIdFor(req);
    res.set("Cache-Control", "no-store").set("X-Request-Id", requestId);
    try {
      if (!route.enabled || !["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
        throw new CommandError("NOT_FOUND");
      }
      // Exact origin plus a non-simple JSON request with a mandatory custom
      // header. A cross-site form cannot supply the command key.
      const site = req.get("Sec-Fetch-Site");
      if (req.get("Origin") !== route.config.baseURL || (site !== undefined && site !== "same-origin")) {
        throw new CommandError("FORBIDDEN");
      }
      const key = commandKeySchema.safeParse(req.get("Idempotency-Key"));
      if (!key.success || !req.is("application/json") || Object.keys(req.query).length ||
          ["ownerId", "userId", "accountId", "actorId"].some(field => Object.hasOwn(req.body ?? {}, field))) {
        throw new CommandError("INVALID_INPUT");
      }
      const params = strictInput(route.params, req.params);
      const body = strictInput(route.body, req.body);
      const cookieName = (await route.auth.$context).authCookies.sessionToken.name;
      const credentials = req.headers.cookie?.split(";").filter(part => part.split("=", 1)[0].trim() === cookieName);
      if (credentials?.length !== 1 || ["authorization", "x-account-id", "x-user-id"]
        .some(name => req.headers[name] !== undefined)) throw new CommandError("UNAUTHENTICATED");
      const session = await route.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session?.user?.id || !session.session?.id) throw new CommandError("UNAUTHENTICATED");
      const actor = await commandActor(route.pool, session.user.id, session.session.id);
      if (route.sessionPrecondition && !route.sessionPrecondition(actor, req.get("X-Viewer-Intent"), body)) {
        throw new CommandError("FORBIDDEN");
      }
      res.json(await route.execute({ actor, requestId: key.data, params, body }));
    } catch (error) {
      let failure: CommandError;
      if (error instanceof CommandError) failure = error;
      else if (error instanceof AuthorizationError) failure = new CommandError(error.status === 503 ? "UNAVAILABLE" : error.code);
      else {
        failure = new CommandError(classifyUnexpectedError(error).kind === "capacity" ? "RATE_LIMITED" : "UNAVAILABLE");
        logServerError(req, requestId, failure.status, error);
      }
      const retryable = failure.status === 503 || failure.status === 429;
      if (retryable) res.set("Retry-After", "1");
      res.status(failure.status).json({ error: {
        code: failure.code, message: failure.message, requestId, ...failure.details, ...(retryable && { retryable: true }),
      } });
    }
  };
}
