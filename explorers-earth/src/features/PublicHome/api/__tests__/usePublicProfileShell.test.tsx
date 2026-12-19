import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { PublicAccountIdentityProvider, usePublicAccountIdentity } from "../PublicAccountIdentityProvider";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { shell } = vi.hoisted(() => ({ shell: vi.fn() }));

vi.mock("../publicProfileGatewayClient", () => ({
  publicProfileGatewayClient: { shell },
}));

import { usePublicPagedResource } from "../usePublicPagedResource";
import { usePublicProfileShell } from "../usePublicProfileShell";
import { publishPublicProfileInvalidation } from "../publicProfileInvalidation";

describe("usePublicProfileShell", () => {
  beforeEach(() => shell.mockReset());

  it("checks the shell once on return before reloading a public category", async () => {
    let release!: (account: unknown) => void;
    shell.mockResolvedValueOnce({ username: "alice", display: "initial" })
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const rows = vi.fn().mockResolvedValueOnce({ rows: ["old"] }).mockResolvedValueOnce({ rows: ["fresh"] });
    function Page() {
      const profile = usePublicProfileShell("alice");
      const page = usePublicPagedResource({
        enabled: true, scope: "alice/apps", readFirst: rows, readNext: rows,
        readRows: data => data.rows, merge: (_prior, next) => next,
      });
      return <output>{String(profile.data?.display)} {String(page.data?.rows[0])}</output>;
    }
    function Gate() {
      return usePublicAccountIdentity().status === "ready" ? <Page /> : <span>Checking</span>;
    }
    render(<MemoryRouter initialEntries={["/alice/apps"]}><Routes>
      <Route path="/:username/*" element={<PublicAccountIdentityProvider><Gate /></PublicAccountIdentityProvider>} />
    </Routes></MemoryRouter>);
    await screen.findByText("initial old");
    expect(shell).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByText("Checking")).toBeInTheDocument();
    expect(rows).toHaveBeenCalledTimes(1);
    await act(async () => { release({ username: "alice", display: "renewed" }); });
    await screen.findByText("renewed fresh");
    expect(shell).toHaveBeenCalledTimes(2);
    expect(rows).toHaveBeenCalledTimes(2);
  });

  it("requires fresh profile eligibility on page navigation and Back within one username", async () => {
    let deny!: (error: Error) => void;
    shell.mockResolvedValueOnce({ username: "alice", display: "initial" })
      .mockResolvedValueOnce({ username: "alice", display: "fresh" })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }));
    function Identity() {
      const identity = usePublicAccountIdentity();
      const navigate = useNavigate();
      return <>
        <output>{identity.account?.display ?? identity.status}</output>
        <button onClick={() => navigate("/alice/apps")}>Apps</button>
        <button onClick={() => navigate(-1)}>Back</button>
      </>;
    }
    render(<MemoryRouter initialEntries={["/alice"]}><Routes>
      <Route path="/:username/*" element={<PublicAccountIdentityProvider><Identity /></PublicAccountIdentityProvider>} />
    </Routes></MemoryRouter>);
    await screen.findByText("initial");
    fireEvent.click(screen.getByText("Apps"));
    await screen.findByText("fresh");
    fireEvent.click(screen.getByText("Back"));
    expect(screen.getByRole("status")).toHaveTextContent("loading");
    await act(async () => { deny(new Error("PUBLIC_PROFILE_404")); });
    expect(screen.getByRole("status")).toHaveTextContent("terminal-error");
  });

  it("retains only navigation metadata during the route check and clears it on owner unpublish", async () => {
    shell.mockResolvedValueOnce({ username: "alice", Bio: "Previous bio", public_apps: "Yes" })
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new Error("PUBLIC_PROFILE_404"));
    const { result, rerender } = renderHook(({ path }) => usePublicProfileShell("alice", path), {
      initialProps: { path: "/alice" },
    });
    await waitFor(() => expect(result.current.data?.Bio).toBe("Previous bio"));
    rerender({ path: "/alice/apps" });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(result.current.pendingNavigation?.public_apps).toBe("Yes");
    expect(result.current.pendingNavigation).not.toHaveProperty("Bio");
    await act(async () => {
      publishPublicProfileInvalidation({
        eventId: "warm-shell-revoke", accountDocumentId: "account-alice", username: "alice",
        category: "public_apps", action: "unpublish",
      });
    });
    expect(result.current.pendingNavigation).toBeUndefined();
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toEqual(new Error("PUBLIC_PROFILE_404"));
  });

  it("loads the shell only from the public-profile gateway", async () => {
    shell.mockResolvedValueOnce({ Account_Name: "Alice" });
    const { result } = renderHook(() => usePublicProfileShell("tk2727"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(shell).toHaveBeenCalledWith("tk2727", expect.any(AbortSignal), false);
    expect(result.current.data).toEqual({ Account_Name: "Alice" });
  });

  it("bypasses cache only when an invalidation matches this public username", async () => {
    shell.mockResolvedValue({ Account_Name: "Alice" });
    renderHook(() => usePublicProfileShell("alice"));
    await waitFor(() => expect(shell).toHaveBeenCalledTimes(1));

    act(() => publishPublicProfileInvalidation({ accountDocumentId: "account-bob", username: "bob", category: "public_books", action: "pin", eventId: "other-profile" }));
    await Promise.resolve();
    expect(shell).toHaveBeenCalledTimes(1);

    act(() => publishPublicProfileInvalidation({ accountDocumentId: "account-alice", username: "Alice", category: "public_books", action: "pin", eventId: "matching-profile" }));
    await waitFor(() => expect(shell).toHaveBeenCalledTimes(2));
    expect(shell).toHaveBeenLastCalledWith("alice", expect.any(AbortSignal), true);
  });

  it("does not let an aborted older response overwrite matching invalidation data", async () => {
    let resolveOld!: (value: unknown) => void;
    shell.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ Account_Name: "Fresh" });
    const { result } = renderHook(() => usePublicProfileShell("alice"));
    await waitFor(() => expect(shell).toHaveBeenCalledTimes(1));

    act(() => publishPublicProfileInvalidation({ accountDocumentId: "account-alice", username: "alice", category: "public_books", action: "pin", eventId: "fresh-request" }));
    await waitFor(() => expect(shell).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.data).toEqual({ Account_Name: "Fresh" }));
    await act(async () => resolveOld({ Account_Name: "Stale" }));
    expect(result.current.data).toEqual({ Account_Name: "Fresh" });
  });

  it("does not expose the previous account while a different username is loading", async () => {
    let resolveBob!: (value: unknown) => void;
    shell.mockResolvedValueOnce({ username: "alice", Account_Name: "Alice" })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveBob = resolve; }));
    const { result, rerender } = renderHook(({ username }) => usePublicProfileShell(username), {
      initialProps: { username: "alice" },
    });
    await waitFor(() => expect(result.current.data).toMatchObject({ username: "alice" }));

    rerender({ username: "bob" });

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(shell).toHaveBeenLastCalledWith("bob", expect.any(AbortSignal), false));
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();
    await act(async () => resolveBob({ username: "bob", Account_Name: "Bob" }));
    await waitFor(() => expect(result.current.data).toMatchObject({ username: "bob" }));
  });
});
