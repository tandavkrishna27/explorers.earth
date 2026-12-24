const CONNECTION_PATH = "/api/explorers/v1/instagram/connection";

export interface InstagramConnection {
  username: string;
  verifiedAt: string;
}

const request = (path: string, method: "GET" | "POST" | "DELETE", userId: string, signal: AbortSignal) =>
  fetch(`${CONNECTION_PATH}${path}`, { method, credentials: "include", cache: "no-store", redirect: "error", signal,
    headers: { "X-Explorers-Expected-User": userId } });

export async function readInstagramConnection(userId: string, signal: AbortSignal) {
  const response = await request("", "GET", userId, signal);
  if (response.status === 404) return { kind: "unavailable" } as const;
  if (response.status !== 200) throw new Error("Instagram connection status request failed");

  const data = await response.json() as { connection?: Partial<InstagramConnection> | null } | null;
  const connection = data?.connection;
  if (connection === null) return { kind: "ready", connection: null } as const;
  if (typeof connection?.username !== "string" || !connection.username.trim() ||
      typeof connection.verifiedAt !== "string" || !Number.isFinite(Date.parse(connection.verifiedAt))) {
    throw new Error("Invalid Instagram connection status response");
  }
  return { kind: "ready", connection: { username: connection.username, verifiedAt: connection.verifiedAt } } as const;
}

export async function startInstagramConnection(userId: string, signal: AbortSignal) {
  const response = await request("/start", "POST", userId, signal);
  if (response.status !== 200) throw new Error("Instagram connection start request failed");

  const data = await response.json() as { authorizationUrl?: unknown } | null;
  if (typeof data?.authorizationUrl !== "string") throw new Error("Missing Instagram authorization URL");
  const url = new URL(data.authorizationUrl);
  if (url.origin !== "https://www.instagram.com" || url.pathname !== "/oauth/authorize" || url.username || url.password) {
    throw new Error("Invalid Instagram authorization URL");
  }
  return url.href;
}

export async function disconnectInstagram(userId: string, signal: AbortSignal) {
  const response = await request("", "DELETE", userId, signal);
  if (response.status !== 204) throw new Error("Instagram disconnect request failed");
}

export function openInstagramAuthorization(url: string) {
  window.location.assign(url);
}
