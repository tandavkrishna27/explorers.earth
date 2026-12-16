import { expect, it } from "vitest";
import { compareCandidateArtifacts } from "../../../scripts/phase1-load/candidateArtifacts";

const digest = (character: string) => "sha256:" + character.repeat(64);
const manifest = {
  version: "phase1-candidate-artifacts/v1",
  commit: "a".repeat(40),
  migrationHead: "0099_phase1_trip_link_picker",
  artifacts: {
    web: digest("1"),
    api: digest("2"),
    proxy: digest("3"),
    database: digest("4"),
    config: digest("5"),
    fixture: digest("6"),
    fallbackApi: digest("7"),
  },
};

it("compares the complete candidate independently of object key order", () => {
  const observed = { ...manifest, artifacts: Object.fromEntries(Object.entries(manifest.artifacts).reverse()) };
  expect(compareCandidateArtifacts(manifest, observed)).toEqual({ status: "match" });
});

it("identifies every changed field without copying the digest values into results", () => {
  const observed = {
    ...manifest,
    commit: "b".repeat(40),
    migrationHead: "0100_phase1_example",
    artifacts: { ...manifest.artifacts, fixture: digest("f"), fallbackApi: digest("a") },
  };
  expect(compareCandidateArtifacts(manifest, observed)).toEqual({
    status: "mismatch", fields: ["commit", "migrationHead", "fixture", "fallbackApi"],
  });
});

it("rejects incomplete, malformed and unrecognized evidence even when inputs are equal", () => {
  const { api: _api, ...artifactsWithoutApi } = manifest.artifacts;
  for (const invalid of [
    null,
    { ...manifest, version: "phase1-candidate-artifacts/v2" },
    { ...manifest, commit: "main" },
    { ...manifest, migrationHead: "../migration.sql" },
    { ...manifest, artifacts: artifactsWithoutApi },
    { ...manifest, artifacts: { ...manifest.artifacts, proxy: "latest" } },
    { ...manifest, artifacts: { ...manifest.artifacts, database: digest("Z") } },
    { ...manifest, artifacts: { ...manifest.artifacts, extra: digest("8") } },
    { ...manifest, extra: "unexpected" },
  ]) {
    expect(compareCandidateArtifacts(invalid, invalid)).toEqual({ status: "invalid", manifests: ["frozen", "observed"] });
  }
  expect(compareCandidateArtifacts(manifest, undefined)).toEqual({ status: "invalid", manifests: ["observed"] });
  expect(compareCandidateArtifacts(undefined, manifest)).toEqual({ status: "invalid", manifests: ["frozen"] });
});
