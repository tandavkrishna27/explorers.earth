import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

export const PUBLIC_REVALIDATE_INTERVAL_MS = 60_000;
type Trigger = "suspend" | "resume" | "interval";

/**
 * A return visit needs a new eligibility check even if the visitor was away for
 * only a moment. Visibility and focus often arrive as separate events for
 * the same visit. A blur or hidden tab begins another return cycle.
 */
export function usePublicRevalidation(run: (trigger: Trigger) => void, active: boolean) {
  const runRef = useRef(run);
  useLayoutEffect(() => { runRef.current = run; });
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    let last = Date.now();
    const visible = () => document.visibilityState !== "hidden";
    let resumed = visible() && document.hasFocus();
    const onLeave = () => { resumed = false; };
    const onResume = () => {
      if (!visible() || resumed) return;
      resumed = true;
      last = Date.now();
      runRef.current("resume");
    };
    const onVisibility = () => { if (visible()) onResume(); else onLeave(); };
    const onBack = () => { onLeave(); onResume(); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) onResume(); };
    const onPageHide = (event: PageTransitionEvent) => {
      onLeave();
      // The browser can paint a saved DOM snapshot before pageshow fires.
      if (event.persisted) flushSync(() => runRef.current("suspend"));
    };
    const timer = window.setInterval(() => {
      if (visible() && Date.now() - last >= PUBLIC_REVALIDATE_INTERVAL_MS - 1_000) {
        last = Date.now();
        runRef.current("interval");
      }
    }, PUBLIC_REVALIDATE_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onResume);
    window.addEventListener("blur", onLeave);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("popstate", onBack);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("popstate", onBack);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [active]);
}
