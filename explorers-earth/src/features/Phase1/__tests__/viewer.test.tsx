import { act, fireEvent, render, screen } from "@testing-library/react";
import { ApolloClient, ApolloLink, ApolloProvider, InMemoryCache } from "@apollo/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import AccountGenerationCacheReset from "../../../components/AccountGenerationCacheReset";
import ProtectedRoute from "../../../components/ProtectedRoute";
import GoogleAuthRedirect from "../../../pages/GoogleAuthRedirect";
import { authClient } from "../../../lib/authClient";
import { explorersApiClient } from "../../../lib/explorersApiClient";
import { viewedAccountRevision } from "../../../lib/viewedRevisions";
import { queryClient } from "../../../lib/queryClient";
import useAuthStore from "../../../store/store";
import useSetupStore from "../../../store/useSetupStore";

vi.mock("../../../components/EarthLoader", () => ({ BootSplash: () => null, EarthLoader: () => null }));

const publisherId = "15756394-0aeb-4433-9083-fd88a545b25b";
const otherId = "c8c6e553-9840-443a-85cc-cc67a4aa8fbc";
const user = { id: "login-1", name: "Sam", email: "sam@example.invalid" };
const session = { user, session: { id: "session-1" } };
const guest = { loginId: user.id, publisherId: null, state: "viewer" };
const owner = { loginId: user.id, publisherId, state: "publisher" };
const account = { id: publisherId, handle: null, onboardingStatus: "incomplete", revision: 1, locale: "en" };

function backend(viewer = guest as { loginId: string; state: string; publisherId: string | null }) {
  const calls: string[] = [];
  const writes: RequestInit[] = [];
  let current = viewer;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    calls.push(url);
    if (init.method && init.method !== "GET") writes.push(init);
    if (url === "/api/auth/get-session") return Response.json(session);
    if (url === "/api/explorers/v1/viewer") return Response.json(current, {
      headers: { "X-Viewer-Intent": calls.length === 2 ? "bootstrap" : "fresh-preflight" },
    });
    if (url === "/api/explorers/v1/publisher") {
      current = owner;
      return Response.json({ account });
    }
    if (url === "/api/explorers/v1/me" && current.state === "recovery") {
      return Response.json({ lifecycle: { status: "pending_deletion", scheduledDeletionAt: "2027-01-15T00:00:00Z" } }, { status: 403 });
    }
    if (url === "/api/explorers/v1/me" && current.state === "publisher") return Response.json({ account });
    return Response.json({}, { status: 409 });
  });
  return { calls, writes };
}

function Path() {
  const { pathname, search, hash, state } = useLocation();
  return <><p>{pathname + search + hash}</p>{state?.save&&<p>{state.save}</p>}</>;
}

