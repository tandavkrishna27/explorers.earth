import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmProfileClaim, readClaimStatus, startClaimGoogleSignIn, startClaimInstagramConnection } from "../claimApi";

const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe("profile claim API", () => {
  it.each([
    { type: "text/html", body: "<!doctype html><html></html>" },
    { type: "application/json", body: '{"target":{"username":"someone"},"state":{"kind":"signedIn"}}' },
  ])("treats an invalid HTTP 200 response as unavailable", async ({ type, body }) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { headers: { "Content-Type": type } })));
    await expect(readClaimStatus(signal)).resolves.toBeNull();
  });

  it.each([
    "http://accounts.google.com/o/oauth2/v2/auth",
    "https://accounts.google.com.example.org/o/oauth2/v2/auth",
    "https://guest@accounts.google.com/o/oauth2/v2/auth",
  ])("rejects an invalid Google authorization destination %s", async url => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url })));
    await expect(startClaimGoogleSignIn(signal)).rejects.toThrow("Invalid Google authorization URL");
  });

  it.each([
    "https://instagram.com/oauth/authorize",
    "https://www.instagram.com/other",
    "https://guest@www.instagram.com/oauth/authorize",
  ])("rejects an invalid Instagram authorization destination %s", async authorizationUrl => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ authorizationUrl })));
    await expect(startClaimInstagramConnection(signal)).rejects.toThrow("Invalid Instagram authorization URL");
  });

  it("requires an explicit server confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true })));
    await expect(confirmProfileClaim(signal)).rejects.toThrow("Could not confirm claim");
  });
});
