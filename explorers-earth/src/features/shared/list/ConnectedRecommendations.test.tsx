import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { request } from "../../Phase1/shareEntry";
import { useConnections, ListConnections } from "./ConnectedRecommendations";

let account = "mine";
vi.mock("../../../store/store", () => ({ default: () => account }));
vi.mock("../../Phase1/shareEntry", () => ({ request: vi.fn() }));
beforeEach(() => { account = "mine"; vi.stubEnv("VITE_PHASE1_CONNECTIONS", "true"); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
function Parent({ place = true }) {
  const { panel, patch } = useConnections("draft", undefined, place);
  return <><input aria-label="Parent title" />{panel}<output>{JSON.stringify(patch)}</output></>;
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("Connected recommendations", () => {
  const saved = { targetId: "parent", dishes: [], reverse: [], edges: [] };
  function reference() {
    click("New reference");
    change("Reference title", "Draft");
    click("Add reference");
  }

  it("limits list choices only for the list editor", async () => {
    vi.mocked(request).mockResolvedValueOnce(saved).mockResolvedValue({ items: [] });
    render(<ListConnections collectionId="parent" />);
    change("Find an item or list", "Plans");
    await waitFor(() => expect(request).toHaveBeenCalledWith("connections/search?q=Plans&source=list"));
  });

  it("distinguishes saved tips by author and exact list before unlinking", async () => {
    vi.mocked(request).mockResolvedValueOnce({ ...saved, edges: [
      { id: "a", title: "Tea", author: "Alex", collectionTitle: "Cafe" },
      { id: "b", title: "Tea", author: "Jo", collectionTitle: "Travel" },
    ] }).mockResolvedValue(saved);
    render(<ListConnections collectionId="parent" />);
    await screen.findByText("Tea · Alex · Cafe");
    click("Unlink Tea · Jo · Travel");
    await waitFor(() => expect(request).toHaveBeenCalledWith("connections/b", {}, undefined, "DELETE"));
  });

  it("reuses the list save key after a lost response", async () => {
    vi.mocked(request).mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(saved);
    render(<ListConnections collectionId="parent" />);
    reference();
    await waitFor(() => expect(screen.getByText("Save connections")).toBeEnabled());
    click("Save connections");
    await screen.findByRole("alert");
    click("Save connections");
    await waitFor(() => expect(screen.queryByText("Save connections")).toBeNull());
    const [, first, second] = vi.mocked(request).mock.calls;
    expect(first[4]).toEqual(expect.any(String));
    expect(second).toEqual(first);
  });

  it.each(["account", "list"])("discards the draft when the %s changes", async scope => {
    vi.mocked(request).mockResolvedValue(saved);
    const { rerender } = render(<ListConnections collectionId="parent" />);
    reference();
    if (scope === "account") account = "another";
    await act(async () => rerender(<ListConnections collectionId={scope === "list" ? "other" : "parent"} />));
    expect(screen.queryByText("Draft")).toBeNull();
  });
  it("keeps dishes and neutral references local and preserves the parent on cancel", () => {
    render(<Parent />);
    change("Parent title", "Bali café");
    for (const label of ["Tea", "Rice"]) {
      change("Dish name", label);
      click("Add dish");
    }
    click("New reference");
    change("Reference title", "Skip");
    click("Cancel reference");
    click("New reference");
    change("Reference type", "book");
    change("Reference title", "Bali");
    click("Add reference");
    expect(screen.getByLabelText("Parent title")).toHaveValue("Bali café");
    expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual({
      connections: { dishes: [{ label: "Tea" }, { label: "Rice" }], links: [{ create: { kind: "book", title: "Bali" } }] },
    });
    click("Unlink Bali");
    expect(screen.queryByText("Bali")).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("retains a specific authored path and warns before publishing", async () => {
    vi.mocked(request).mockResolvedValue({ items: [{ title: "Bali", targetId: "tip", collectionId: "list", author: "Alex", kind: "book" }] });
    render(<Parent place={false} />);
    expect(screen.queryByLabelText("Dish name")).toBeNull();
    change("Find an item or list", "Bali");
    fireEvent.click(await screen.findByRole("button", { name: /Bali.*Alex/ }));
    expect(screen.getByText(/restricted/i)).toBeVisible();
    expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual({ connections: { links: [{ targetId: "tip", collectionId: "list" }] } });
    expect(request).toHaveBeenCalledOnce();
  });
  it("offers previews only for owned targets and keeps reverse links read-only", async () => {
    vi.mocked(request).mockResolvedValue({ targetId: "parent", dishes: [],
      edges: [{ id: "a", title: "Other", authorId: "someone" }],
      reverse: [{ id: "b", title: "Mine", targetId: "source", authorId: "mine" }] });
    render(<ListConnections collectionId="parent" />);
    fireEvent.click(await screen.findByRole("button", { name: "Linked from Mine" }));
    await screen.findByText("Close preview");
    expect(screen.queryByText("Explore")).toBeNull();
    expect(screen.queryByRole("button", { name: "Unlink Mine" })).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith("targets/source/connections");
  });
  it("reads a single hop, unlinks the edge only, and hides unavailable titles", async () => {
    vi.mocked(request).mockResolvedValueOnce({ targetId: "list", edges: [{ id: "edge", title: "Tea" }], reverse: [], dishes: [], hidden: true })
      .mockResolvedValueOnce({}).mockResolvedValue({ targetId: "list", edges: [], reverse: [], dishes: [] });
    render(<ListConnections collectionId="parent" />);
    fireEvent.click(await screen.findByRole("button", { name: "Unlink Tea" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("connections/edge", {}, undefined, "DELETE"));
    await waitFor(() => expect(screen.queryByText("Tea")).toBeNull());
  });
});