function mount(path = "/home") {
  const client = new ApolloClient({ cache: new InMemoryCache(), link: ApolloLink.empty() });
  return render(<ApolloProvider client={client}><QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={[path]}>
      <AccountGenerationCacheReset />
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/home" element={<p>Owner tools</p>} />
          <Route path="/onboarding" element={<p>Profile setup</p>} />
        </Route>
        <Route path="/google-auth/callback" element={<GoogleAuthRedirect />} />
        <Route path="*" element={<Path />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider></ApolloProvider>);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  useAuthStore.getState().logout();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("private session and explicit publishing", () => {
  it("private_actions_need_no_publisher: opens a private dashboard with no account read or writes", async () => {
    const { calls, writes } = backend();
    await authClient.refresh();
    expect(calls).toEqual(["/api/auth/get-session", "/api/explorers/v1/viewer"]);
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, user: { id: user.id }, accountId: null });
    mount();
    expect(screen.getByRole("heading", { name: "My dashboard" })).toBeVisible();
    expect(screen.queryByText("Owner tools")).toBeNull();
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Start publishing" }));
    expect(await screen.findByText("Profile setup")).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe("POST");
    expect(new Headers(writes[0].headers).get("Idempotency-Key")).toMatch(/^[a-f0-9-]{36}$/);
    expect(new Headers(writes[0].headers).get("X-Viewer-Intent")).toBe("fresh-preflight");
    expect(JSON.parse(String(writes[0].body))).toEqual({ intent: "publish" });
    expect(useAuthStore.getState().accountId).toBe(publisherId);
  });

  it("refuses publishing when a fresh session proof is missing", async () => {
    backend();
    await authClient.refresh();
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requests.push(url);
      return Response.json(guest);
    });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Start publishing" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(requests).toEqual(["/api/explorers/v1/viewer"]);
    expect(useAuthStore.getState().accountId).toBeNull();
  });

  it("allows an incomplete owner to dismiss setup and stay private", async () => {
    const { writes } = backend(owner);
    await authClient.refresh();
    mount();
    expect(await screen.findByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/onboarding");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss setup reminder" }));
    expect(screen.queryByRole("link", { name: "Continue setup" })).toBeNull();
    expect(screen.getByRole("heading", { name: "My dashboard" })).toBeVisible();
    expect(writes).toEqual([]);
  });

  it.each([["claim-pending", "Claim pending"], ["restricted", "Access restricted"]])(
    "keeps %s separate from deletion recovery and publishing", async (state, title) => {
      const { calls, writes } = backend({ ...guest, state });
      await authClient.refresh();
      mount();
      expect(screen.getByRole("heading", { name: title })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Start publishing" })).toBeNull();
      expect(calls).not.toContain("/api/explorers/v1/me");
      expect(writes).toEqual([]);
    },
  );

  it("shows recovery only for a verified recovery session, keeping the scheduled date", async () => {
    backend({ ...owner, state: "recovery" });
    await authClient.refresh();
    mount();
    expect(screen.getByText("/reactivate")).toBeVisible();
    expect(useAuthStore.getState().scheduledDeletionAt).toBe("2027-01-15T00:00:00Z");
  });

  it.each([{ ...owner, loginId: "someone-else" }, { ...owner, publisherId: otherId }])(
    "wrong_actor_cache: rejects mismatched session and owner identities %o", async (viewer) => {
      backend(viewer);
      await authClient.refresh();
      expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, accountId: null, status: "error" });
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    },
  );

  it("old_tab_during_signin: clears draft queries and fences an earlier in-flight response on remote logout", async () => {
    backend(owner);
    await authClient.refresh();
    mount();
    queryClient.setQueryData(["private-draft", publisherId], "private");
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { finish = resolve; }));
    let refresh!: Promise<void>;
    act(() => { refresh = authClient.refresh(); });
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "explorers-session-logout", newValue: "logout-1" })); });
    await act(async () => { finish(Response.json(session)); await refresh; });
    expect(screen.getByText("/login")).toBeVisible();
    expect(queryClient.getQueryData(["private-draft", publisherId])).toBeUndefined();
    expect(useSetupStore.getState().accountScope).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("rechecks the session after a browser Back restoration", async () => {
    backend(owner);
    await authClient.refresh();
    mount("/onboarding");
    expect(await screen.findByText("Profile setup")).toBeVisible();
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    expect(screen.queryByText("Profile setup")).toBeNull();
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(screen.getByText("/login")).toBeVisible();
  });
});

describe("Google return intent", () => {
  function remember(route: string, createdAt = Date.now()) {
    sessionStorage.setItem("explorers-return-intent", JSON.stringify({
      route, action: "join", target: "outing-a", date: "2027-01-08", createdAt,
    }));
  }

  it("restores the original profile exactly once without performing the intended action", async () => {
    const { writes } = backend();
    remember("/alice?tab=gallery#photos");
    mount("/google-auth/callback");
    expect(await screen.findByText("/alice?tab=gallery#photos")).toBeVisible();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
    expect(writes).toEqual([]);
  });

  it.each(["/explore","/explore?tab=lists"])("returns to %s for explicit save confirmation",async route=>{
    const {writes}=backend();
    const target="target."+publisherId+"..";
    sessionStorage.setItem("explorers-return-intent",JSON.stringify({route,action:"save",target,createdAt:Date.now()}));
    mount("/google-auth/callback");
    expect(await screen.findByText(route)).toBeVisible();
    expect(screen.getByText(target)).toBeVisible();
    expect(writes).toEqual([]);
  });

  it.each(["sign-out","switch"])("abandons an obsolete callback after another tab completes %s", async change => {
    let finish!: (r: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { finish = resolve; }));
    remember("/alice");
    mount("/google-auth/callback");
    if (change === "sign-out") {
      act(() => useAuthStore.getState().logout());
    } else {
      backend();
      await act(async () => authClient.refresh());
    }
    const landing = change === "sign-out" ? "/login" : "My dashboard";
    expect(await screen.findByText(landing)).toBeVisible();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
    await act(async () => finish(Response.json(session)));
    expect(screen.getByText(landing)).toBeVisible();
    expect(screen.queryByText("/alice")).toBeNull();
  });

  it("cancel_callback: discards an intent even when a previous Google session is still signed in", async () => {
    const { writes } = backend(owner);
    remember("/alice");
    mount("/google-auth/callback?error=access_denied");
    expect(await screen.findByText("/login?error=oauth_failed")).toBeVisible();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
    expect(writes).toEqual([]);
  });

  it.each(["//evil.test", "/\\evil.test", "/%2F%2Fevil.test", "/api/auth/sign-out", "/login", "/alice?token=secret", "/alice#email=a%40b.test"])(
    "discards an unsafe or sensitive return route %s", async (route) => {
      backend();
      remember(route);
      mount("/google-auth/callback");
      expect(await screen.findByRole("heading", { name: "My dashboard" })).toBeVisible();
      expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
    },
  );

  it("drops expired navigation even for a valid local route", async () => {
    backend();
    remember("/alice", Date.now() - 60 * 60_000);
    mount("/google-auth/callback");
    expect(await screen.findByRole("heading", { name: "My dashboard" })).toBeVisible();
  });
});

