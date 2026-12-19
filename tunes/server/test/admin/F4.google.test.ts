import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGoogleProvider, UnmanagedGoogleIdentityError } from "../../admin/auth/google";

const config = {
  clientId: "admin-test.apps.googleusercontent.com",
  clientSecret: "synthetic-client-secret",
  redirectUri: "https://admin.example.invalid/api/explorers/v1/admin/auth/callback/google",
};
const attempt = {
  state: "state-of-this-attempt", nonce: "nonce-of-this-attempt",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", // RFC 7636, Appendix B
};
const callback = new URL(config.redirectUri + "?code=one-use-code&state=state-of-this-attempt");
const now = 1_800_000_000;
const identity = { issuer: "https://accounts.google.com", subject: "TestSubject", email: "F.ounder+Test@gmail.com" };
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signedToken(overrides: object = {}) {
  const claims = {
    iss: identity.issuer, aud: config.clientId, azp: config.clientId, sub: identity.subject,
    iat: now, exp: now + 3600, nonce: attempt.nonce, email: identity.email, email_verified: true,
    at_hash: createHash("sha256").update("discard-access").digest().subarray(0, 16).toString("base64url"),
    ...overrides,
  };
  const unsigned = encode({ alg: "RS256", kid: jwk.kid, typ: "JWT" }) + "." + encode(claims);
  return unsigned + "." + sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");
}

// Exercise the real code grant and JWKS checks. Only Google's HTTPS responses are synthetic.
function fixture(token: string | null = signedToken(), keys = [jwk]) {
  const requests: Request[] = [];
  const provider = createGoogleProvider(config, async (url, options) => {
    const request = new Request(url, options);
    requests.push(request);
    if (request.url === "https://oauth2.googleapis.com/token") {
      return Response.json({
        access_token: "discard-access", refresh_token: "discard-refresh", token_type: "Bearer",
        scope: "openid https://www.googleapis.com/auth/userinfo.email", expires_in: 3599, id_token: token ?? undefined,
      });
    }
    if (request.url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys });
    throw new Error("Unexpected request");
  });
  return { provider, requests };
}

