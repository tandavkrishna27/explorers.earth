import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "../Phase1/shareEntry";
import type { TripSummary } from "./PublicTrip";
import TripLifecycleControls from "./TripLifecycleControls";

vi.mock("../Phase1/shareEntry", () => ({ request: vi.fn() }));

const outcome = {
  title: "Coastal Trip", targetId: "932f3941-38ce-4750-b4f3-0aba64ec7561", owner: true,
  revision: 4, accessRevision: 3, cancelled: true, canArchive: true,
} as TripSummary;

function show(summary: TripSummary = outcome) {
  const onSaved = vi.fn();
  const onConflict = vi.fn();
  render(<main><TripLifecycleControls summary={summary} onSaved={onSaved} onConflict={onConflict} /></main>);
  return { onSaved, onConflict };
}

describe("Trip lifecycle controls", () => {
  beforeEach(() => vi.resetAllMocks());

  it("only shows eligible actions and returns focus on Escape without writing", async () => {
    show();
    const archive = screen.getByRole("button", { name: "Archive Trip" });
    expect(screen.queryByRole("button", { name: "Restore Trip" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Trip permanently" })).not.toBeInTheDocument();
    archive.focus();
    fireEvent.click(archive);
    const dialog = screen.getByRole("dialog", { name: "Archive Trip" });
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(archive).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("reuses the scope, revisions and idempotency key after an ambiguous archive response", async () => {
    vi.mocked(request).mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({});
    const { onSaved, onConflict } = show();
    fireEvent.click(screen.getByRole("button", { name: "Archive Trip" }));
    const confirm = screen.getByRole("button", { name: "Confirm Archive Trip" });
    fireEvent.click(confirm);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t update this Trip.");
    fireEvent.click(confirm);
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith("archive"));
    expect(onConflict).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(2);
    expect(vi.mocked(request).mock.calls[0]).toEqual([
      "trips/targets/" + outcome.targetId + "/lifecycle",
      { action: "archive", confirm: true, expectedRevision: 4, expectedAccessRevision: 3 },
      undefined, "POST", expect.any(String),
    ]);
    expect(vi.mocked(request).mock.calls[1]).toEqual(vi.mocked(request).mock.calls[0]);
  });

  it("refreshes on a stale restore without automatically trying again", async () => {
    vi.mocked(request).mockRejectedValueOnce({ status: 409 });
    const { onSaved, onConflict } = show({ ...outcome, archived: true, canArchive: false, canRestore: true });
    fireEvent.click(screen.getByRole("button", { name: "Restore Trip" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Restore Trip" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The Trip changed");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onConflict).toHaveBeenCalledOnce();
    expect(onSaved).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
  });

  it("requires exact case and spelling before a permanent delete writes", async () => {
    vi.mocked(request).mockResolvedValueOnce({});
    const { onSaved } = show({ ...outcome, canDelete: true });
    fireEvent.click(screen.getByRole("button", { name: "Delete Trip permanently" }));
    const input = screen.getByRole("textbox", { name: "Type the Trip title exactly" });
    const confirm = screen.getByRole("button", { name: "Confirm Delete Trip permanently" });
    fireEvent.change(input, { target: { value: "coastal trip" } });
    expect(confirm).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Coastal Trip" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith("delete"));
    expect(request).toHaveBeenCalledExactlyOnceWith("trips/targets/" + outcome.targetId + "/lifecycle", {
      action: "delete", confirmation: "Coastal Trip", confirm: true, expectedRevision: 4, expectedAccessRevision: 3,
    }, undefined, "POST", expect.any(String));
  });

  it("never offers an action to a non-owner", () => {
    show({ ...outcome, owner: false, canDelete: true });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
