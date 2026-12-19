import { z } from "zod";
import { RESERVED_HANDLES } from "../../../shared/explorersReservedHandles";
import type { AdminContext } from "../context";
import { AdminError } from "../endpoints";

const category = z.enum(["places","guides","movies","books","games","apps","products","people"]);
const kind = z.enum(["list","guide","recommendation"]);
const version = z.string().regex(/^[1-9]\d{0,18}$/);
const cursor = z.string().regex(/^(0|[1-9]\d{0,7})$/).optional();
const query = z.string().trim().max(2048).regex(/^[^\x00-\x1f\x7f]*$/);
const date = z.union([z.iso.date(), z.iso.datetime()]).optional();
const period = { from: date, to: date };
const code = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional();
const inspectionId = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const lookupInput = z.strictObject({
  query, accountCursor:cursor, userCursor:cursor, contentCursor:cursor,
  type:z.enum(["Personal","Creator","Business"]).optional(),
  managerState:z.enum(["connected","disconnected","unclaimed","unknown","conflict"]).optional(),
  onboarding:z.enum(["incomplete","complete"]).optional(),
  status:code, held:z.boolean().optional(), linked:z.boolean().optional(), blocked:z.boolean().optional(), ...period,
});
export const historyInput = z.strictObject({
  cursor, actor:code, event:code, outcome:code, order:z.enum(["newest","oldest"]).optional(),
  query:query.optional(), ...period,
});
export const contentInput = z.strictObject({
  cursor:z.string().regex(/^(0|[1-9]\d{0,7})\.[a-f0-9]{64}$/).optional(),
  query:query.optional(), itemId:z.uuid().optional(), parentId:z.uuid().optional(), accountId:z.uuid().optional(), category:category.optional(), type:kind.optional(),
  direction:z.enum(["asc","desc"]).optional(), standalone:z.boolean().optional(),
  sort:z.enum(["updated","created","title","size"]).optional(), inspectionId:inspectionId.optional(),
  publication:z.enum(["draft","published"]).optional(), held:z.boolean().optional(), guestVisible:z.boolean().optional(),
  ...period,
}).refine(filter => !filter.parentId || !!filter.accountId);
export const holdInput = z.strictObject({
  status:z.enum(["active","due"]).default("active"), type:z.enum(["profile",...kind.options]).optional(),
  accountId:z.uuid().optional(), targetId:z.uuid().optional(),
  cursor:z.templateLiteral([z.uuid(),".",version]).optional(),
}).refine(filter => !filter.targetId || !!(filter.type && filter.accountId));
export const targetInput = z.strictObject({type:z.enum(["account",...kind.options]),id:z.uuid(),version,category:category.optional()});
export const detailInput = z.strictObject({type:kind,id:z.uuid(),version,accountId:z.uuid().optional(),inspectionId:inspectionId.optional()});
export const openInput = z.strictObject({accountId:z.uuid(),purpose:z.enum(["support","moderation","diagnosis"])});
export const scopeInput = z.strictObject({inspectionId});
export const userId = z.string().min(1).max(256).regex(/^[A-Za-z0-9._~-]+$/);

export function checked<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new AdminError(422,"invalid_input");
  const bounds = result.data as {from?:string; to?:string};
  if (bounds.from && bounds.to && Date.parse(bounds.from) >= Date.parse(bounds.to)) {
    throw new AdminError(422,"invalid_dates");
  }
  return result.data;
}

function invalid(): never { throw new AdminError(422,"invalid_search"); }

const handlePattern = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;
const reserved: ReadonlySet<string> = new Set(RESERVED_HANDLES);
function handleOf(input: string) {
  const handle = input.toLowerCase();
  if (!handlePattern.test(handle) || handle.includes("--") || reserved.has(handle)) invalid();
  return handle;
}

// No redirect requests, DNS, provider calls or search strings in the URL bar.
// Validate the raw segments before URL normalization can erase traversal.
export function parseSearch(input: string, origin: string) {
  const raw = checked(query, input);
  if (raw.startsWith("@")) return {handle: handleOf(raw.slice(1))};
  if (raw.startsWith("/") || /^https?:\/\//i.test(raw)) {
    if (/^[\/]{2}|\\|\s/.test(raw) || /(?:\/\.{1,2}(?:\/|$)|%)/.test(raw.split(/[?#]/)[0])) invalid();
    let url: URL;
    try { url = new URL(raw,origin); } catch { return invalid(); }
    if (url.origin !== origin || url.username || url.password) invalid();
    const parts = url.pathname.slice(1).replace(/\/$/,"").split("/");
    if (parts.length > 4 || parts.some(part => !part)) invalid();
    const handle = handleOf(parts[0]);
    if (parts.length === 1) return {handle};
    const routeCategory = checked(category, parts[1].toLowerCase());
    if (parts.length === 4 && !(routeCategory === "places" && ["map","placesmap"].includes(parts[3]))) invalid();
    const slug = parts[2];
    if (!slug || (routeCategory === "places" && slug === "map")) return {handle, routeCategory};
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 200) invalid();
    return {handle, routeCategory, slug};
  }
  if (/[\\/:?#]/.test(raw)) invalid();
  if (raw.includes("@")) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) invalid();
    return {email:raw.toLowerCase()};
  }
  return {search:raw};
}

export function publicDestination(origin: string, path: string | null) {
  if (path === null) return {url:null,qrUrl:null};
  if (!/^\/[a-z0-9-]+(?:\/[a-z0-9-]+){0,2}$/.test(path)) invalid();
  parseSearch(path,origin);
  const url = new URL(path,origin);
  const canonical = url.href;
  url.searchParams.set("utm_source","qr_code_scan");
  url.searchParams.set("utm_medium","qr_code");
  return {url:canonical, qrUrl:url.href};
}

export function inspectionDeadline(ctx: AdminContext) {
  const verified = ctx.verifiedAt.getTime();
  const limit = verified + 300_000;
  if (!(verified <= ctx.now.getTime() && ctx.now.getTime() < limit)) {
    throw new AdminError(403,"verification_required");
  }
  return limit;
}
