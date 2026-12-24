import useAuthStore, { broadcastSessionChange, broadcastSessionLogout } from "../store/store";
import { adoptAccountLocale } from "./accountLocale";
import { viewerSchema } from "../../../tunes/shared/phase1/identity";
import { clearReturnIntent, rememberReturnIntent, type ReturnIntent } from "../features/Authentication/returnIntent";
import { queryClient } from "./queryClient";
import { recordViewedAccount } from "./viewedRevisions";
import { canonicalAccountQuery } from "../features/Profile/api/useCanonicalAccount";
import type { AccountDto } from "../../../tunes/shared/explorersContract";

type AuthSession = { user?: { id?: string; email?: string; name?: string }; session?: { id?: string } } | null;

async function jsonOrNull(response: Response) { return response.json().catch(() => null); }

export async function readViewer() {
  const response = await fetch("/api/explorers/v1/viewer", { credentials: "include", cache: "no-store" });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Viewer service is unavailable");
  return { ...viewerSchema.parse(await response.json()), intent: response.headers.get("X-Viewer-Intent") };
}

export const authClient = {
  async refresh(): Promise<void> {
    localStorage.removeItem("qrtoken");
    localStorage.removeItem("auth-storage");
    if (useAuthStore.getState().logoutError || localStorage.getItem("explorers-logout-pending")) {
      const current = useAuthStore.getState();
      current.verificationFailed(current.generation, "signed-out");
      return;
    }
    const generation = useAuthStore.getState().beginVerification();
    try {
      const sessionResponse = await fetch("/api/auth/get-session", { credentials: "include", cache: "no-store" });
      if (sessionResponse.status === 401) { useAuthStore.getState().verificationFailed(generation, "signed-out"); return; }
      if (!sessionResponse.ok) throw new Error("Session service is unavailable");
      const session = await jsonOrNull(sessionResponse) as AuthSession;
      if (useAuthStore.getState().generation !== generation) return;
      if (!session?.user?.id || !session.session?.id) {
        useAuthStore.getState().verificationFailed(generation, "signed-out"); return;
      }
      const viewer = await readViewer();
      if (useAuthStore.getState().generation !== generation) return;
      if (!viewer) { useAuthStore.getState().verificationFailed(generation, "signed-out"); return; }
      if (viewer.loginId !== session.user.id) throw new Error("Session changed");
      const displayName = typeof session.user.name === "string" ? session.user.name.trim() : "";
      if (viewer.state !== "publisher" && viewer.state !== "recovery") {
        useAuthStore.getState().acceptViewer(generation, viewer.state, {
          id: viewer.loginId, displayName, email: session.user.email ?? "",
        });
        return;
      }
      const accountResponse = await fetch("/api/explorers/v1/me", { credentials: "include", cache: "no-store" });
      if (accountResponse.status === 401) { useAuthStore.getState().verificationFailed(generation, "signed-out"); return; }
      if (viewer.state === "recovery" && accountResponse.status === 403) {
        // A pending deletion's own session is told when it becomes final, so recovery can say so.
        const refusal = await jsonOrNull(accountResponse) as { lifecycle?: { status?: string; scheduledDeletionAt?: unknown } } | null;
        const scheduled = refusal?.lifecycle?.status === "pending_deletion" && typeof refusal.lifecycle.scheduledDeletionAt === "string"
          ? refusal.lifecycle.scheduledDeletionAt : null;
        useAuthStore.getState().verificationFailed(generation, "terminal", scheduled);
        return;
      }
      if (viewer.state !== "publisher" || !accountResponse.ok) throw new Error("Account service is unavailable");
      const body = await jsonOrNull(accountResponse) as { account?: AccountDto } | null;
      if (useAuthStore.getState().generation !== generation) return;
      const account = body?.account;
      if (!account?.id || account.id !== viewer.publisherId || !["incomplete", "complete"].includes(account.onboardingStatus)) throw new Error("Account response is invalid");
      useAuthStore.getState().acceptVerified(generation, {
        id: account.id, userId: viewer.loginId, displayName, username: account.handle ?? "", email: session.user.email ?? "",
        onboardingStatus: account.onboardingStatus, revision: account.revision,
      });
      recordViewedAccount(account.revision);
      queryClient.setQueryData(canonicalAccountQuery(viewer.loginId, generation).queryKey, account);
      // An incomplete profile keeps the visitor's chosen language. Signing in is read-only.
      if (account.onboardingStatus === "complete") void adoptAccountLocale(account.locale).catch(() => undefined);
    } catch { useAuthStore.getState().verificationFailed(generation, "error"); }
  },
  async startPublishing(key: string): Promise<boolean> {
    const before = useAuthStore.getState();
    if (before.status !== "viewer" || !before.user || before.logoutError) return false;
    // A different tab may already have changed the shared cookie or the binding.
    const viewer = await readViewer();
    if (useAuthStore.getState().generation !== before.generation) return false;
    if (viewer?.loginId !== before.user.id || viewer.state !== "viewer") {
      await authClient.refresh();
      return false;
    }
    if (!viewer.intent) throw new Error("Publishing confirmation is unavailable");
    const response = await fetch("/api/explorers/v1/publisher", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key, "X-Viewer-Intent": viewer.intent },
      body: JSON.stringify({ intent: "publish" }),
    });
    const result = await jsonOrNull(response) as { account?: AccountDto } | null;
    if (useAuthStore.getState().generation !== before.generation) return false;
    if (!response.ok || !result?.account?.id) throw new Error("Could not start publishing");
    // Treat the response as a receipt. Only a freshly verified session can grant owner access.
    broadcastSessionChange();
    await authClient.refresh();
    const current = useAuthStore.getState();
    return current.generation === before.generation + 1 && current.user?.id === before.user.id &&
      current.accountId === result.account.id && current.status === "active-incomplete";
  },
  async revalidate(): Promise<void> {
    const current = useAuthStore.getState();
    if (!current.isAuthenticated) return;
    // An outage cannot prove a role change. Leave in-progress edits alone until the next check.
    const viewer = await readViewer().catch(() => undefined);
    if (viewer === undefined || useAuthStore.getState().generation !== current.generation) return;
    if (!viewer) {
      current.logout();
      broadcastSessionLogout();
      return;
    }
    const role = current.accountId ? "publisher" : current.status;
    if (viewer.loginId !== current.user?.id || viewer.state !== role ||
        (role === "publisher" && viewer.publisherId !== current.accountId)) {
      broadcastSessionChange();
      await authClient.refresh();
    }
  },
  async startGoogleSignIn(recovery = false, intent: ReturnIntent = { route: "/home", action: "visit" }): Promise<void> {
    if (useAuthStore.getState().logoutError || localStorage.getItem("explorers-logout-pending"))
      throw new Error("Finish signing out first");
    localStorage.removeItem("qrtoken");
    localStorage.removeItem("auth-storage");
    const generation = useAuthStore.getState().beginVerification();
    if (recovery) clearReturnIntent();
    else rememberReturnIntent(intent);
    try {
      if (recovery) {
        const started = await fetch("/api/explorers/v1/recovery/start", { method: "POST", credentials: "include" });
        if (!started.ok) throw new Error("Recovery is unavailable");
      }
      const callbackURL = recovery ? "/reactivate-confirm" : "/google-auth/callback";
      const response = await fetch("/api/auth/sign-in/social", { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "google", callbackURL, errorCallbackURL: callbackURL }) });
      const body = await jsonOrNull(response) as { url?: string } | null;
      if (!response.ok || !body?.url) throw new Error("Google sign-in could not start");
      const target = new URL(body.url, window.location.origin);
      if (target.protocol !== "https:" && !(import.meta.env.DEV && target.protocol === "http:")) {
        throw new Error("Google sign-in destination is invalid");
      }
      if (useAuthStore.getState().generation === generation) window.location.assign(target.href);
    } catch (error) {
      if (useAuthStore.getState().generation === generation) clearReturnIntent();
      useAuthStore.getState().verificationFailed(generation, "error");
      throw error;
    }
  },
  async signOut(): Promise<void> {
    const response = await fetch("/api/auth/sign-out", { method: "POST", credentials: "include" });
    if (!response.ok) throw new Error("Server sign-out failed");
  },
};
