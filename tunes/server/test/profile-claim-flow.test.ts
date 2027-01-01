import { describe, expect, it, vi } from "vitest";
import { createProfileClaimFlow } from "../application/profileClaimFlow";

const intentId = "test-intent";
const session = { userId: "first-user", sessionId: "first-session" };
const context = { intentId, session };
const publication = { publicationId: "published", accountId: "target", revision: "1",
  handle: "explorers-official", displayName: "Explorers.earth", photoUrl: null, instagramHandle: "explorers.earth.official" };
const verified = { username: "explorers.earth.official", providerAccountId: "1234567890" };

function fixture() {
  const intents = {
    begin: vi.fn(async () => undefined),
    read: vi.fn(async () => publication),
    startInstagram: vi.fn(async () => undefined),
    consumeInstagram: vi.fn(async () => undefined),
    verifyInstagram: vi.fn(async () => undefined),
    readInstagram: vi.fn(async () => verified),
  };
  const authority = {
    findByHandle: vi.fn(async () => publication),
    findPublication: vi.fn(async () => publication),
    ownsProfile: vi.fn(async () => false),
    confirm: vi.fn(async () => undefined),
  };
  const provider = {
    authorizationUrl: vi.fn((state: string) => `https://www.instagram.com/oauth/authorize?state=${state}`),
    resolveIdentity: vi.fn(async () => ({ ...verified, username: "Explorers.Earth.Official" })),
  };
  return { actions: createProfileClaimFlow(intents, authority, provider), intents, authority, provider };
}

describe("first-profile claim verification flow", () => {
  it("keeps OAuth proof on the intent and only hands the match to the atomic ownership authority", async () => {
    const { actions, intents, provider, authority } = fixture();
    expect(await actions.start({ intentId, session: null }, publication.handle)).toBe(true);
    expect(intents.begin).toHaveBeenCalledExactlyOnceWith(intentId, publication, null);
    const state = new URL(await actions.startInstagram(context)).searchParams.get("state")!;
    expect(intents.startInstagram).toHaveBeenCalledExactlyOnceWith(intentId, session, state);
    await actions.finishInstagram(context, state, "opaque-code");
    expect(intents.consumeInstagram).toHaveBeenCalledBefore(provider.resolveIdentity);
    expect(intents.verifyInstagram).toHaveBeenCalledExactlyOnceWith(intentId, session, state, verified);
    await actions.confirm(context);
    expect(authority.confirm).toHaveBeenCalledExactlyOnceWith(intentId, session);
  });

  it("rejects a changed publication or mismatch, and never opens an automatic support case", async () => {
    const { actions, intents, authority, provider } = fixture();
    intents.readInstagram.mockResolvedValueOnce({ ...verified, username: "different" });
    await expect(actions.confirm(context)).rejects.toThrow("does not match");
    authority.findPublication.mockResolvedValue({ ...publication, revision: "2" });
    expect(await actions.read(context)).toBeNull();
    await expect(actions.finishInstagram(context, "valid-state", "opaque-code")).rejects.toThrow("unavailable");
    expect(provider.resolveIdentity).not.toHaveBeenCalled();
    expect(authority.confirm).not.toHaveBeenCalled();
  });

  it("keeps an existing owner on their current profile and verifies no provider proof before state consumption", async () => {
    const { actions, intents, authority, provider } = fixture();
    authority.ownsProfile.mockResolvedValueOnce(true);
    expect((await actions.read(context))?.state).toEqual({ kind: "blocked", reason: "existingProfile" });
    intents.consumeInstagram.mockRejectedValueOnce(Error("state unavailable"));
    await expect(actions.finishInstagram(context, "used-state", "opaque-code")).rejects.toThrow("state unavailable");
    expect(provider.resolveIdentity).not.toHaveBeenCalled();
    expect(authority.confirm).not.toHaveBeenCalled();
  });
});
