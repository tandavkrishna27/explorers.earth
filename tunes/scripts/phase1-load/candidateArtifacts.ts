import { z } from "zod";

const artifactNames = ["web", "api", "proxy", "database", "config", "fixture", "fallbackApi"] as const;
const artifactDigest = z.string().length(71).regex(/^sha256:[a-f0-9]{64}$/);
const candidateManifest = z.strictObject({
  version: z.literal("phase1-candidate-artifacts/v1"),
  commit: z.string().length(40).regex(/^[a-f0-9]{40}$/),
  migrationHead: z.string().max(150).regex(/^\d{4}_[a-z0-9]+(?:_[a-z0-9]+)*$/),
  artifacts: z.record(z.enum(artifactNames), artifactDigest),
});

type ManifestSource = "frozen" | "observed";
type CandidateField = "commit" | "migrationHead" | typeof artifactNames[number];
type Comparison =
  | { status: "match" }
  | { status: "mismatch"; fields: CandidateField[] }
  | { status: "invalid"; manifests: ManifestSource[] };

/** Compare identity only. The caller supplies the trusted frozen manifest and independently observed digests. */
export function compareCandidateArtifacts(frozen: unknown, observed: unknown): Comparison {
  const expected = candidateManifest.safeParse(frozen);
  const actual = candidateManifest.safeParse(observed);
  if (!expected.success || !actual.success) {
    const manifests: ManifestSource[] = [];
    if (!expected.success) manifests.push("frozen");
    if (!actual.success) manifests.push("observed");
    return { status: "invalid", manifests };
  }

  const fields: CandidateField[] = [];
  if (expected.data.commit !== actual.data.commit) fields.push("commit");
  if (expected.data.migrationHead !== actual.data.migrationHead) fields.push("migrationHead");
  for (const name of artifactNames) {
    if (expected.data.artifacts[name] !== actual.data.artifacts[name]) fields.push(name);
  }
  return fields.length ? { status: "mismatch", fields } : { status: "match" };
}
