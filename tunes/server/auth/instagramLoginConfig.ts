import { createInstagramLoginProvider, createMetaUnifiedInstagramProvider, InstagramLoginProviderError,
  type InstagramLoginProvider } from "./instagramLoginProvider";

export const instagramCallbackPath = "/api/explorers/v1/instagram/callback";
export const instagramClaimCallbackPath = "/api/explorers/v1/claim/instagram/callback";
const defaultApiVersion = "v27.0";

function resolveProvider(environment: NodeJS.ProcessEnv, redirectUri: string, fetchImpl: typeof fetch): InstagramLoginProvider | null {
  const mode = environment.INSTAGRAM_LOGIN_MODE || "standalone";
  const apiVersion = environment.INSTAGRAM_API_VERSION ?? defaultApiVersion;
  try {
    if (mode === "unified") {
      const { META_APP_ID: appId, META_APP_SECRET: appSecret, META_INSTAGRAM_CONFIG_ID: configId } = environment;
      return appId && appSecret && configId
        ? createMetaUnifiedInstagramProvider({ appId, appSecret, configId, redirectUri, apiVersion }, fetchImpl) : null;
    }
    if (mode !== "standalone") return null;
    const { INSTAGRAM_APP_ID: appId, INSTAGRAM_APP_SECRET: appSecret } = environment;
    return appId && appSecret ? createInstagramLoginProvider({ appId, appSecret, redirectUri, apiVersion }, fetchImpl) : null;
  } catch (error) {
    if (error instanceof InstagramLoginProviderError && error.code === "invalid_config") return null;
    throw error;
  }
}

export function resolveInstagramLoginProvider(
  environment: NodeJS.ProcessEnv,
  canonicalOrigin: string,
  fetchImpl: typeof fetch = fetch,
): InstagramLoginProvider | null {
  const { EXPLORERS_INSTAGRAM_LOGIN_ENABLED: enabled, INSTAGRAM_REDIRECT_URI: redirectUri } = environment;
  if (enabled !== "true" || redirectUri !== canonicalOrigin + instagramCallbackPath) return null;
  return resolveProvider(environment, redirectUri, fetchImpl);
}

export function resolveInstagramClaimPilot(environment: NodeJS.ProcessEnv, canonicalOrigin: string, fetchImpl: typeof fetch = fetch) {
  const { EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE: pilotHandle } = environment;
  if (!pilotHandle || !/^[a-z][a-z0-9-]{2,29}$/.test(pilotHandle) || pilotHandle.includes("--") ||
      pilotHandle.endsWith("-")) return null;
  const provider = resolveProvider(environment, canonicalOrigin + instagramClaimCallbackPath, fetchImpl);
  return provider ? { pilotHandle, provider } : null;
}
