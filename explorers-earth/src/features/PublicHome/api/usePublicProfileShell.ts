import { PublicAccountShellContext } from "./publicAccountShellContext";
import { NAV_TAB_ORDER } from "../../../utils/navPinning";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { publicProfileGatewayClient } from "./publicProfileGatewayClient";
import { subscribePublicProfileInvalidation } from "./publicProfileInvalidation";
import { usePublicRevalidation } from "./usePublicRevalidation";

export type PublicProfileShellState = {
  data: Record<string, unknown> | undefined;
  /** Navigation metadata from the last verified route. Never grants content access. */
  pendingNavigation?: Record<string, unknown>;
  loading: boolean;
  error: unknown | null;
  refetch: () => Promise<void>;
};

function navigationSnapshot(account: Record<string, unknown> | undefined, username: string | undefined) {
  if (typeof account?.username !== "string" || account.username.trim().toLowerCase() !== username?.trim().toLowerCase()) {
    return undefined;
  }
  const fields = [...NAV_TAB_ORDER, "pinned_nav_tabs", "auto_pinning", "public_navigation_counts"];
  return Object.fromEntries(fields.map(field => [field, account[field]]));
}

export function usePublicProfileShell(requestedUsername: string | undefined, pathname?: string): PublicProfileShellState {
  // Nested routes share the eligibility decision made by the public shell.
  // Standalone readers still make their own request.
  const parent = useContext(PublicAccountShellContext);
  const inherited = parent?.identity.usernameKey === requestedUsername?.trim().toLowerCase() ? parent?.shell : undefined;
  const username = inherited ? undefined : requestedUsername;
  const [attempt, setAttempt] = useState(0);
  const requestGeneration = useRef(0);
  const bypassCacheRef = useRef(false);
  const [state, setState] = useState<Omit<PublicProfileShellState, "refetch"> & { username?: string; pathname?: string }>({
    username, pathname,
    data: undefined,
    loading: Boolean(username),
    error: null,
  });
  const retryResolvers = useRef<Array<() => void>>([]);
  const settleRetries = useCallback(() => { retryResolvers.current.splice(0).forEach((resolve) => resolve()); }, []);
  const refetch = useCallback(async () => {
    if (!username) return;
    bypassCacheRef.current = true;
    ++requestGeneration.current;
    const settled = new Promise<void>((resolve) => retryResolvers.current.push(resolve));
    setAttempt((value) => value + 1);
    await settled;
  }, [username]);
  useEffect(() => {
    const controller = new AbortController();
    const generation = ++requestGeneration.current;
    if (!username) {
      setState({ username, pathname, data: undefined, loading: false, error: null });
      return () => controller.abort();
    }
    setState((previous) => previous.username === username && previous.pathname === pathname
      ? { ...previous, loading: previous.data === undefined, error: null }
      : {
        username, pathname, data: undefined, loading: true, error: null,
        pendingNavigation: previous.username === username
          ? navigationSnapshot(previous.data, username) ?? previous.pendingNavigation
          : undefined,
      });
    const bypassCache = bypassCacheRef.current;
    bypassCacheRef.current = false;
    publicProfileGatewayClient.shell(username, controller.signal, bypassCache)
      .then((data) => { if (!controller.signal.aborted && requestGeneration.current === generation) { setState({ username, pathname, data: data as Record<string, unknown>, loading: false, error: null }); settleRetries(); } })
      .catch((error: unknown) => { if (!controller.signal.aborted && requestGeneration.current === generation) { setState({ username, pathname, data: undefined, loading: false, error }); settleRetries(); } });
    return () => controller.abort();
  }, [attempt, pathname, settleRetries, username]);
  usePublicRevalidation((trigger) => {
    ++requestGeneration.current;
    if (trigger !== "interval") setState({ username, pathname, data: undefined, loading: true, error: null });
    if (trigger !== "suspend") setAttempt((value) => value + 1);
  }, Boolean(username));
  useEffect(() => {
    const normalizedUsername = username?.trim().toLowerCase();
    if (!normalizedUsername) return;
    return subscribePublicProfileInvalidation((event) => {
      if (event.username.trim().toLowerCase() !== normalizedUsername) return;
      setState((previous) => ({ ...previous, data: undefined, pendingNavigation: undefined, loading: true, error: null }));
      void refetch();
    });
  }, [refetch, username]);
  if (inherited) return inherited;
  // Effects clear stale data after a username change, but descendants also render
  // once before that effect runs. Never expose the previous user's shell during
  // that frame or validators can incorrectly commit a terminal 404.
  if (state.username !== username) return { data: undefined, loading: Boolean(username), error: null, refetch };
  if (state.pathname !== pathname) {
    return {
      data: undefined, loading: Boolean(username), error: null, refetch,
      pendingNavigation: navigationSnapshot(state.data, username) ?? state.pendingNavigation,
    };
  }
  return { data: state.data, loading: state.loading, error: state.error, refetch, pendingNavigation: state.pendingNavigation };
}