describe("session-bound account responses", () => {
  it.each(["PATCH", "GET"])("ignores A's delayed %s after a session refresh to B", async (method) => {
    backend(owner);
    await authClient.refresh();
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { finish = resolve; }));
    const pending = method === "PATCH"
      ? explorersApiClient.updateAccount({ expectedRevision: 1, locale: "fr" })
      : explorersApiClient.getMyProfile();
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/get-session")) return Response.json({ user: { id: "login-2" }, session: { id: "s-2" } });
      if (url.endsWith("/viewer")) return Response.json({ ...owner, loginId: "login-2", publisherId: otherId });
      return Response.json({ account: { ...account, id: otherId, revision: 20 } });
    });
    await authClient.refresh();
    expect(useAuthStore.getState().accountId).toBe(otherId);
    expect(viewedAccountRevision()).toBe(20);
    finish(Response.json({ account: { ...account, revision: 2 } }));
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(viewedAccountRevision()).toBe(20);
  });

  it.each(["PATCH", "GET"])("rejects a %s response for another publisher within this generation", async (method) => {
    backend(owner);
    await authClient.refresh();
    vi.stubGlobal("fetch", async () => Response.json({ account: { ...account, id: otherId, revision: 20 } }));
    const pending = method === "PATCH"
      ? explorersApiClient.updateAccount({ expectedRevision: 1, locale: "fr" })
      : explorersApiClient.getMyProfile();
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(viewedAccountRevision()).toBe(1);
  });
});

describe("session revalidation", () => {
  it.each(["503", "offline", "invalid"])("keeps drafts on an inconclusive focus check (%s)", async reason => {
    backend(owner);
    await authClient.refresh();
    mount("/onboarding");
    const generation = useAuthStore.getState().generation;
    queryClient.setQueryData(["private-draft", publisherId], "draft");
    const notices = vi.spyOn(localStorage, "setItem");
    vi.stubGlobal("fetch", async () => {
      if (reason === "offline") throw new TypeError("Offline");
      return Response.json({}, { status: reason === "503" ? 503 : 200 });
    });
    await act(async () => authClient.revalidate());
    expect(useAuthStore.getState()).toMatchObject({ generation, accountId: publisherId });
    expect(queryClient.getQueryData(["private-draft", publisherId])).toBe("draft");
    expect(notices).not.toHaveBeenCalledWith("explorers-session-changed", expect.anything());
  });

  it("drops cached data when a different role is verified", async () => {
    backend(owner);
    await authClient.refresh();
    mount("/onboarding");
    queryClient.setQueryData(["private-draft", publisherId], "draft");
    backend({ ...guest, state: "claim-pending" });
    await act(async () => authClient.revalidate());
    expect(screen.getByRole("heading", { name: "Claim pending" })).toBeVisible();
    expect(queryClient.getQueryData(["private-draft", publisherId])).toBeUndefined();
  });

  it.each([401,403])("sends a revoked session to login and invalidates other tabs on a definitive %s", async status => {
    backend(owner);
    await authClient.refresh();
    mount("/onboarding");
    const notices = vi.spyOn(localStorage, "setItem");
    queryClient.setQueryData(["private-draft", publisherId], "draft");
    vi.stubGlobal("fetch", async () => new Response(null, { status }));
    await act(async () => authClient.revalidate());
    expect(queryClient.getQueryData(["private-draft", publisherId])).toBeUndefined();
    expect(screen.getByText("/login")).toBeVisible();
    expect(notices).toHaveBeenCalledWith("explorers-session-logout", expect.any(String));
  });
});
