import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import ShareModal from "../../../components/ShareModal";
import useAuthStore from "../../../store/store";
import ListPage from "../../shared/list/ListPage";
import ShareTab from "../../shared/list/ShareTab";
import { adapterFixture } from "../../shared/list/__tests__/adapterFixture";

const ownerId = "15756394-0aeb-4433-9083-fd88a545b25b";
const collectionId = "67a40a68-f917-4510-b9be-402351721414";
const targetId = "4566ea88-6ad4-474c-a743-e02d3197f138";
const connections = [
  { targetId: "18bfdd75-4109-4a94-841b-ab8463d24aac", revision: 3, title: "Private review", canChangeVisibility: true, canRemove: true },
  { targetId: "95141c3f-924a-48a4-81eb-81a0f60f829c", revision: 8, title: "Another list", canChangeVisibility: false, canRemove: true },
  { targetId: "3da74848-8127-447c-977c-d6a25362540b", revision: 2, title: "Only membership", canChangeVisibility: false, canRemove: false },
];
const preview = { collectionId, ownerId, targetId, revision: 7, audience: "private", published: false, publiclyVisible: false, connections };
const receipt = { targetId, revision: 8, audience: "public", published: true, publiclyVisible: true };
const url = "https://explorers.earth/sam/movies/favorites";
const readPath = `/api/explorers/v1/targets/collection/${collectionId}/access`;
const patchPath = `/api/explorers/v1/targets/${targetId}/access`;
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  const generation = useAuthStore.getState().beginVerification();
  useAuthStore.getState().acceptVerified(generation, {
    id: ownerId, userId: "login", username: "sam", email: "sam@example.invalid", onboardingStatus: "complete", revision: 1,
  });
  vi.stubGlobal("fetch", api.mockReset());
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await act(async () => useAuthStore.getState().logout()); });

function publish(status: "draft" | "public" = "draft") {
  const adapter = adapterFixture({ list: { ...adapterFixture().list!, id: collectionId, status } });
  render(<MemoryRouter><ListPage adapter={adapter} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Visibility/i }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: status === "draft" ? /Public/ : /Draft/ }));
  return adapter;
}

function ownerShare() {
  return render(<ShareModal isOpen onClose={vi.fn()} url={url} ownerCollection={{ id: collectionId, title: "Favorites" }} shareButtons={[]} />);
}

