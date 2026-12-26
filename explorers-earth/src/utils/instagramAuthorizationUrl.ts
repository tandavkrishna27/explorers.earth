export function instagramAuthorizationUrl(value: string): string {
  const url = new URL(value);
  const standalone = url.origin === "https://www.instagram.com" && url.pathname === "/oauth/authorize";
  const unified = url.origin === "https://www.facebook.com" && url.pathname === "/dialog/oauth";
  if ((!standalone && !unified) || url.username || url.password || url.hash) {
    throw new Error("Invalid Instagram authorization URL");
  }
  return url.href;
}
