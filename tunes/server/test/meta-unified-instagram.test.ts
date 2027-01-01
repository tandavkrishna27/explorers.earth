import { describe, expect, it, vi } from "vitest";
import { resolveInstagramClaimPilot, resolveInstagramLoginProvider } from "../auth/instagramLoginConfig";
import { createMetaUnifiedInstagramProvider } from "../auth/instagramLoginProvider";

const origin = "https://explorers.test";
const redirectUri = origin + "/api/explorers/v1/claim/instagram/callback";
const config = { appId: "123", configId: "456", appSecret: "fixture-secret", redirectUri, apiVersion: "v27.0" };
const profile = { id: "9001", username: "Explorers.Earth.Official" };
const other = { id: "9002", username: "other_profile" };

function fixture(payload: unknown) {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: "fixture-token" }))
    .mockResolvedValueOnce(Response.json(payload));
  return { fetcher, provider: createMetaUnifiedInstagramProvider(config, fetcher) };
}

describe("Meta Unified Login for the claim", () => {
  it("uses the configured dialog and only the assigned Instagram identity endpoint", async () => {
    const { fetcher, provider } = fixture({ data: [other, profile], paging: { cursors: { after: "unused" } } });
    const url = new URL(provider.authorizationUrl("fixture-state"));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/dialog/oauth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "123", config_id: "456", redirect_uri: redirectUri, response_type: "code",
      override_default_response_type: "true", prompt: "login", state: "fixture-state",
    });
    await expect(provider.resolveIdentity("fixture-code", "explorers.earth.official"))
      .resolves.toEqual({ providerAccountId: "9001", username: "Explorers.Earth.Official" });
    const [exchange, assets] = fetcher.mock.calls;
    const exchangeUrl = new URL(String(exchange[0]));
    expect(exchangeUrl.origin + exchangeUrl.pathname).toBe("https://graph.facebook.com/v27.0/oauth/access_token");
    expect(exchangeUrl.searchParams.get("redirect_uri")).toBe(redirectUri);
    expect(exchange[1]).toMatchObject({ redirect: "error" });
    const assetsUrl = new URL(String(assets[0]));
    expect(assetsUrl.origin + assetsUrl.pathname).toBe("https://graph.facebook.com/v27.0/me/assigned_instagram_accounts");
    expect(assetsUrl.searchParams.get("fields")).toBe("id,username");
    expect(assetsUrl.searchParams.has("access_token")).toBe(false);
    expect(assets[1]?.headers).toEqual({ Authorization: "Bearer fixture-token" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    { data: [] },
    { data: [other, { ...other, id: "9003" }] },
    { data: [profile, { ...profile, id: "9003" }] },
    { data: [profile], paging: { next: "https://untrusted.test/next" } },
    { data: [{ ...profile, id: 9001 }] },
    { id: "9001", username: profile.username },
  ])("rejects missing, invalid or ambiguous assignments without another request %#", async payload => {
    const { fetcher, provider } = fixture(payload);
    await expect(provider.resolveIdentity("fixture-code", "explorers.earth.official")).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("requires a unique account when Settings has no claim target", async () => {
    const { provider } = fixture({ data: [other, profile] });
    await expect(provider.resolveIdentity("fixture-code")).rejects.toMatchObject({ code: "authorization_failed" });
  });

  it("uses distinct credentials and the exact callback, with ordinary Settings independently off", () => {
    const base = {
      INSTAGRAM_LOGIN_MODE: "unified", META_APP_ID: "123", META_APP_SECRET: "fixture-secret",
      META_INSTAGRAM_CONFIG_ID: "456", EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE: "explorers-earth-official",
      INSTAGRAM_APP_ID: "999", INSTAGRAM_APP_SECRET: "old-standalone-fixture",
    };
    const pilot = resolveInstagramClaimPilot(base, origin);
    expect(new URL(pilot!.provider.authorizationUrl("state")).searchParams.get("client_id")).toBe("123");
    expect(resolveInstagramLoginProvider(base, origin)).toBeNull();
    expect(resolveInstagramClaimPilot({ ...base, META_APP_SECRET: undefined }, origin)).toBeNull();
    expect(resolveInstagramClaimPilot({ ...base, INSTAGRAM_LOGIN_MODE: "unknown" }, origin)).toBeNull();
  });
});
