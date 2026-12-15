import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_REVALIDATE_INTERVAL_MS } from "../usePublicRevalidation";

const shell = vi.hoisted(() => vi.fn());
vi.mock("../publicProfileGatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../publicProfileGatewayClient")>()),
  publicProfileGatewayClient: { shell },
}));
import { usePublicProfileShell } from "../usePublicProfileShell";

describe("public shell revalidation", () => {
  beforeEach(() => { vi.useFakeTimers(); shell.mockReset(); });
  afterEach(() => vi.useRealTimers());

  it("removes the identity before a browser history snapshot and never revives it on a failed return", async () => {
    shell.mockResolvedValueOnce({ username: "alice" }).mockRejectedValueOnce(new Error("PUBLIC_PROFILE_403"));
    const { result } = renderHook(() => usePublicProfileShell("alice"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.data?.username).toBe("alice");
    act(() => { window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })); });
    expect(result.current.data).toBeUndefined();
    expect(shell).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toEqual(new Error("PUBLIC_PROFILE_403"));
  });

  it("hides a prior profile immediately on return and stays closed while offline", async () => {
    let fail!: (reason: Error) => void;
    shell.mockResolvedValueOnce({ username: "alice" })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    const { result } = renderHook(() => usePublicProfileShell("alice"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.data?.username).toBe("alice");
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
    await act(async () => { fail(new Error("offline")); });
    expect(result.current.error).toEqual(new Error("offline"));
    expect(result.current.data).toBeUndefined();
  });

  it("re-reads conditionally while visible and drops data on both a 429 and a 404", async () => {
    shell.mockResolvedValueOnce({ username: "tk2727", public_books: "Yes" })
      .mockRejectedValueOnce(Object.assign(new Error("PUBLIC_PROFILE_429"), { status: 429 }))
      .mockRejectedValueOnce(new Error("PUBLIC_PROFILE_404"));
    const { result } = renderHook(() => usePublicProfileShell("tk2727"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.data).toMatchObject({ public_books: "Yes" });

    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    expect(shell).toHaveBeenCalledTimes(2);
    expect(shell.mock.calls[1][2]).toBe(false); // not a cache bypass
    expect(result.current.data).toBeUndefined();
    expect((result.current.error as Error).message).toBe("PUBLIC_PROFILE_429");

    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    expect(result.current.data).toBeUndefined();
    expect((result.current.error as Error).message).toBe("PUBLIC_PROFILE_404");
  });
});
