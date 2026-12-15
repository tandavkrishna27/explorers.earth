import { lazy, Suspense } from "react";
import type { Props } from "./HelpPanel";

declare const __EXPLORERS_SUPPORT__: boolean;
const Entry = typeof __EXPLORERS_SUPPORT__ !== "undefined" && __EXPLORERS_SUPPORT__ === true
  ? lazy(async () => ({default: (await import("./HelpPanel")).SupportEntry}))
  : null;

export function SupportGate(props: Props) {
  if (!Entry) return null;
  const entry = <Suspense fallback={null}><Entry {...props} /></Suspense>;
  return props.source === "contact"
    ? entry
    : <div className="ml-auto mr-1 md:mr-0 md:absolute md:right-14">{entry}</div>;
}
