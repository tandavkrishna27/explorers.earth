/** Restored data may predate storage changes or revocations. All maintenance
 * must pause during recovery. A typo must never silently stop account deletion. */
export function resolveMaintenanceAdmission(environment: Record<string, string | undefined>): { paused: boolean } {
  const value = environment.EXPLORERS_MAINTENANCE_PAUSED;
  if (value === "RUNNING" || (value === undefined && environment.EXPLORERS_DEPLOYMENT_TIER !== "production")) {
    return { paused: false };
  }
  if (value !== "RESTORE_IN_PROGRESS") {
    throw new Error("EXPLORERS_MAINTENANCE_PAUSED must be RUNNING or RESTORE_IN_PROGRESS");
  }
  return { paused: true };
}
