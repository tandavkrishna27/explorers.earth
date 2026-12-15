import { useEffect, useState } from "react";
import { useApiIsLoaded } from "@vis.gl/react-google-maps";

// A page can contain more than one map. Install one listener and only restore
// the previous handler if it hasn't been replaced by the provider meanwhile.
const listeners = new Set<() => void>();
let previous: (() => void) | undefined;
function authFailure() {
  listeners.forEach(listener => listener());
  previous?.();
}

export function useMapsUsable(): boolean {
  const loaded = useApiIsLoaded();
  const [authFailed, setAuthFailed] = useState(false);
  const [, recheck] = useState(0);
  const marker = loaded && Boolean(window.google?.maps?.marker?.AdvancedMarkerElement);

  useEffect(() => {
    if (!loaded) return;
    const mapsWindow = window as Window & {gm_authFailure?: () => void};
    const fail = () => setAuthFailed(true);
    if (!listeners.size) {
      previous = mapsWindow.gm_authFailure;
      mapsWindow.gm_authFailure = authFailure;
    }
    listeners.add(fail);
    return () => {
      listeners.delete(fail);
      if (!listeners.size && mapsWindow.gm_authFailure === authFailure) mapsWindow.gm_authFailure = previous;
    };
  }, [loaded]);

  useEffect(() => {
    if (!loaded || marker || authFailed) return;
    // The loader can announce "loaded" before the requested library resolves.
    // Subscribe to that import rather than relying on an unrelated render.
    let cancelled = false;
    const ready = () => { if (!cancelled) recheck(n => n + 1); };
    const maps = window.google?.maps;
    if (maps?.importLibrary) {
      void maps.importLibrary("marker").then(ready, () => {});
      return () => { cancelled = true; };
    }
    // Legacy script tags may populate the global asynchronously.
    let remaining = 100;
    const timer = window.setInterval(() => {
      if (window.google?.maps?.marker?.AdvancedMarkerElement || --remaining === 0) {
        window.clearInterval(timer);
        ready();
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [loaded, marker, authFailed]);

  return marker && !authFailed;
}
