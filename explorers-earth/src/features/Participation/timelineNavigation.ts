export const timelinePath = "/timeline";

export function timelineEnabled() {
  return import.meta.env.VITE_PHASE1_TIMELINE === "true";
}

export function timelineTargetPath(targetId: string) {
  return timelinePath + "?target=" + encodeURIComponent(targetId);
}
