import { z } from "zod";
import { exploreHistorySchema } from "../Explore/exploreHistory";

const key = "explorers-return-intent";
const lifetime = 10 * 60_000;
const queryKeys = new Set(["tab", "date", "list", "category", "new", "page", "sort", "source", "ref",
  "day", "section", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]);
const identifier = /^[\p{L}\p{N}_.-]{1,160}$/u;
const reserved = /^\/(?:api|graphql|login|register|google-auth|reactivate(?:-confirm)?|invite|share|accept|claim)(?:\/|$)/i;

// A callback may restore navigation, never a credential, an arbitrary redirect or an instruction to write.
function allowedRoute(route: string) {
  try {
    if (!/^\/[^/\\]/.test(route) || /[\s\\]/.test(route)) return false;
    const url = new URL(route, window.location.origin);
    const path = decodeURIComponent(url.pathname);
    if (url.origin !== window.location.origin || reserved.test(path) || /%2f/i.test(url.pathname)) return false;
    if (!path.slice(1).replace(/\/$/, "").split("/").every(part => identifier.test(part))) return false;
    if (url.hash && !identifier.test(decodeURIComponent(url.hash.slice(1)))) return false;
    return Array.from(url.searchParams).every(([name, value]) => queryKeys.has(name) && identifier.test(value));
  } catch { return false; }
}

const intentSchema = z.object({
  route: z.string().max(2048).refine(allowedRoute),
  action: z.enum(["visit", "save", "join", "request", "accept", "claim"]),
  target: z.string().regex(identifier).optional(),
  date: z.string().date().optional(),
  scheduleRevision: z.int().positive().optional(),
  exploreContext: exploreHistorySchema.optional().catch(undefined),
  createdAt: z.number().int(),
}).strict();

export type ReturnIntent = Omit<z.infer<typeof intentSchema>, "createdAt">;

export function clearReturnIntent() {
  try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}

export function rememberReturnIntent(intent: ReturnIntent) {
  clearReturnIntent();
  const result = intentSchema.safeParse({ ...intent, createdAt: Date.now() });
  if (!result.success) return;
  try { sessionStorage.setItem(key, JSON.stringify(result.data)); } catch { /* Fall back to the dashboard. */ }
}

export function takeReturnIntent(): ReturnIntent | null {
  try {
    const raw = sessionStorage.getItem(key);
    clearReturnIntent();
    if (!raw) return null;
    const { createdAt, ...intent } = intentSchema.parse(JSON.parse(raw));
    const age = Date.now() - createdAt;
    return age >= 0 && age < lifetime ? intent : null;
  } catch { return null; }
}
