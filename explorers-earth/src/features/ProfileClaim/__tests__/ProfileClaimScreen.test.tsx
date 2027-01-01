import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ProfileClaimScreen from "../ProfileClaimScreen";

const target = {
  displayName: "Field & Forest Studio",
  username: "field-and-forest",
  photoUrl: "/media/studio.jpg",
  expectedInstagramHandle: "@field.forest",
};

const matched = { kind: "signedIn", connectedInstagramHandle: "Field.Forest" } as const;

function callbacks() {
  return {
    onSignIn: vi.fn(),
    onConnectInstagram: vi.fn(),
    onConfirm: vi.fn<(signal: AbortSignal) => Promise<void>>().mockResolvedValue(undefined),
    onRequestHelp: vi.fn(),
    onSuccess: vi.fn(),
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("Profile claim screen", () => {
  it("shows the seeded identity and starts sign-in or signup only after an explicit action", async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    const view = render(<ProfileClaimScreen target={target} state={{ kind: "signedOut" }} {...actions} />);

    expect(screen.getByRole("heading", { name: "Claim profile" })).toBeInTheDocument();
    expect(screen.getByText("Field & Forest Studio")).toBeInTheDocument();
    expect(screen.getByText("Explorers @field-and-forest")).toBeInTheDocument();
    expect(screen.getByText("Expected Instagram @field.forest")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Profile photo of Field & Forest Studio" })).toHaveAttribute("src", "/media/studio.jpg");
    expect(actions.onSignIn).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Connect Instagram" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign in or create an account" }));
    expect(actions.onSignIn).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(actions.onConnectInstagram).not.toHaveBeenCalled();

    view.rerender(<ProfileClaimScreen target={target} state={{ kind: "signedIn", connectedInstagramHandle: null }} {...actions} />);
    await user.click(screen.getByRole("button", { name: "Connect Instagram" }));
    expect(actions.onConnectInstagram).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(actions.onConfirm).not.toHaveBeenCalled();
  });

  it("offers only another Instagram connection and explicit help for a near match", async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<ProfileClaimScreen target={target} state={{ kind: "signedIn", connectedInstagramHandle: "field.forest.studio" }} {...actions} />);

    expect(screen.getByRole("status")).toHaveTextContent("Connected Instagram @field.forest.studio");
    expect(screen.getByRole("status")).toHaveTextContent(/doesn’t match/);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(actions.onRequestHelp).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Connect another Instagram account" }));
    expect(actions.onConnectInstagram).toHaveBeenCalledTimes(1);
    expect(actions.onRequestHelp).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Request help" }));
    expect(actions.onRequestHelp).toHaveBeenCalledTimes(1);
    expect(actions.onConfirm).not.toHaveBeenCalled();
    expect(actions.onSuccess).not.toHaveBeenCalled();
  });

  it("shows the verified handle, waits for confirmation and prevents replay during completion", async () => {
    const user = userEvent.setup();
    const claim = deferred();
    const actions = { ...callbacks(), onConfirm: vi.fn(() => claim.promise) };
    render(<ProfileClaimScreen target={target} state={matched} {...actions} />);

    expect(screen.getByRole("status")).toHaveTextContent("Connected Instagram @Field.Forest");
    expect(actions.onConfirm).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Confirm claim" });
    const help = screen.getByRole("button", { name: "Request help" });
    confirm.focus();
    await user.keyboard("{Enter}{Enter}");
    await user.click(help);
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(help).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Confirming your claim");
    expect(actions.onConfirm).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(actions.onRequestHelp).not.toHaveBeenCalled();
    expect(actions.onSuccess).not.toHaveBeenCalled();

    await act(async () => claim.resolve());
    expect(actions.onSuccess).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Profile claimed.");
    expect(screen.queryByRole("button", { name: "Confirm claim" })).not.toBeInTheDocument();
  });

  it("exposes recoverable action errors without opening help or advancing automatically", async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    actions.onConfirm.mockRejectedValueOnce(new Error("private service detail"));
    actions.onRequestHelp.mockRejectedValueOnce(new Error("private support detail"));
    render(<ProfileClaimScreen target={target} state={matched} {...actions} />);

    const confirm = screen.getByRole("button", { name: "Confirm claim" });
    await user.click(confirm);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm your claim.");
    expect(screen.queryByText("private service detail")).not.toBeInTheDocument();
    expect(confirm).toHaveAttribute("aria-disabled", "false");
    expect(actions.onRequestHelp).not.toHaveBeenCalled();
    expect(actions.onSuccess).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Request help" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not open claim help.");
    expect(actions.onRequestHelp).toHaveBeenCalledTimes(1);
    expect(actions.onConfirm).toHaveBeenCalledTimes(1);
    await user.click(confirm);
    expect(actions.onSuccess).toHaveBeenCalledTimes(1);
  });

  it("offers only help when the expected handle is missing, even with a verified connection", () => {
    const actions = callbacks();
    render(<ProfileClaimScreen target={{ ...target, expectedInstagramHandle: null }} state={matched} {...actions} />);

    expect(screen.getByRole("status")).toHaveTextContent("missing an Instagram handle");
    expect(screen.getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Request help" })]);
    expect(actions.onRequestHelp).not.toHaveBeenCalled();
  });

  it("lets an existing owner explicitly ask for help without offering another profile", async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<ProfileClaimScreen target={target} state={{ kind: "blocked", reason: "existingProfile" }} {...actions} />);

    expect(screen.getByRole("status")).toHaveTextContent("You already manage an Explorers profile.");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Request help" }));
    expect(actions.onRequestHelp).toHaveBeenCalledTimes(1);
    expect(actions.onConfirm).not.toHaveBeenCalled();
  });

  it("aborts a pending action and suppresses workspace navigation after unmount", async () => {
    const user = userEvent.setup();
    const claim = deferred();
    const onConfirm = vi.fn<(signal: AbortSignal) => Promise<void>>(() => claim.promise);
    const actions = { ...callbacks(), onConfirm };
    const view = render(<ProfileClaimScreen target={target} state={matched} {...actions} />);

    await user.click(screen.getByRole("button", { name: "Confirm claim" }));
    const [[signal]] = onConfirm.mock.calls;
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => claim.resolve());
    expect(actions.onSuccess).not.toHaveBeenCalled();
  });
});
