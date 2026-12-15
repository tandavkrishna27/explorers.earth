import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountGenerationCacheReset from "../AccountGenerationCacheReset";
import { useCityStore } from "../../store/useCityStore";
import useAuthStore from "../../store/store";

// The non-Music cases of the former AuthSyncManager.test.tsx (P3-4).
const calls = vi.hoisted(() => ({ refresh: vi.fn(async () => undefined), clearStore: vi.fn(async () => undefined),
  cancelQueries: vi.fn(async () => undefined), clear: vi.fn() }));
vi.mock("@apollo/client", () => ({ useApolloClient: () => ({ clearStore: calls.clearStore }) }));
vi.mock("../../lib/authClient", () => ({ authClient: { refresh: calls.refresh } }));
vi.mock("../../lib/queryClient", () => ({ queryClient: { cancelQueries: calls.cancelQueries, clear: calls.clear } }));

const verify = (accountId: string) => {
  const generation = useAuthStore.getState().beginVerification();
  useAuthStore.getState().acceptVerified(generation, { id: accountId, userId: `user-${accountId}`, username: accountId,
    email: `${accountId}@example.invalid`, onboardingStatus: "complete", revision: 1 });
};

describe("AccountGenerationCacheReset", () => {
  beforeEach(() => { vi.clearAllMocks(); useAuthStore.getState().logout(); });
  it("does not start cookie verification for a page that needs no auth state", () => {
    render(<AccountGenerationCacheReset />);
    expect(calls.refresh).not.toHaveBeenCalled();
  });
  it("clears nothing on first mount", () => {
    verify("account-a");
    render(<AccountGenerationCacheReset />);
    expect(calls.clearStore).not.toHaveBeenCalled();
    expect(calls.clear).not.toHaveBeenCalled();
  });
  it("clears account caches when the session ends", async () => {
    verify("account-a");
    render(<AccountGenerationCacheReset />);
    act(() => useAuthStore.getState().logout());
    await waitFor(() => expect(calls.clearStore).toHaveBeenCalledTimes(1));
    expect(calls.cancelQueries).toHaveBeenCalledTimes(1);
    expect(calls.clear).toHaveBeenCalledTimes(1);
  });
  it("does not carry private Places selections to a replacement owner", () => {
    verify("account-a");
    render(<AccountGenerationCacheReset />);
    useCityStore.getState().setSelectedCity({ List_Name: "Private list", Visibility: false, documentId: "a-owned" });
    act(() => verify("account-b"));
    expect(useCityStore.getState().selectedCity).toBeNull();
  });
  it("fences A→B→A by generation even when the account id repeats", async () => {
    verify("account-a");
    render(<AccountGenerationCacheReset />);
    const first = useAuthStore.getState().generation;
    act(() => { verify("account-b"); verify("account-a"); });
    expect(useAuthStore.getState().generation).toBe(first + 2);
    await waitFor(() => expect(calls.clearStore).toHaveBeenCalled());
  });
});