describe("owner publication review", () => {
  it("previews hidden connections before publishing and keeps each hidden by default", async () => {
    api.mockResolvedValueOnce(Response.json(preview)).mockResolvedValueOnce(Response.json(receipt));
    const adapter = publish();
    const dialog = await screen.findByRole("dialog", { name: "Review visibility" });
    expect(await within(dialog).findByText("Private review")).toBeVisible();
    expect(api).toHaveBeenCalledWith(readPath, expect.objectContaining({ credentials: "include", cache: "no-store" }));
    expect(api).toHaveBeenCalledTimes(1);
    const hidden = within(dialog).getAllByRole("radio", { name: "Keep hidden" });
    expect(hidden).toHaveLength(3);
    hidden.forEach(option => expect(option).toBeChecked());
    expect(within(dialog).getAllByRole("radio", { name: "Change visibility" })).toHaveLength(1);
    expect(within(dialog).getAllByRole("radio", { name: "Remove connection" })).toHaveLength(2);
    fireEvent.click(button("Publish"));
    await waitFor(() => expect(adapter.retry).toHaveBeenCalledOnce());
    expect(api).toHaveBeenCalledWith(patchPath, expect.objectContaining({ method: "PATCH", credentials: "include" }));
    const request = api.mock.calls[1][1];
    expect(JSON.parse(String(request.body))).toEqual({ expectedRevision: 7, audience: "public" });
    expect(new Headers(request.headers).get("Idempotency-Key")).toMatch(/^[a-f0-9-]{36}$/);
    expect(adapter.setStatus).not.toHaveBeenCalled();
  });

  it("sends only explicitly confirmed connection changes with their viewed revisions", async () => {
    api.mockResolvedValueOnce(Response.json(preview)).mockResolvedValueOnce(Response.json(receipt));
    const adapter = publish();
    fireEvent.click(await screen.findByRole("radio", { name: "Change visibility" }));
    expect(screen.getByText(/make this item public/)).toBeVisible();
    fireEvent.click(within(screen.getByRole("group", { name: "Another list" })).getByRole("radio", { name: "Remove connection" }));
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Publish"));
    await waitFor(() => expect(adapter.retry).toHaveBeenCalledOnce());
    expect(JSON.parse(String(api.mock.calls[1][1].body))).toEqual({
      expectedRevision: 7, audience: "public", connections: [
        { targetId: connections[0].targetId, expectedRevision: 3, action: "change-visibility" },
        { targetId: connections[1].targetId, expectedRevision: 8, action: "remove" },
      ],
    });
  });

  it("cancels without posting any changes, even with wider access selected", async () => {
    api.mockResolvedValueOnce(Response.json(preview));
    const adapter = publish();
    fireEvent.click(await screen.findByRole("radio", { name: "Change visibility" }));
    await act(async () => fireEvent.click(button("Cancel")));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(adapter.setStatus).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("discards widening choices after a conflict and requires a fresh confirmation", async () => {
    api.mockResolvedValueOnce(Response.json(preview))
      .mockResolvedValueOnce(Response.json({}, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ...preview, revision: 10 }))
      .mockResolvedValueOnce(Response.json({ ...receipt, revision: 11 }));
    const adapter = publish();
    fireEvent.click(await screen.findByRole("radio", { name: "Change visibility" }));
    fireEvent.click(button("Publish"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Access changed");
    expect(screen.queryByText("Private review")).toBeNull();
    fireEvent.click(button("Reload visibility"));
    expect(await screen.findByRole("radio", { name: "Change visibility" })).not.toBeChecked();
    expect(api).toHaveBeenCalledTimes(3);
    fireEvent.click(button("Publish"));
    await waitFor(() => expect(adapter.retry).toHaveBeenCalledOnce());
    expect(JSON.parse(String(api.mock.calls[3][1].body))).toEqual({ expectedRevision: 10, audience: "public" });
  });

  it("refreshes a published list hidden by its category or profile without claiming a public link", async () => {
    const info = vi.spyOn(toast, "info");
    const success = vi.spyOn(toast, "success");
    api.mockResolvedValueOnce(Response.json(preview))
      .mockResolvedValueOnce(Response.json({ ...receipt, publiclyVisible: false }));
    const adapter = publish();
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    await waitFor(() => expect(adapter.retry).toHaveBeenCalledOnce());
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/profile and category visibility/i));
    expect(success).not.toHaveBeenCalled();
    expect(adapter.setStatus).not.toHaveBeenCalled();
  });

  it("requires effective visibility on a publication receipt", async () => {
    api.mockResolvedValueOnce(Response.json(preview))
      .mockResolvedValueOnce(Response.json({ ...receipt, publiclyVisible: undefined }));
    const adapter = publish();
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("confirm the change");
    expect(adapter.setStatus).not.toHaveBeenCalled();
  });

  it("returns to private draft without changing connections", async () => {
    api.mockResolvedValueOnce(Response.json({ ...preview, ...receipt }))
      .mockResolvedValueOnce(Response.json({ ...receipt, audience: "private", revision: 9, published: false, publiclyVisible: false }));
    const adapter = publish("public");
    fireEvent.click(await screen.findByRole("button", { name: "Make private draft" }));
    await waitFor(() => expect(adapter.retry).toHaveBeenCalledOnce());
    expect(JSON.parse(String(api.mock.calls[1][1].body))).toEqual({ expectedRevision: 8, audience: "private", published: false });
  });

  it("keeps the old publish command only when the server explicitly disables access review", async () => {
    api.mockResolvedValueOnce(Response.json({ error: { code: "ACCESS_DISABLED" } }, { status: 404 }));
    const adapter = publish();
    await waitFor(() => expect(adapter.setStatus).toHaveBeenCalledExactlyOnceWith("public"));
    expect(api).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, { error: { code: "NOT_FOUND" } }], [503, {}], [200, { ...preview, ownerId: targetId }],
    [200, { ...preview, collectionId: targetId }], [200, { ...preview, connections: [connections[0], connections[0]] }],
    [200, { ...preview, publiclyVisible: undefined }],
  ] as const)("fails closed on HTTP %s or an invalid preview", async (status, body) => {
    api.mockResolvedValueOnce(Response.json(body, { status }));
    const adapter = publish();
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByText("Private review")).toBeNull();
    expect(adapter.setStatus).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1);
  });
});

