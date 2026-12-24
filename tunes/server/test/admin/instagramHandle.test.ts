import { describe, expect, it } from "vitest";
import { normalizeInstagramHandle } from "../../application/instagramHandle";

describe("Instagram handles used for seed and claim matching", () => {
  it("normalizes the official profile handle from either source", () => {
    expect(normalizeInstagramHandle(" @Explorers.Earth.Official ")).toBe("explorers.earth.official");
    expect(normalizeInstagramHandle("explorers.earth.official")).toBe("explorers.earth.official");
    expect(normalizeInstagramHandle("explorers_earth.official")).toBe("explorers_earth.official");
  });

  it.each([
    null, "", "@", "@@account", "explorers earth", "explorers\u200bearth", "ｅxplorers", "a..b",
    ".account", "account.", "reels", "account?x=1", "https://instagram.com/account", "a".repeat(31),
  ])("rejects invalid or ambiguous handles %j", (handle) => {
    expect(normalizeInstagramHandle(handle)).toBeNull();
  });
});
