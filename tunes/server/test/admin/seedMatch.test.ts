import { describe, expect, it } from "vitest";
import { matchIdentity, normalizeIdentity, type Observation, type SeedIdentity } from "../../application/seedMatch";

const input: SeedIdentity = {
  platform: "instagram", handle: " @Trail.Map ", url: "https://instagram.com/TRAIL.map/?igsh=shared", providerId: " Ab1 ",
};
const account: Observation = {
  platform: "instagram", handle: "trail.map", providerId: "Ab1", subject: "one",
  kind: "account", suppressed: false, historical: false,
};

describe("seed profile identity", () => {
  it("canonicalizes profile links without changing opaque IDs", () => {
    expect(normalizeIdentity(input)).toEqual({
      platform: "instagram", handle: "trail.map", url: "https://www.instagram.com/trail.map/", providerId: "Ab1",
    });
    expect(normalizeIdentity({ platform: "tiktok", handle: "Trail", url: "https://tiktok.com/@trail/" }))
      .toEqual({ platform: "tiktok", handle: "trail", url: "https://www.tiktok.com/@trail" });
  });

  it.each([
    "https://instagram.com.evil.example/trail.map", "https://me@instagram.com/trail.map",
    "https://instagram.com:999/trail.map", "http://instagram.com/trail.map",
    "https://instagram.com/other", "https://instagram.com/p/../trail.map",
    "https://instagram.com/trail.map/reels", "https://www.tiktok.com/@trail.map",
  ])("rejects a nonmatching or malformed URL %s", (url) => {
    expect(() => normalizeIdentity({ ...input, url })).toThrow("invalid_input");
  });

  it.each([".", "a..b", "a.", "bad name", "explore", "reels", "a".repeat(31)])("rejects invalid handle %s", (handle) => {
    expect(() => normalizeIdentity({ ...input, handle, url: "https://instagram.com/" + handle })).toThrow("invalid_input");
  });

  it.each([{ providerId: " " }, { providerId: "a\0b" }, { providerId: 23 }, { platform: "other" }, { handle: null }])(
    "rejects malformed identity fields %j", (fields) => {
      expect(() => normalizeIdentity({ ...input, ...fields } as SeedIdentity)).toThrow("invalid_input");
    },
  );
});

describe("seed duplicate suggestions", () => {
  it("ignores unrelated observations and isolates provider namespaces", () => {
    expect(matchIdentity(input, [
      { ...account, platform: "tiktok", suppressed: true },
      { ...account, handle: "another", providerId: "different", suppressed: true },
    ])).toBe("new");
  });

  it("recognizes repeated observations of one account and falls back to normalized handles", () => {
    expect(matchIdentity(input, [account, { ...account, handle: "@Trail.Map" }])).toBe("existing");
    expect(matchIdentity({ ...input, providerId: undefined }, [{ ...account, kind: "draft" }])).toBe("existing");
  });

  it("flags a conflicting ID, renamed handle or historical record even alongside a current match", () => {
    expect(matchIdentity(input, [{ ...account, providerId: "ab1" }])).toBe("review");
    expect(matchIdentity(input, [{ ...account, handle: "former" }])).toBe("review");
    expect(matchIdentity(input, [account, { ...account, historical: true }])).toBe("review");
  });

  it("routes People, ambiguous subjects and conflicting observations without incoming ID to review", () => {
    expect(matchIdentity(input, [{ ...account, kind: "person" }])).toBe("review");
    expect(matchIdentity(input, [account, { ...account, subject: "two" }])).toBe("review");
    expect(matchIdentity({ ...input, providerId: undefined }, [account, { ...account, providerId: "old" }])).toBe("review");
  });

  it("prioritizes suppression over conflicts for either matching identifier", () => {
    const removed = { ...account, kind: "person" as const, suppressed: true, historical: true };
    expect(matchIdentity(input, [account, { ...removed, handle: "former" }])).toBe("blocked");
    expect(matchIdentity(input, [{ ...removed, providerId: "old" }, account])).toBe("blocked");
  });
});
