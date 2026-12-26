import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SharePanel } from "./SharePanel";
import { request } from "./shareEntry";

vi.mock("./shareEntry", () => ({ request: vi.fn() }));

const invitedTrip = { targetId: "trip-1", revision: 7, audience: "invited", published: true } as const;

it("scopes the Team controls to editor invitations and always sends the editor role", async () => {
  const invitations = [
    { id: "view-1", role: "viewer", email: "viewer@example.invalid", state: "accepted" },
    { id: "edit-1", role: "editor", email: "editor@example.invalid", state: "accepted" },
  ];
  vi.mocked(request).mockResolvedValue({ invitations });
  render(<SharePanel data={invitedTrip} reload={vi.fn()} subject="trip" editorOnly />);

  expect(screen.queryByLabelText("Audience")).toBeNull();
  expect(screen.queryByLabelText("Invitation role")).toBeNull();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Manage editor invitations" }));
  expect(await screen.findByText(/editor@example\.invalid/)).toBeVisible();
  expect(screen.queryByText(/viewer@example\.invalid/)).toBeNull();

  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "next@example.invalid" } });
  fireEvent.click(screen.getByRole("button", { name: "Invite editor" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("targets/trip-1/invitations", {
    expectedRevision: 7, email: "next@example.invalid", role: "editor",
  }));
  expect(await screen.findByRole("status")).toHaveTextContent("Invitation queued.");
});

it("exposes no editor invitation controls outside the invited audience", () => {
  vi.mocked(request).mockClear();
  render(<SharePanel data={{ ...invitedTrip, audience: "public" }} reload={vi.fn()} subject="trip" editorOnly />);
  expect(screen.queryByLabelText("Email address")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
