export type SeedIdentity = {
  platform: "instagram" | "tiktok";
  handle: string;
  url: string;
  providerId?: string;
};

export type Observation = Omit<SeedIdentity, "url"> & {
  subject: string;
  kind: "account" | "person" | "draft";
  suppressed: boolean;
  historical: boolean;
};

const instagramRoutes = new Set([
  "about", "accounts", "api", "developer", "direct", "directory", "explore", "legal",
  "p", "privacy", "reel", "reels", "share", "stories", "tv", "web",
]);

function canonicalHandle(value: string) {
  return value.trim().replace(/^@/, "").toLowerCase();
}

export function normalizeIdentity(input: SeedIdentity): SeedIdentity {
  if (!input || (input.platform !== "instagram" && input.platform !== "tiktok") ||
      typeof input.handle !== "string" || typeof input.url !== "string" ||
      (input.providerId !== undefined && typeof input.providerId !== "string")) {
    throw new TypeError("invalid_input");
  }
  const instagram = input.platform === "instagram";
  const providerId = input.providerId?.trim();
  const handle = canonicalHandle(input.handle);
  if (!/^@?[A-Za-z0-9._]+$/.test(input.handle.trim()) ||
      handle.length > (instagram ? 30 : 24) || handle.endsWith(".") ||
      (instagram && (handle.startsWith(".") || handle.includes("..") || instagramRoutes.has(handle))) ||
      (providerId !== undefined && !/^[\x21-\x7e]{1,255}$/.test(providerId))) {
    throw new TypeError("invalid_input");
  }

  // Check the supplied path before any URL parser can resolve dot segments.
  const path = instagram ? "instagram.com/" + handle : "tiktok.com/@" + handle;
  const profile = /^https:\/\/(?:www\.)?([a-z.]+\/@?[a-z0-9._]+)\/?(?:[?#]\S*)?$/i.exec(input.url.trim());
  if (profile?.[1].toLowerCase() !== path) throw new TypeError("invalid_input");
  const url = "https://www." + path + (instagram ? "/" : "");
  return { platform: input.platform, handle, url, ...(providerId && { providerId }) };
}

// An existing subject is a duplicate suggestion only, never proof of ownership.
export function matchIdentity(input: SeedIdentity, observations: Observation[]): "new" | "existing" | "review" | "blocked" {
  const identity = normalizeIdentity(input);
  const matches = observations.filter(row => row.platform === identity.platform && (
    (identity.providerId !== undefined && row.providerId === identity.providerId) ||
    canonicalHandle(row.handle) === identity.handle
  ));
  if (!matches.length) return "new";
  if (matches.some(row => row.suppressed)) return "blocked";

  const ids = new Set([identity.providerId, ...matches.map(row => row.providerId)]);
  ids.delete(undefined);
  if (ids.size > 1 || matches.some(row =>
    row.historical || row.kind === "person" || canonicalHandle(row.handle) !== identity.handle ||
    row.kind !== matches[0].kind || row.subject !== matches[0].subject
  )) return "review";
  return "existing";
}
