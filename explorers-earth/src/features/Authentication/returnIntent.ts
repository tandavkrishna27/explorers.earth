import { z } from "zod";
import { isReservedHandle } from "../../../../tunes/shared/explorersReservedHandles";
import { exploreHistorySchema } from "../Explore/exploreHistory";

const key = "explorers-return-intent";
const lifetime = 10 * 60_000;
const queryKeys = new Set(["tab", "date", "list", "category", "new", "page", "sort", "source", "ref",
  "day", "section", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]);
const identifier = /^[\p{L}\p{N}_.-]{1,160}$/u;
const reserved = /^\/(?:api|graphql|login|register|google-auth|reactivate(?:-confirm)?|invite|share|accept|claim)(?:\/|$)/i;
export const guideReaderSections = ["journey", "details", "transportation", "stay", "tips"] as const;
export type GuideReaderSection = typeof guideReaderSections[number];
const guideDay = /^day-[1-9]\d{0,2}$/;

export function isGuideReaderSection(value: unknown): value is GuideReaderSection {
  return guideReaderSections.some(section => section === value);
}

function publicGuideSaveRoute(route: string) {
  if (!allowedRoute(route)) return false;
  const url = new URL(route, window.location.origin);
  const [handle, category, slug, ...extra] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (!handle || isReservedHandle(handle) || category !== "guides" || !slug || extra.length || url.hash) return false;
  const query = [...url.searchParams];
  return new Set(query.map(([key]) => key)).size === query.length && query.every(([key, value]) =>
    (key === "day" && guideDay.test(value)) || (key === "section" && isGuideReaderSection(value)));
}

export function guideSaveIntent(pathname: string, id: string, day: string, section: GuideReaderSection): ReturnIntent | null {
  if (pathname.includes("?") || pathname.includes("#")) return null;
  const query = new URLSearchParams();
  if (guideDay.test(day)) query.set("day", day);
  if (section !== "journey") query.set("section", section);
  const route = pathname + (query.size ? "?" + query : "");
  return identifier.test(id) && publicGuideSaveRoute(route) ? {route, action:"save-guide", target:id} : null;
}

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
  action: z.enum(["visit", "save", "save-guide", "join", "request", "accept", "claim"]),
  target: z.string().regex(identifier).optional(),
  date: z.string().date().optional(),
  scheduleRevision: z.int().positive().optional(),
  exploreContext: exploreHistorySchema.optional().catch(undefined),
  createdAt: z.number().int(),
}).strict().refine(intent => intent.action !== "save-guide" ||
  Boolean(intent.target && publicGuideSaveRoute(intent.route) && !intent.date && !intent.scheduleRevision && !intent.exploreContext));

export type ReturnIntent = Omit<z.infer<typeof intentSchema>, "createdAt">;
export const guideSaveResumeSchema = z.strictObject({
  targetId:z.string().regex(identifier), path:z.string().refine(path => !path.includes("?") && publicGuideSaveRoute(path)),
  generation:z.number().int().nonnegative(), expiresAt:z.number().int(),
});
export function clearReturnIntent() {
  try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}

export function rememberReturnIntent(intent: ReturnIntent) {
  clearReturnIntent();
  const result = intentSchema.safeParse({ ...intent, createdAt: Date.now() });
  if (!result.success) return;
  try { sessionStorage.setItem(key, JSON.stringify(result.data)); } catch { /* Fall back to the dashboard. */ }
}

export function takeReturnIntent(): (ReturnIntent & {expiresAt:number}) | null {
  try {
    const raw = sessionStorage.getItem(key);
    clearReturnIntent();
    if (!raw) return null;
    const { createdAt, ...intent } = intentSchema.parse(JSON.parse(raw));
    const age = Date.now() - createdAt;
    return age >= 0 && age < lifetime ? {...intent,expiresAt:createdAt+lifetime} : null;
  } catch { return null; }
}
