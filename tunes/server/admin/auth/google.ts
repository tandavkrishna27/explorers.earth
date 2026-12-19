import * as oidc from "openid-client";
import { z } from "zod";

export type GoogleIdentity = { issuer: string; subject: string; email: string };
type Binding = { state: string; nonce: string; verifier: string };

export interface GoogleProvider {
  authorization(input: Binding): Promise<URL>;
  verify(input: Binding & { callback: URL }): Promise<GoogleIdentity>;
}

const server = {
  issuer: "https://accounts.google.com",
  authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  token_endpoint: "https://oauth2.googleapis.com/token",
  jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  id_token_signing_alg_values_supported: ["RS256"],
};

const address = z.email().max(254);
const maxTokenAgeSeconds = 5 * 60;

export function isManagedEmail(email: string, hd: unknown): boolean {
  if (!address.safeParse(email).success) return false;
  const domain = email.split("@")[1];
  return domain === "gmail.com" ? hd === undefined : hd === domain;
}

// Only a signed and verified identity can trigger the pinned-address change
// check. Keep personal data out of normal error serialization and logs.
export class UnmanagedGoogleIdentityError extends Error {
  readonly #identity: GoogleIdentity;

  constructor(identity: GoogleIdentity) {
    super("Unmanaged Google identity");
    this.#identity = identity;
  }

  get identity() { return this.#identity; }
}

function nonBlank(value: unknown) {
  return typeof value === "string" && /^\S+$/.test(value);
}

function requireBinding({ state, nonce, verifier }: Binding) {
  if (!nonBlank(state) || !nonBlank(nonce) || typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
    throw new Error("Invalid Google sign-in binding");
  }
}

function verifiedIdentity(claims: oidc.IDToken | undefined, clientId: string): GoogleIdentity {
  const now = Math.floor(Date.now() / 1000);
  // The client checks issuer, audience membership, exp, nbf and nonce. Require
  // a single audience and check azp even when Google sends a scalar aud.
  if (!claims || claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId)
    || !Number.isSafeInteger(claims.iat) || claims.iat > now || now - claims.iat >= maxTokenAgeSeconds
    || !Number.isSafeInteger(claims.exp) || claims.exp <= now
    || (claims.auth_time !== undefined && (!Number.isSafeInteger(claims.auth_time) || claims.auth_time > claims.iat))
    || !/^[!-~]{1,255}$/.test(claims.sub)
    || claims.email_verified !== true || typeof claims.email !== "string") {
    throw new Error("Invalid Google identity");
  }
  const identity = { issuer: claims.iss, subject: claims.sub, email: claims.email };
  if (!isManagedEmail(identity.email, claims.hd)) {
    if (!address.safeParse(identity.email).success) throw new Error("Invalid Google identity");
    throw new UnmanagedGoogleIdentityError(identity);
  }
  return identity;
}

export function createGoogleProvider(
  input: { clientId: string; clientSecret: string; redirectUri: string },
  testFetch?: typeof fetch,
): GoogleProvider {
  const { clientId, clientSecret, redirectUri } = input;
  if (![clientId, clientSecret, redirectUri].every(nonBlank)) {
    throw new Error("Invalid Google client configuration");
  }
  const config = new oidc.Configuration(server, clientId, {
    client_secret: clientSecret,
    [oidc.clockTolerance]: 0,
  });
  if (testFetch) config[oidc.customFetch] = testFetch;
  // An id_token received directly over TLS is not signature-checked by default.
  oidc.enableNonRepudiationChecks(config);

  return {
    async authorization(binding) {
      requireBinding(binding);
      const { state, nonce, verifier } = binding;
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri, scope: "openid email", prompt: "select_account", state, nonce,
        code_challenge_method: "S256", code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      });
    },
    async verify(input) {
      requireBinding(input);
      const { callback, state, nonce, verifier } = input;
      const redirect = new URL(callback);
      redirect.search = "";
      if (redirect.href !== redirectUri) throw new Error("Unexpected Google callback");
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true,
      }).catch(() => {
        // OAuth errors can contain raw response bodies or claims.
        throw new Error("Google verification failed");
      });
      return verifiedIdentity(tokens.claims(), clientId);
    },
  };
}
