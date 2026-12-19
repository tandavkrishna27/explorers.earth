import { HANDLE_MAX_LENGTH, handleRuleViolations } from "../../shared/explorersReservedHandles";

function slug(input: string) {
  return input.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0,HANDLE_MAX_LENGTH).replace(/-$/, "");
}

// Use the same validation as the creator form, including reserved route names.
export function usernameCandidates(preferred: string, name: string): string[] {
  const base = [slug(preferred), slug(name), "explorer-profile"].find(s => !handleRuleViolations(s).length)!;
  const options = new Set([base]);
  for (let n=2; n<=100; n++) {
    const suffix = "-" + n;
    const candidate = base.slice(0,HANDLE_MAX_LENGTH-suffix.length).replace(/-$/, "") + suffix;
    if (!handleRuleViolations(candidate).length) options.add(candidate);
  }
  return [...options];
}
