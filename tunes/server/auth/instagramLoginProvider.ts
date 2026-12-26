import {
  cancelResponseBody,
  MalformedUpstreamBodyError,
  readBoundedResponseBody,
  withDeadline,
} from "../services/upstreamResponseBody";

const AUTHORIZATION_ENDPOINT = "https://www.instagram.com/oauth/authorize";
const TOKEN_ENDPOINT = "https://api.instagram.com/oauth/access_token";
const BASIC_PERMISSION = "instagram_business_basic";
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 32 * 1024;

export interface InstagramLoginConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  apiVersion: string;
}

export interface InstagramLoginIdentity {
  providerAccountId: string;
  username: string;
}

const errorMessages = {
  invalid_config: "Instagram Login configuration is invalid.",
  invalid_state: "Instagram Login state is invalid.",
  invalid_code: "Instagram Login authorization code is invalid.",
  authorization_failed: "Instagram did not authorize the connection.",
  provider_unavailable: "Instagram Login is temporarily unavailable.",
  malformed_response: "Instagram returned an invalid response.",
  unsupported_account: "Instagram Login requires a professional account.",
} as const;

export class InstagramLoginProviderError extends Error {
  constructor(readonly code: keyof typeof errorMessages) {
    super(errorMessages[code]);
    this.name = "InstagramLoginProviderError";
  }
}

export function isInstagramAuthorizationCode(code: unknown): code is string {
  return typeof code === "string" && /^[\x21-\x7e]{1,4096}$/.test(code) && !code.includes("#");
}

