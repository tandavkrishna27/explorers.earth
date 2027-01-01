import { describe, expect, it, vi } from "vitest";
import { createInstagramLoginProvider } from "../auth/instagramLoginProvider";

const config = {
  appId: "123456789012345",
  appSecret: "fixture-app-secret",
  redirectUri: "https://explorers.example/api/instagram/callback/",
  apiVersion: "v27.0",
};
const code = "fixture-authorization-code";
const token = "fixture-short-lived-token";
const providerAccountId = "17841405822304914";

function tokenResponse() {
  return Response.json({
    data: [{
      access_token: token,
      user_id: "10203456789012345",
      permissions: "instagram_business_basic",
    }],
  });
}

describe("Instagram Login provider", () => {
  it("builds an Instagram authorization URL with only the basic permission", () => {
    const provider = createInstagramLoginProvider(config);
    const url = new URL(provider.authorizationUrl("state+/="));
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: config.appId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: "instagram_business_basic",
      state: "state+/=",
    });
    expect(url.href).not.toContain(config.appSecret);
  });

  it.each([
    { appId: "bad-app-id" },
    { appSecret: " " },
    { redirectUri: "http://explorers.example/callback" },
    { redirectUri: "https://name:password@explorers.example/callback" },
    { redirectUri: "https://explorers.example/callback?next=somewhere" },
    { redirectUri: "https://explorers.example/callback#" },
    { apiVersion: "v27.0/../../other" },
  ])("rejects invalid configuration %j using a fixed error", (overrides) => {
    expect(() => createInstagramLoginProvider({ ...config, ...overrides })).toThrow(
      "Instagram Login configuration is invalid.",
    );
  });

  it("requires usable state and code values", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createInstagramLoginProvider(config, fetchImpl);
    expect(() => provider.authorizationUrl("")).toThrow("Instagram Login state is invalid.");
    expect(() => provider.authorizationUrl(undefined as unknown as string)).toThrow(
      "Instagram Login state is invalid.",
    );
    await expect(provider.resolveIdentity("code#_")).rejects.toMatchObject({ code: "invalid_code" });
    await expect(provider.resolveIdentity(undefined as unknown as string)).rejects.toMatchObject({ code: "invalid_code" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["Business", "MEDIA_CREATOR"])("resolves a %s through the token-authenticated profile", async (accountType) => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json({
        data: [{ user_id: providerAccountId, username: "Verified.User", account_type: accountType }],
      }));
    const provider = createInstagramLoginProvider(config, fetchImpl);

    await expect(provider.resolveIdentity(code)).resolves.toEqual({
      providerAccountId,
      username: "Verified.User",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [tokenUrl, tokenRequest] = fetchImpl.mock.calls[0];
    expect(String(tokenUrl)).toBe("https://api.instagram.com/oauth/access_token");
    expect(tokenRequest).toMatchObject({ method: "POST", redirect: "error" });
    expect(tokenRequest?.body).toBeInstanceOf(FormData);
    expect(Object.fromEntries(tokenRequest?.body as FormData)).toEqual({
      client_id: config.appId,
      client_secret: config.appSecret,
      grant_type: "authorization_code",
      redirect_uri: config.redirectUri,
      code,
    });

    const [profileUrl, profileRequest] = fetchImpl.mock.calls[1];
    const profile = new URL(String(profileUrl));
    expect(profile.origin + profile.pathname).toBe("https://graph.instagram.com/v27.0/me");
    expect(Object.fromEntries(profile.searchParams)).toEqual({ fields: "user_id,username,account_type" });
    expect(profileRequest).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}` },
    });
  });

  it("also accepts an unwrapped profile and never substitutes its app-scoped ID", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: token }))
      .mockResolvedValueOnce(Response.json({
        id: "10203456789012345",
        user_id: providerAccountId,
        username: "verified",
        account_type: "BUSINESS",
      }));
    await expect(createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code)).resolves.toEqual({
      providerAccountId,
      username: "verified",
    });
  });

  it("rejects explicit denial of the basic permission before reading a profile", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: [{ access_token: token, permissions: "" }],
    }));
    await expect(createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code)).rejects.toMatchObject({
      code: "authorization_failed",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects a personal profile", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json({
        user_id: providerAccountId, username: "personal", account_type: "PERSONAL",
      }));
    await expect(createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code)).rejects.toMatchObject({
      code: "unsupported_account",
    });
  });

  it.each([
    { id: providerAccountId, username: "verified", account_type: "BUSINESS" },
    { user_id: Number(providerAccountId), username: "verified", account_type: "BUSINESS" },
    { user_id: providerAccountId, username: "https://example.com", account_type: "BUSINESS" },
    { user_id: providerAccountId, username: "verified" },
  ])("rejects malformed authenticated identities %j", async (profile) => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json(profile));
    await expect(createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code)).rejects.toMatchObject({
      code: "malformed_response",
    });
  });

  it("discards upstream OAuth error bodies, including values echoed by Meta", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      error_message: `${config.appSecret} ${code} ${token}`,
    }, { status: 400 }));
    const identity = createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code);
    await expect(identity).rejects.toMatchObject({
      code: "authorization_failed",
      message: "Instagram did not authorize the connection.",
    });
    await expect(identity).rejects.not.toHaveProperty("cause");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("replaces a transport exception with a redacted provider error", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error(token));
    const identity = createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code);
    await expect(identity).rejects.toMatchObject({
      code: "provider_unavailable",
      message: "Instagram Login is temporarily unavailable.",
    });
    await expect(identity).rejects.not.toHaveProperty("cause");
  });

  it("rejects oversized responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ access_token: token, extra: "x".repeat(64 * 1024) }),
    );
    await expect(createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code)).rejects.toMatchObject({
      code: "malformed_response",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("aborts a stalled request and returns a bounded provider failure", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
      const promise = createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code);
      const rejection = expect(promise).rejects.toMatchObject({ code: "provider_unavailable" });
      await vi.advanceTimersByTimeAsync(5000);
      await rejection;
      expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds the time spent reading a response after headers arrive", async () => {
    vi.useFakeTimers();
    try {
      const body = new ReadableStream<Uint8Array>();
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
      const promise = createInstagramLoginProvider(config, fetchImpl).resolveIdentity(code);
      const rejection = expect(promise).rejects.toMatchObject({ code: "provider_unavailable" });
      await vi.advanceTimersByTimeAsync(5000);
      await rejection;
      expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
