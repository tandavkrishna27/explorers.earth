// A syntax filter only. Never fetch these URLs or infer that a post is public
// just because a URL passes. Reviewers must confirm the evidence and permissions.
export function isPublicSeedUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.length > 2048 ||
      !/^https:\/\/[^/?#@\s\\\x00-\x1f]+(?:[/?#][^\s\\\x00-\x1f]*)?$/i.test(raw)) return false;
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  const host = url.hostname.replace(/\.$/, "");
  if (url.username || url.password || url.port || !host.includes(".") ||
      /(?:^|\.)(localhost|internal|local|lan|home|corp|onion|invalid|test|arpa)$/i.test(host) ||
      !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(host) ||
      host.split(".").some(label => !label || label.startsWith("-") || label.endsWith("-"))) return false;
  for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1).replaceAll('?', '&'))]) {
    for (const key of params.keys()) {
      const compact=key.toLowerCase().replace(/[^a-z0-9]/g,"");
      if (/(token|secret|password|credential|signature|apikey|accesskey|sessionid)$/.test(compact) ||
          /(?:^|[_-])(?:sig|key|auth|authorization|session|code)$/i.test(key)) return false;
    }
  }
  return true;
}
