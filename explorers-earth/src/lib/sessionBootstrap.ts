import { useEffect } from "react";
import { flushSync } from "react-dom";
import { clearReturnIntent } from "../features/Authentication/returnIntent";
import useAuthStore, { onSessionChange } from "../store/store";
import { authClient } from "./authClient";

// Each cold entry that needs identity (including the public profile header) owns its bootstrap.
// Two gates may mount together. Only the first starts a request.
let started = false;

export function ensureSessionBootstrap(): void {
  if (started) return;
  // Bootstrapping means establishing initial authority. If the store has already settled
  // there is nothing to establish, and starting a verification anyway would bump the
  // generation - which ReactivateConfirm reads as its recovery custody being invalidated.
  if (useAuthStore.getState().status !== "loading") return;
  started = true;
  void authClient.refresh();
}

/** Tests mount these gates repeatedly in one process, where a page load would be once. */
export function resetSessionBootstrapForTests(): void {
  started = false;
}

/**
 * Call from any surface that gates on auth status, so the status is guaranteed to settle.
 *
 * Fires on mount; ensureSessionBootstrap decides whether there is anything to do. A real
 * page load always starts at "loading", so this bootstraps exactly once; a client-side
 * navigation arrives with the store already settled and correctly does nothing.
 */
export function useSessionBootstrap(): void {
  useEffect(() => { ensureSessionBootstrap(); }, []);
}

// The app root listens for invalidation even while no private route is mounted.
export function useSessionLifecycle() {
  useEffect(() => {
    const refresh = () => {
      clearReturnIntent();
      void authClient.refresh();
    };
    const stop = onSessionChange(refresh);
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted || !useAuthStore.getState().isAuthenticated) return;
      // Unmount private screens before the browser snapshots this document for Back.
      flushSync(() => { useAuthStore.getState().beginVerification(); });
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    const focus = () => { void authClient.revalidate(); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", focus);
    return () => {
      stop();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", focus);
    };
  }, []);
}
