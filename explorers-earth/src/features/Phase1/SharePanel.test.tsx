import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SharePanel } from "./SharePanel";
import { request } from "./shareEntry";

vi.mock("./shareEntry", () => ({ request: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }) }));
beforeEach(() => { vi.mocked(request).mockReset(); });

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

it.each(["guide", "trip"] as const)("changes %s audience only from the confirmation dialog", async subject => {
  const reload = vi.fn();
  const title = subject === "guide" ? "Guide" : "Trip";
  const data = { ...invitedTrip, audience: "private", published: false } as const;
  vi.mocked(request).mockResolvedValue({});
  render(<SharePanel data={data} reload={reload} subject={subject} allowPublic={subject === "trip"} />);
  const trigger = screen.getByRole("button", { name: `Publish ${title}` });
  fireEvent.click(trigger);

  const dialog = () => within(screen.getByRole("dialog", { name: `${title} visibility` }));
  const audience = () => dialog().getByRole("combobox", { name: "Audience" });
  expect(audience()).toHaveFocus();
  expect(dialog().queryByRole("option", { name: "Public" }) !== null).toBe(subject === "trip");
  fireEvent.change(audience(), { target: { value: "link" } });
  expect(dialog().getByText(/revokes existing links, pending invitations and access grants/)).toBeVisible();
  fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
  expect(trigger).toHaveFocus();
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(trigger);
  expect(audience()).toHaveValue("private");
  fireEvent.change(audience(), { target: { value: "invited" } });
  fireEvent.click(dialog().getByRole("checkbox", { name: "Keep as a draft for editors only" }));
  fireEvent.click(dialog().getByRole("button", { name: "Save visibility" }));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledExactlyOnceWith("targets/trip-1/access", {
    expectedRevision: 7, audience: "invited", published: false,
  }, undefined, "PATCH");
});

it("keeps the revision and choice scoped inside the dialog when a visibility save fails", async () => {
  const reload = vi.fn();
  vi.mocked(request).mockRejectedValue(new Error("Stale"));
  render(<SharePanel data={invitedTrip} reload={reload} subject="trip" allowPublic />);
  fireEvent.click(screen.getByRole("button", { name: "Change visibility" }));
  const dialog = within(screen.getByRole("dialog", { name: "Trip visibility" }));
  fireEvent.change(dialog.getByRole("combobox", { name: "Audience" }), { target: { value: "public" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save visibility" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Couldn’t confirm this action.");
  expect(dialog.getByRole("combobox", { name: "Audience" })).toHaveValue("public");
  expect(screen.getByText("Invited people", { selector: "span" })).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Reload access" }));
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("publishes an invited editor draft without changing its audience", async () => {
  const reload = vi.fn();
  vi.mocked(request).mockResolvedValue({});
  render(<SharePanel data={{ ...invitedTrip, published: false }} reload={reload} subject="guide" />);
  fireEvent.click(screen.getByRole("button", { name: "Change visibility" }));
  const dialog = within(screen.getByRole("dialog", { name: "Guide visibility" }));
  const keepDraft = dialog.getByRole("checkbox", { name: "Keep as a draft for editors only" });
  expect(keepDraft).toBeChecked();
  expect(dialog.getByRole("button", { name: "Save visibility" })).toBeDisabled();
  fireEvent.click(keepDraft);
  fireEvent.click(dialog.getByRole("button", { name: "Save visibility" }));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledExactlyOnceWith("targets/trip-1/access", {
    expectedRevision: 7, audience: "invited", published: true,
  }, undefined, "PATCH");
});

it("guards a pending audience save against a second write or dismissal", async () => {
  const reload = vi.fn();
  let complete = () => {};
  vi.mocked(request).mockReturnValue(new Promise(resolve => { complete = () => resolve({}); }));
  render(<SharePanel data={invitedTrip} reload={reload} subject="trip" allowPublic />);
  fireEvent.click(screen.getByRole("button", { name: "Change visibility" }));
  const panel = screen.getByRole("dialog", { name: "Trip visibility" });
  const dialog = within(panel);
  fireEvent.change(dialog.getByRole("combobox", { name: "Audience" }), { target: { value: "public" } });
  const save = dialog.getByRole("button", { name: "Save visibility" });
  fireEvent.click(save);
  expect(save).toBeDisabled();
  expect(dialog.getByRole("button", { name: "Close dialog" })).toBeDisabled();
  fireEvent.click(save);
  fireEvent.keyDown(panel, { key: "Escape" });
  expect(request).toHaveBeenCalledOnce();
  expect(panel).toBeVisible();
  await act(async () => complete());
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});