function isCallbackUri(uri: string): boolean {
  if (!/^https:\/\/[^/]/i.test(uri) || /[\s\\?#]/.test(uri)) return false;
  const parsed = URL.parse(uri);
  return Boolean(parsed && !parsed.username && !parsed.password);
}

function singleRecord(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === "object" && !Array.isArray(payload) && !("error" in payload)) {
    if (!("data" in payload)) return payload as Record<string, unknown>;
    if (Array.isArray(payload.data) && payload.data.length === 1) {
      const [record] = payload.data;
      if (record && typeof record === "object" && !Array.isArray(record) && !("error" in record)) return record;
    }
  }
  throw new InstagramLoginProviderError("malformed_response");
}

export interface InstagramLoginProvider {
  authorizationUrl(state: string): string;
  resolveIdentity(code: string, expectedHandle?: string): Promise<InstagramLoginIdentity>;
}

function validateInstagramConfig({ appId, appSecret, redirectUri, apiVersion }: InstagramLoginConfig) {
  if (
    typeof appId !== "string" || !/^[1-9]\d{0,30}$/.test(appId) ||
    typeof appSecret !== "string" || !/^[\x21-\x7e]{1,512}$/.test(appSecret) ||
    typeof redirectUri !== "string" || !isCallbackUri(redirectUri) ||
    typeof apiVersion !== "string" || !/^v[1-9]\d{0,2}\.\d{1,2}$/.test(apiVersion)
  ) {
    throw new InstagramLoginProviderError("invalid_config");
  }
}

async function requestInstagramJson(fetchImpl: typeof fetch, url: string | URL, options: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const readResponse = async () => {
    const response = await fetchImpl(url, {
      ...options,
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      void cancelResponseBody(response);
      const rejected = [400, 401, 403].includes(response.status);
      throw new InstagramLoginProviderError(rejected ? "authorization_failed" : "provider_unavailable");
    }
    const body = await readBoundedResponseBody(response, MAX_RESPONSE_BYTES, REQUEST_TIMEOUT_MS, controller);
    return JSON.parse(body) as unknown;
  };

  try {
    return await withDeadline(readResponse(), REQUEST_TIMEOUT_MS, controller);
  } catch (error) {
    if (error instanceof InstagramLoginProviderError) throw error;
    if (error instanceof MalformedUpstreamBodyError || error instanceof SyntaxError) {
      throw new InstagramLoginProviderError("malformed_response");
    }
    throw new InstagramLoginProviderError("provider_unavailable");
  }
}

export function createInstagramLoginProvider(
  { appId, appSecret, redirectUri, apiVersion }: InstagramLoginConfig,
  fetchImpl: typeof fetch = fetch,
): InstagramLoginProvider {
  validateInstagramConfig({ appId, appSecret, redirectUri, apiVersion });
  const request = async (url: string | URL, options: RequestInit) =>
    singleRecord(await requestInstagramJson(fetchImpl, url, options));

  return {
    authorizationUrl(state: string): string {
      if (typeof state !== "string" || !/^[\x21-\x7e]{1,512}$/.test(state)) {
        throw new InstagramLoginProviderError("invalid_state");
      }
      const url = new URL(AUTHORIZATION_ENDPOINT);
      url.search = new URLSearchParams({
        client_id: appId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: BASIC_PERMISSION,
        state,
      }).toString();
      return url.href;
    },

    async resolveIdentity(code: string): Promise<InstagramLoginIdentity> {
      if (!isInstagramAuthorizationCode(code)) {
        throw new InstagramLoginProviderError("invalid_code");
      }
      const form = new FormData();
      form.set("client_id", appId);
      form.set("client_secret", appSecret);
      form.set("grant_type", "authorization_code");
      form.set("redirect_uri", redirectUri);
      form.set("code", code);
      const { access_token: token, permissions } = await request(TOKEN_ENDPOINT, { method: "POST", body: form });
      if (typeof token !== "string" || token.length > 4096 || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(token)) {
        throw new InstagramLoginProviderError("malformed_response");
      }
      const granted = typeof permissions === "string" ? permissions.split(",").map((scope) => scope.trim()) : permissions;
      if (granted !== undefined && (!Array.isArray(granted) || !granted.includes(BASIC_PERMISSION))) {
        throw new InstagramLoginProviderError("authorization_failed");
      }

      // Meta's user_id identifies the professional account. The token response and
      // the profile's id field can identify an app-scoped user instead.
      const profileUrl = new URL("https://graph.instagram.com/" + apiVersion + "/me");
      profileUrl.searchParams.set("fields", "user_id,username,account_type");
      const { user_id: providerAccountId, username, account_type: accountType } = await request(profileUrl, {
        method: "GET",
        headers: { Authorization: "Bearer " + token },
      });
      if (
        typeof providerAccountId !== "string" || !/^[1-9]\d{0,30}$/.test(providerAccountId) ||
        typeof username !== "string" || !/^[a-zA-Z0-9_.]{1,30}$/.test(username) ||
        typeof accountType !== "string" || !accountType
      ) {
        throw new InstagramLoginProviderError("malformed_response");
      }
      if (!["BUSINESS", "MEDIA_CREATOR"].includes(accountType.toUpperCase())) {
        throw new InstagramLoginProviderError("unsupported_account");
      }
      return { providerAccountId, username };
    },
  };
}

export function createMetaUnifiedInstagramProvider(
  config: InstagramLoginConfig & { configId: string },
  fetchImpl: typeof fetch = fetch,
): InstagramLoginProvider {
  validateInstagramConfig(config);
  const { appId, appSecret, redirectUri, apiVersion, configId } = config;
  if (!/^[1-9]\d{0,30}$/.test(configId)) throw new InstagramLoginProviderError("invalid_config");
  const graphOrigin = "https://graph.facebook.com/" + apiVersion;
  return {
    authorizationUrl(state) {
      if (typeof state !== "string" || !/^[\x21-\x7e]{1,512}$/.test(state)) {
        throw new InstagramLoginProviderError("invalid_state");
      }
      const url = new URL("https://www.facebook.com/dialog/oauth");
      url.search = new URLSearchParams({
        client_id: appId,
        config_id: configId,
        redirect_uri: redirectUri,
        response_type: "code",
        override_default_response_type: "true",
        prompt: "login",
        state,
      }).toString();
      return url.href;
    },
    async resolveIdentity(code, expectedHandle) {
      if (!isInstagramAuthorizationCode(code)) throw new InstagramLoginProviderError("invalid_code");
      const exchange = new URL(graphOrigin + "/oauth/access_token");
      exchange.search = new URLSearchParams({
        client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code,
      }).toString();
      const { access_token: token } = singleRecord(await requestInstagramJson(fetchImpl, exchange, { method: "GET" }));
      if (typeof token !== "string" || token.length > 4096 || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(token)) {
        throw new InstagramLoginProviderError("malformed_response");
      }

      // Unified Login can grant multiple business assets. Only the provider's
      // assigned Instagram accounts can establish identity, never the system user.
      const accounts = new URL(graphOrigin + "/me/assigned_instagram_accounts");
      accounts.search = new URLSearchParams({ fields: "id,username", limit: "100" }).toString();
      const raw = await requestInstagramJson(fetchImpl, accounts, { method: "GET", headers: { Authorization: "Bearer " + token } });
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || "error" in raw) {
        throw new InstagramLoginProviderError("malformed_response");
      }
      const { data, paging } = raw as { data?: unknown; paging?: { next?: unknown } };
      // Reject incomplete results instead of following a provider-supplied URL.
      if (!Array.isArray(data) || data.length > 100 || paging?.next !== undefined) {
        throw new InstagramLoginProviderError("malformed_response");
      }
      const identities = data.map((entry): InstagramLoginIdentity => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) || "error" in entry) {
          throw new InstagramLoginProviderError("malformed_response");
        }
        const { id, username } = entry as Record<string, unknown>;
        if (typeof id !== "string" || !/^[1-9]\d{0,30}$/.test(id) ||
            typeof username !== "string" || !/^[a-zA-Z0-9_.]{1,30}$/.test(username)) {
          throw new InstagramLoginProviderError("malformed_response");
        }
        return { providerAccountId: id, username };
      });
      const matches = expectedHandle && identities.length > 1
        ? identities.filter(identity => identity.username.toLowerCase() === expectedHandle)
        : identities;
      if (matches.length !== 1) throw new InstagramLoginProviderError("authorization_failed");
      return matches[0];
    },
  };
}
