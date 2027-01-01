const reservedProfileRoutes = new Set([
  "about", "accounts", "api", "developer", "direct", "directory", "explore", "legal",
  "p", "privacy", "reel", "reels", "share", "stories", "tv", "web",
]);

/** Canonical comparison key for an Instagram profile handle, not a proof of ownership. */
export function normalizeInstagramHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^@?[A-Za-z0-9._]{1,30}$/.test(trimmed)) return null;
  const handle = trimmed.replace(/^@/, "").toLowerCase();
  if (handle.startsWith(".") || handle.endsWith(".") || handle.includes("..") || reservedProfileRoutes.has(handle)) {
    return null;
  }
  return handle;
}
