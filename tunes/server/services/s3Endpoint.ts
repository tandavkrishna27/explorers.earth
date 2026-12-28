export function isR2Endpoint(endpoint: string | undefined): endpoint is string {
  return typeof endpoint === "string" && endpoint === endpoint.trim()
    && /^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint);
}
