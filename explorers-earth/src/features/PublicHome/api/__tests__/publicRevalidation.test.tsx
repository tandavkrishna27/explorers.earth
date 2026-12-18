import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePublicRevalidation, PUBLIC_REVALIDATE_INTERVAL_MS } from "../usePublicRevalidation";
import { createPublicProfileGatewayClient } from "../publicProfileGatewayClient";
import { usePublicPagedResource } from "../usePublicPagedResource";

let visibility: "visible" | "hidden" = "visible";
const setVisibility = (value: "visible" | "hidden") => {
  visibility = value;
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("usePublicRevalidation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  });
  afterEach(() => vi.useRealTimers());

  it("fires every interval while visible and not while hidden", () => {
    const run = vi.fn();
    renderHook(() => usePublicRevalidation(run, true));
    vi.advanceTimersByTime(PUBLIC_REVALIDATE_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(1);
    visibility = "hidden";
    vi.advanceTimersByTime(PUBLIC_REVALIDATE_INTERVAL_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("ignores a redundant focus event on an already focused page", () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const run = vi.fn();
    try {
      renderHook(() => usePublicRevalidation(run, true));
      window.dispatchEvent(new Event("focus"));
      expect(run).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
      expect(run).toHaveBeenCalledExactlyOnceWith("resume");
    } finally {
      focus.mockRestore();
    }
  });

  it("coalesces the same resume event even for a short visit away", () => {
    const run = vi.fn();
    renderHook(() => usePublicRevalidation(run, true));
    setVisibility("hidden");
    act(() => setVisibility("visible"));
    expect(run).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("coalesces focus after visibility even in separate tasks and still checks a rapid second visit", async () => {
    const run = vi.fn();
    renderHook(() => usePublicRevalidation(run, true));
    setVisibility("hidden");
    setVisibility("visible");
    await Promise.resolve();
    window.dispatchEvent(new Event("focus"));
    expect(run).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does nothing when inactive and cleans up on unmount", () => {
    const run = vi.fn();
    const { unmount } = renderHook(() => usePublicRevalidation(run, false));
    vi.advanceTimersByTime(PUBLIC_REVALIDATE_INTERVAL_MS * 2);
    expect(run).not.toHaveBeenCalled();
    const active = renderHook(() => usePublicRevalidation(run, true));
    active.unmount();
    unmount();
    vi.advanceTimersByTime(PUBLIC_REVALIDATE_INTERVAL_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("usePublicPagedResource revalidation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  });
  afterEach(() => vi.useRealTimers());

  const setup = (readFirst: () => Promise<unknown>) => renderHook(() => usePublicPagedResource({
    scope: "u\u0000apps", enabled: true, revalidate: true,
    readFirst, readNext: readFirst, readRows: (d) => d.rows, merge: (_p, n) => n,
  }));

  it.each(["changed", "missing", "failed"])("checks a multi-page display on the timer and removes it on a %s revision", async mode => {
    const page = (start: number, digest?: string) => Response.json({ rows: Array.from({ length: 12 }, (_, i) => start + i) },
      { headers: digest ? { "X-Explorers-Revision": digest.repeat(64) } : {} });
    const transport = vi.fn()
      .mockResolvedValueOnce(page(0, "a")).mockResolvedValueOnce(page(12, "a"))
      .mockResolvedValueOnce(page(0, "a")).mockResolvedValueOnce(page(24, "a"))
      .mockResolvedValueOnce(mode === "failed" ? new Response(null, { status: 503 }) : page(100, mode === "changed" ? "b" : undefined));
    const client = createPublicProfileGatewayClient("https://gateway.example", transport);
    const { result } = renderHook(() => usePublicPagedResource({
      scope: "alice/apps", enabled: true,
      readFirst: signal => client.category("alice", "apps", signal),
      readNext: (offset, signal) => client.categoryPage("alice", "apps", { cursor: "o" + offset }, signal),
      readRows: data => data.rows,
      merge: (prior, next) => prior === next ? next : { rows: [...prior.rows, ...next.rows] },
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(() => result.current.loadMore());
    const expanded = result.current.data;
    expect(expanded?.rows).toHaveLength(24);
    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    expect(transport).toHaveBeenCalledTimes(3);
    expect(result.current.data).toBe(expanded);
    await act(() => result.current.loadMore());
    expect(transport.mock.calls[3][0]).toContain("cursor=o24");
    expect(result.current.data?.rows).toHaveLength(36);
    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    if (mode === "failed") {
      expect(result.current.data).toBeUndefined();
      expect(result.current.error).toMatchObject({ status: 503 });
    } else {
      expect(result.current.data?.rows).toHaveLength(12);
      expect(result.current.data?.rows[0]).toBe(100);
    }
  });

  it.each(["focus", "popstate", "pageshow", "visibilitychange"])("rechecks on %s even during a stalled continuation", async event => {
    let release!: (page: unknown) => void;
    let deny!: (error: Error) => void;
    const readFirst = vi.fn()
      .mockResolvedValueOnce({ rows: Array(12).fill("old") })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }));
    const { result } = renderHook(() => usePublicPagedResource({
      scope: "alice/apps", enabled: true, revalidate: true, readFirst,
      readNext: () => new Promise(resolve => { release = resolve; }),
      readRows: data => data.rows, merge: (_previous, next) => next,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.hasMore).toBe(true);
    act(() => { void result.current.loadMore(); });
    act(() => {
      if (event === "visibilitychange") { setVisibility("hidden"); setVisibility("visible"); }
      else window.dispatchEvent(Object.assign(new Event(event), { persisted: true }));
    });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
    await act(async () => {
      deny(new Error("PUBLIC_PROFILE_503"));
      release({ rows: ["delayed"] });
    });
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toEqual(new Error("PUBLIC_PROFILE_503"));
  });

  it("clears rows before the browser takes its history snapshot and waits until return to fetch", async () => {
    const read = vi.fn().mockResolvedValueOnce({ rows: ["old"] }).mockResolvedValueOnce({ rows: ["fresh"] });
    const { result } = setup(read);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.data).toEqual({ rows: ["old"] });
    act(() => { window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })); });
    expect(result.current.data).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    expect(result.current.data).toEqual({ rows: ["fresh"] });
  });

  it("checks again even after the visitor has reached page two", async () => {
    const first = vi.fn().mockResolvedValueOnce({ rows: Array(12).fill("old") })
      .mockResolvedValueOnce({ rows: ["page two"] })
      .mockResolvedValueOnce({ rows: ["fresh"] });
    const { result } = setup(first);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.data).toEqual({ rows: ["page two"] });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(result.current.data).toEqual({ rows: ["fresh"] });
  });

  it("removes content on failed checks and preserves the correct retryable vs missing error", async () => {
    const reads = [
      async () => ({ rows: [1, 2] }),
      async () => { throw Object.assign(new Error("PUBLIC_PROFILE_429"), { status: 429 }); },
      async () => { throw new Error("PUBLIC_PROFILE_404"); },
    ];
    let i = 0;
    const { result } = setup(() => reads[Math.min(i++, reads.length - 1)]());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.data).toEqual({ rows: [1, 2] });

    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    expect(i).toBe(2);
    expect(result.current.data).toBeUndefined();
    expect((result.current.error as Error).message).toBe("PUBLIC_PROFILE_429");
    expect(result.current.loading).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(PUBLIC_REVALIDATE_INTERVAL_MS); });
    expect(i).toBe(3);
    expect(result.current.data).toBeUndefined();
    expect((result.current.error as Error).message).toBe("PUBLIC_PROFILE_404");
  });
});
