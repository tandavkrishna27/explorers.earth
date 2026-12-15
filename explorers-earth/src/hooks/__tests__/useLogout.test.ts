import { act, renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useApolloClient } from "@apollo/client";
import { useNavigate } from "react-router-dom";
import useAuthStore from "../../store/store";
import { useLogout } from "../useLogout";
import { queryClient } from "../../lib/queryClient";

const mockNavigate = vi.fn();
const mockClearStore = vi.fn();

vi.mock("@apollo/client", () => ({ useApolloClient: vi.fn() }));
vi.mock("react-router-dom", () => ({ useNavigate: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
describe("useLogout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClearStore.mockResolvedValue(undefined);
    (useApolloClient as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ clearStore: mockClearStore });
    (useNavigate as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockNavigate);
    useAuthStore.getState().setLogoutError(false);
    useAuthStore.getState().logout();
    queryClient.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
  });

  it("clears the Apollo cache, clears storage, and redirects to /login", async () => {
    localStorage.setItem("qrtoken", "jwt");
    sessionStorage.setItem("explorers-return-intent", "private-route");
    queryClient.setQueryData(["saved", "user"], { private: true });
    const { result } = renderHook(() => useLogout());

    await act(async () => result.current());

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(mockClearStore).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("qrtoken")).toBeNull();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
    expect(queryClient.getQueryData(["saved", "user"])).toBeUndefined();
    expect(mockNavigate).toHaveBeenCalledWith("/login");
  });

  it("still redirects even if clearing the cache rejects", async () => {
    mockClearStore.mockRejectedValueOnce(new Error("cache boom"));
    const { result } = renderHook(() => useLogout());

    await act(async () => result.current());

    expect(mockClearStore).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith("/login");
  });

  it("fences local authority immediately and ends the server session while preserving presentation preferences", async () => {
    localStorage.setItem("theme-storage", "dark");
    useAuthStore.getState().login({ id: "A", documentId: "A", username: "A", email: "a@example.invalid", blocked: false, token: "legacy" });
    const { result } = renderHook(() => useLogout());
    let pending!: Promise<void>;
    act(() => { pending = result.current(); });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    await act(() => pending);
    expect(fetch).toHaveBeenCalledWith("/api/auth/sign-out", expect.objectContaining({ method: "POST", credentials: "include" }));
    expect(localStorage.getItem("theme-storage")).toBe("dark");
  });

  it("keeps failed server revocation visible without restoring owner content", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    useAuthStore.getState().login({ id: "A", documentId: "A", username: "A", email: "a@example.invalid", blocked: false, token: "legacy" });
    const { result } = renderHook(() => useLogout());
    await act(async () => result.current());
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, status: "signed-out", logoutError: true });
    expect(localStorage.getItem("explorers-logout-pending")).toBe(useAuthStore.getState().logoutAttemptId);
  });
});
