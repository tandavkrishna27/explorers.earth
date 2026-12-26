import { describe, expect, it, vi } from "vitest";
import { instagramCallbackPath, instagramClaimCallbackPath, resolveInstagramClaimPilot,
  resolveInstagramLoginProvider } from "../auth/instagramLoginConfig";

const origin = "https://explorers.test";
const environment = {
  EXPLORERS_INSTAGRAM_LOGIN_ENABLED: "true",
  INSTAGRAM_APP_ID: "123456789",
  INSTAGRAM_APP_SECRET: "test-only-app-secret",
  INSTAGRAM_REDIRECT_URI: origin + "/api/explorers/v1/instagram/callback",
};

describe("ordinary Instagram connection deployment config", () => {
  it("creates an explicitly enabled provider for the exact canonical callback without calling Meta", () => {
    const request = vi.fn<typeof fetch>();
    const provider = resolveInstagramLoginProvider(environment, origin, request);
    expect(instagramCallbackPath).toBe("/api/explorers/v1/instagram/callback");
    const safeUrl = new URL(provider!.authorizationUrl("a".repeat(43)));
    expect(safeUrl.searchParams.get("redirect_uri")).toBe(environment.INSTAGRAM_REDIRECT_URI);
    expect(safeUrl.searchParams.get("client_secret")).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { EXPLORERS_INSTAGRAM_LOGIN_ENABLED: undefined },
    { EXPLORERS_INSTAGRAM_LOGIN_ENABLED: "false" },
    { INSTAGRAM_APP_ID: "" },
    { INSTAGRAM_APP_SECRET: undefined },
    { INSTAGRAM_APP_ID: "invalid-client" },
    { INSTAGRAM_API_VERSION: "invalid-version" },
    { INSTAGRAM_REDIRECT_URI: "https://another.test/api/explorers/v1/instagram/callback" },
    { INSTAGRAM_REDIRECT_URI: origin + "/api/explorers/v1/instagram/callback?x=1" },
    { INSTAGRAM_REDIRECT_URI: origin + "/api/explorers/v1/instagram/callback/" },
  ])("keeps Instagram disabled with unsafe or incomplete configuration %j", (overrides) => {
    expect(resolveInstagramLoginProvider({ ...environment, ...overrides }, origin)).toBeNull();
  });
});

describe("Instagram profile claim pilot config", () => {
  it("uses its own exact callback and leaves ordinary connections disabled", () => {
    const isolated = { ...environment, EXPLORERS_INSTAGRAM_LOGIN_ENABLED: "false",
      EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE: "explorers-earth-official" };
    const pilot = resolveInstagramClaimPilot(isolated, origin);
    expect(pilot?.pilotHandle).toBe("explorers-earth-official");
    const url = new URL(pilot!.provider.authorizationUrl("a".repeat(43)));
    expect(url.searchParams.get("redirect_uri")).toBe(origin + instagramClaimCallbackPath);
    expect(url.searchParams.get("client_secret")).toBeNull();
    expect(resolveInstagramLoginProvider(isolated, origin)).toBeNull();
  });

  it.each([undefined, "explorers.earth.official", "explorers--official", "explorers-", "/explorers"])(
    "leaves claims unmounted with an absent or invalid pilot username (%s)", (handle) => {
      expect(resolveInstagramClaimPilot({ ...environment, EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE: handle }, origin)).toBeNull();
    },
  );

  it("requires the Meta credential pair", () => {
    expect(resolveInstagramClaimPilot({ ...environment, INSTAGRAM_APP_SECRET: undefined,
      EXPLORERS_PROFILE_CLAIMS_PILOT_HANDLE: "explorers-earth-official" }, origin)).toBeNull();
  });
});
