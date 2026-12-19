import { expect, it, vi } from "vitest";
import { resolveConfig } from "vite";
import { resolve } from "node:path";

it("only the explicit support build exposes the panel, even with ambient Vite variables", async () => {
  vi.stubEnv("VITE_EXPLORERS_SUPPORT", "true");
  vi.stubEnv("EXPLORERS_SUPPORT_BINDING_FILE", "SYNTHETIC_TEST_PATH");
  try {
    const root = process.cwd();
    for (const [configFile, enabled] of [["vite.platform.config.ts", false], ["vite.platform-support.config.ts", true]] as const) {
      const config = await resolveConfig({root, configFile: resolve(root, configFile), mode: "platform"}, "build");
      expect(config.envDir).toBe(false);
      expect(config.env).not.toHaveProperty("VITE_EXPLORERS_SUPPORT");
      expect(JSON.stringify(config.define)).not.toContain("SYNTHETIC_TEST_PATH");
      expect(config.define?.__EXPLORERS_SUPPORT__).toBe(enabled);
      expect(config.plugins.some(plugin => plugin.name.startsWith("vite:react"))).toBe(true);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