describe("F4 founder Google code grant", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now * 1000);
    vi.stubGlobal("fetch", async () => { throw new Error("Live network disabled"); });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([{ clientId: " " }, { clientSecret: "" }, { redirectUri: "" }])(
    "fails closed when the client configuration is incomplete %j", missing => {
      expect(() => createGoogleProvider({ ...config, ...missing })).toThrow();
    },
  );

  it("requests account selection, openid and email with S256 and keeps secrets off the redirect", async () => {
    const { provider } = fixture();
    const url = await provider.authorization(attempt);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code",
      scope: "openid email", prompt: "select_account", state: attempt.state, nonce: attempt.nonce,
      code_challenge_method: "S256", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    });
    expect(url.href).not.toContain(config.clientSecret);
    expect(url.href).not.toContain(attempt.verifier);
  });

  it("exchanges a code at the pinned endpoint, checks the signature and returns only the exact identity", async () => {
    const { provider, requests } = fixture();
    await expect(provider.verify({ callback, ...attempt })).resolves.toEqual(identity);
    expect(requests.map(r => [r.method, r.url, r.redirect])).toEqual([
      ["POST", "https://oauth2.googleapis.com/token", "manual"],
      ["GET", "https://www.googleapis.com/oauth2/v3/certs", "manual"],
    ]);
    expect(Object.fromEntries(new URLSearchParams(await requests[0].text()))).toEqual({
      grant_type: "authorization_code", code: "one-use-code", redirect_uri: config.redirectUri,
      code_verifier: attempt.verifier, client_id: config.clientId, client_secret: config.clientSecret,
    });
  });

  it("accepts a matching Workspace domain and an absent authorized party without normalizing the address", async () => {
    const email = "Test.Founder@example.invalid";
    const { provider } = fixture(signedToken({ email, hd: "example.invalid", azp: undefined, iat: now - 299 }));
    await expect(provider.verify({ callback, ...attempt })).resolves.toEqual({ ...identity, email });
  });

  it.each([
    ["wrong state", "?code=one-use-code&state=unrelated"],
    ["duplicate code", "?code=one&code=two&state=state-of-this-attempt"],
    ["cancellation", "?error=access_denied&state=state-of-this-attempt"],
    ["foreign issuer", "?iss=https://example.invalid&code=one-use-code&state=state-of-this-attempt"],
    ["different redirect", "/../creator?code=one-use-code&state=state-of-this-attempt"],
  ])("rejects %s before sending a code", async (_reason, suffix) => {
    const { provider, requests } = fixture();
    await expect(provider.verify({ callback: new URL(config.redirectUri + suffix), ...attempt })).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });

  it.each([
    { state: "" }, { state: " " }, { nonce: "" }, { nonce: "\n" }, { verifier: "" },
    { verifier: "short" }, { verifier: "x".repeat(129) }, { verifier: "x".repeat(42) + "=" },
  ])(
    "refuses incomplete binding material %j before any provider request", async missing => {
      const { provider, requests } = fixture();
      await expect(provider.authorization({ ...attempt, ...missing })).rejects.toThrow();
      await expect(provider.verify({ callback, ...attempt, ...missing })).rejects.toThrow();
      expect(requests).toHaveLength(0);
    },
  );

  it("requires an ID token even after an otherwise successful code exchange", async () => {
    const { provider } = fixture(null);
    await expect(provider.verify({ callback, ...attempt })).rejects.toThrow();
  });

  it.each([identity.email, "changed@example.invalid"])(
    "rejects a modified signature for %s before disclosing any address change", async email => {
      const [header, payload, signature] = signedToken({ email }).split(".");
      const bytes = Buffer.from(signature, "base64url");
      bytes[0] ^= 1;
      const { provider } = fixture([header, payload, bytes.toString("base64url")].join("."));
      const error = await provider.verify({ callback, ...attempt }).catch(error => error);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toHaveProperty("identity");
    },
  );

  it("fails closed without a signing key from the pinned JWKS", async () => {
    const { provider } = fixture(signedToken(), []);
    await expect(provider.verify({ callback, ...attempt })).rejects.toThrow();
  });

  it.each([
    { iss: "accounts.google.com" }, { iss: "https://accounts.google.com.invalid" },
    { aud: "creator" }, { aud: [config.clientId, "creator"] }, { azp: "creator" }, { azp: null },
    { exp: now }, { exp: now + 0.5 }, { exp: undefined }, { nbf: now + 1 }, { iat: now + 1 }, { iat: now - 300 },
    { iat: undefined }, { iat: now - 0.5 }, { auth_time: now + 1 },
    { nonce: undefined }, { nonce: "wrong" }, { sub: undefined }, { sub: "" }, { sub: " " }, { sub: "\u00f1" },
    { sub: "x".repeat(256) }, { sub: 123 }, { email_verified: false }, { email_verified: "true" },
    { email: undefined }, { email: "not-an-address" }, { email: "two@@gmail.com" }, { email: " a@gmail.com" },
  ])("rejects signed but invalid claims %j without releasing identity", async claims => {
    const { provider } = fixture(signedToken(claims));
    const error = await provider.verify({ callback, ...attempt }).catch(error => error);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toHaveProperty("identity");
    expect(error).not.toHaveProperty("cause");
  });

  it.each([
    { email: "changed@example.invalid" }, { email: "founder@gmail.com.example.invalid" },
    { email: "founder@example.invalid", hd: "other.invalid" },
    { email: "founder@example.invalid", hd: true }, { email: "founder@gmail.com", hd: "example.invalid" },
  ])("denies unmanaged verified addresses %j while allowing a pinned change check", async claims => {
    const { provider } = fixture(signedToken(claims));
    const error = await provider.verify({ callback, ...attempt }).catch(error => error);
    expect(error).toBeInstanceOf(UnmanagedGoogleIdentityError);
    expect(error.identity).toEqual({ ...identity, email: claims.email });
    expect(JSON.stringify(error)).not.toContain(claims.email);
  });

  it("discards provider error details, credential material and token responses", async () => {
    const provider = createGoogleProvider(config, async () => Response.json({
      error: "invalid_grant", error_description: "sensitive provider details", access_token: "discard-access",
    }, { status: 400 }));
    const error = await provider.verify({ callback, ...attempt }).catch(error => error);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toHaveProperty("cause");
    expect(String(error) + JSON.stringify(error)).not.toMatch(/sensitive|discard|one-use-code|synthetic-client-secret/);
  });
});
