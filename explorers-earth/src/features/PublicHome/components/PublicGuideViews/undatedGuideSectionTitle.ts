export function undatedGuideSectionTitle(title: unknown, fallback: string) {
  if (typeof title !== "string") return fallback;
  return title.trim().replace(/^Day \d+(?::\s*|\s+|$)/i, "").trim() || fallback;
}
