import { createContext } from "react";
import type { PublicProfileShellState } from "./usePublicProfileShell";

export type PublicAccountIdentity = {
  usernameKey: string;
  status: "loading" | "ready" | "terminal-error";
  account?: Record<string, any>;
  pendingNavigation?: Record<string, unknown>;
  error?: unknown;
  refetch?: () => Promise<void>;
};

type PublicAccountShell = { identity: PublicAccountIdentity; shell: PublicProfileShellState };

/** Per-response policy from the same-origin shell. This key is never serialized or persisted. */
export const suppressPublicAnalytics = Symbol("suppressPublicAnalytics");

export const PublicAccountShellContext = createContext<PublicAccountShell | null>(null);
