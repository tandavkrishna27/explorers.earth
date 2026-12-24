import { describe, expect, it } from "vitest";
import {
  claimContinuationPath, claimIntentCookie, claimIntentLifetimeSeconds, claimOAuthReturnURLs,
  createClaimIntent, resolveClaimOAuthStart, verifyClaimOAuthContinuation,
} from "../auth/claimContinuation";

const origin = "https://explorers.test";
const secret = "unit-test-explorers-oauth-secret";
const config = { baseURL: origin, secret };
const now = Date.UTC(2026, 11, 26);
const claimBody = { provider: "google", ...claimOAuthReturnURLs };

describe("first public profile claim continuation", () => {
  it("uses a fixed same-origin continuation for every Google result", () => {
    expect(claimContinuationPath).toBe("/claim/continue");
    expect(claimOAuthReturnURLs).toEqual({
      callbackURL: "/claim/continue",
      errorCallbackURL: "/claim/continue",
      newUserCallbackURL: "/claim/continue",
    });
    expect(new URL(claimContinuationPath, origin).origin).toBe(origin);
  });

  it("sets a host-only browser cookie that survives Google's top-level return", () => {
    expect(claimIntentLifetimeSeconds).toBe(300);
    expect(claimIntentCookie({ baseURL: origin })).toEqual({
      name: "__Host-explorers_claim_intent",
      options: { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
    });
    expect(claimIntentCookie({ baseURL: "http://localhost:5173" })).toEqual({
      name: "explorers_claim_intent",
      options: { httpOnly: true, secure: false, sameSite: "lax", path: "/" },
    });
  });

  it("leaves ordinary Google sign-in selected even when a claim cookie exists", () => {
    const { value } = createClaimIntent(secret, now);
    expect(resolveClaimOAuthStart({ provider: "google", callbackURL: "/google-auth/callback" }, value, config, now))
      .toEqual({ kind: "ordinary" });
    expect(resolveClaimOAuthStart({ provider: "google", callbackURL: "/reactivate-confirm" }, value, config, now))
      .toEqual({ kind: "ordinary" });
  });

  it("requires the signed cookie and the fixed Google redirect flow before binding server state", () => {
    const { intentId, value } = createClaimIntent(secret, now);
    expect(resolveClaimOAuthStart(claimBody, value, config, now))
      .toEqual({ kind: "claim", serverContext: { explorersClaimIntent: intentId } });
    expect(resolveClaimOAuthStart(claimBody, undefined, config, now)).toEqual({ kind: "invalid" });
    expect(resolveClaimOAuthStart({ ...claimBody, provider: "github" }, value, config, now)).toEqual({ kind: "invalid" });
    expect(resolveClaimOAuthStart({ ...claimBody, idToken: {} }, value, config, now)).toEqual({ kind: "invalid" });
    expect(resolveClaimOAuthStart({ ...claimBody, callbackURL: "//other.test" }, value, config, now)).toEqual({ kind: "invalid" });
    expect(resolveClaimOAuthStart({ ...claimBody, errorCallbackURL: "https://other.test" }, value, config, now))
      .toEqual({ kind: "invalid" });
    expect(resolveClaimOAuthStart({ ...claimBody, newUserCallbackURL: "/claim/continue?returnTo=/home" }, value, config, now))
      .toEqual({ kind: "invalid" });
  });

  it.each([
    origin + "/claim/continue", "/claim/continue?returnTo=/home", "/claim/continue#ignored",
    "/claim/start/../continue", "/claim/%63ontinue", "/CLAIM/Continue/",
  ])("reserves alternate spellings of the continuation %s", (alias) => {
    const { value } = createClaimIntent(secret, now);
    expect(resolveClaimOAuthStart({ provider: "google", callbackURL: alias }, value, config, now))
      .toEqual({ kind: "invalid" });
  });

  it("resumes only when the server-side marker belongs to this browser's current intent", () => {
    const first = createClaimIntent(secret, now);
    const second = createClaimIntent(secret, now);
    expect(first.intentId).not.toBe(second.intentId);
    expect(verifyClaimOAuthContinuation(first.value, first.intentId, secret, now)).toBe(first.intentId);
    expect(verifyClaimOAuthContinuation(first.value, second.intentId, secret, now)).toBeNull();
    expect(verifyClaimOAuthContinuation(first.value, undefined, secret, now)).toBeNull();
    expect(verifyClaimOAuthContinuation(undefined, first.intentId, secret, now)).toBeNull();
  });

  it("rejects malformed, expired, future-issued or mismatched cookies", () => {
    const { intentId, value } = createClaimIntent(secret, now);
    const tampered = value.replace(`.${now}.`, `.${now - 1}.`);
    expect(verifyClaimOAuthContinuation(tampered, intentId, secret, now)).toBeNull();
    expect(verifyClaimOAuthContinuation(`${value}\n`, intentId, secret, now)).toBeNull();
    expect(verifyClaimOAuthContinuation(value, intentId, `${secret}-different`, now)).toBeNull();
    expect(verifyClaimOAuthContinuation(value, intentId, secret, now - 1)).toBeNull();
    expect(verifyClaimOAuthContinuation(value, intentId, secret, now + 299_999)).toBe(intentId);
    expect(verifyClaimOAuthContinuation(value, intentId, secret, now + 300_000)).toBeNull();
  });
});
