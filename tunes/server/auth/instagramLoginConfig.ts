import { createInstagramLoginProvider, InstagramLoginProviderError } from "./instagramLoginProvider";

export const instagramCallbackPath = "/api/explorers/v1/instagram/callback";
const defaultApiVersion = "v27.0";

export function resolveInstagramLoginProvider(
  environment: NodeJS.ProcessEnv,
  canonicalOrigin: string,
  fetchImpl: typeof fetch = fetch,
): ReturnType<typeof createInstagramLoginProvider> | null {
  const {
    EXPLORERS_INSTAGRAM_LOGIN_ENABLED: enabled,
    INSTAGRAM_APP_ID: appId,
    INSTAGRAM_APP_SECRET: appSecret,
    INSTAGRAM_REDIRECT_URI: redirectUri,
    INSTAGRAM_API_VERSION: apiVersion = defaultApiVersion,
  } = environment;
  if (enabled !== "true" || !appId || !appSecret || redirectUri !== canonicalOrigin + instagramCallbackPath) {
    return null;
  }
  try {
    return createInstagramLoginProvider({ appId, appSecret, redirectUri, apiVersion }, fetchImpl);
  } catch (error) {
    if (error instanceof InstagramLoginProviderError && error.code === "invalid_config") return null;
    throw error;
  }
}