describe("sharing an existing collection", () => {
  it("keeps restricted titles and access checks out of the public share dialog", () => {
    render(<ShareModal isOpen onClose={vi.fn()} url={url} shareButtons={[]} />);
    expect(screen.getByDisplayValue(url)).toBeVisible();
    expect(screen.queryByText("Private review")).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });

  it("hides link and QR while checking access and after losing public visibility", async () => {
    api.mockResolvedValueOnce(Response.json({ ...preview, audience: "invited" }));
    ownerShare();
    expect(screen.queryByDisplayValue(url)).toBeNull();
    expect(await screen.findByText(/no public link/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "QR" })).toBeNull();
    expect(screen.queryByText("Private review")).toBeNull();
  });

  it("withholds the link and QR when a public list is inaccessible to guests", async () => {
    api.mockResolvedValueOnce(Response.json({ ...preview, ...receipt, publiclyVisible: false, connections: [] }));
    ownerShare();
    expect(await screen.findByText(/profile and category visibility/i)).toBeVisible();
    expect(screen.queryByDisplayValue(url)).toBeNull();
    expect(screen.queryByRole("button", { name: "QR" })).toBeNull();
  });

  it("checks guest visibility even when the Share tab renders on its own", async () => {
    api.mockResolvedValueOnce(Response.json({ ...preview, ...receipt, publiclyVisible: false }));
    const adapter = adapterFixture({ list: { ...adapterFixture().list!, id: collectionId, status: "public" } });
    render(<ShareTab adapter={adapter} />);
    expect(await screen.findByText(/profile and category visibility/i)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.queryByTestId("list-qr-card")).toBeNull();
    expect(screen.queryByText("Private review")).toBeNull();
  });

  it("refreshes the public preview after removing a connection", async () => {
    api.mockResolvedValueOnce(Response.json({ ...preview, ...receipt }))
      .mockResolvedValueOnce(Response.json({ ...receipt, revision: 9 }))
      .mockResolvedValueOnce(Response.json({ ...preview, ...receipt, revision: 9, connections: [] }));
    ownerShare();
    expect(await screen.findByDisplayValue(url)).toBeVisible();
    fireEvent.click(screen.getAllByRole("radio", { name: "Remove connection" })[0]);
    expect(screen.queryByDisplayValue(url)).toBeNull();
    fireEvent.click(button("Save changes"));
    expect(await screen.findByDisplayValue(url)).toBeVisible();
    expect(screen.queryByText("Private review")).toBeNull();
    expect(api.mock.calls.map(([path]) => path)).toEqual([readPath, patchPath, readPath]);
  });

  it("drops delayed access data on logout", async () => {
    let finish!: (response: Response) => void;
    api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    ownerShare();
    act(() => useAuthStore.getState().logout());
    await act(async () => finish(Response.json({ ...preview, ...receipt })));
    expect(screen.queryByText("Private review")).toBeNull();
    expect(screen.queryByDisplayValue(url)).toBeNull();
  });
});
