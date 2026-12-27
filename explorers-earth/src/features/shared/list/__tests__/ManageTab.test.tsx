import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (_k: string, d: string, o?: Record<string, string>) => d.replace(/{{(\w+)}}/g, (_m, k) => o?.[k] ?? "") }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const manageLinked = vi.hoisted(() => vi.fn((_props: { collectionId: string; rolesEnabled?: boolean }) => null));
vi.mock("../OwnerListLinks", () => ({ ManageLinkedLists: manageLinked }));
import ManageTab from "../ManageTab";
import { adapterFixture } from "./adapterFixture";

const renderTab = (over = {}) => { const adapter = adapterFixture(over); render(<MemoryRouter><ManageTab adapter={adapter} /></MemoryRouter>); return adapter; };
const renderGuide = () => {
  const adapter = adapterFixture({ category: "guides" });
  render(<MemoryRouter><ManageTab adapter={adapter} guideLifecycle /></MemoryRouter>);
  return adapter;
};

describe("ManageTab", () => {
  it("prefills name and URL once the list arrives after first render, with no URL error until edited (UAT C)", () => {
    const loading = adapterFixture({ list: null });
    const loaded = adapterFixture();
    const { rerender } = render(<MemoryRouter><ManageTab adapter={loading} /></MemoryRouter>);
    rerender(<MemoryRouter><ManageTab adapter={loaded} /></MemoryRouter>);
    expect(screen.getByLabelText("List name")).toHaveValue(loaded.list!.title);
    expect(screen.getByLabelText("List URL")).toHaveValue(loaded.list!.slug);
    expect(screen.getByLabelText("List URL")).toHaveAttribute("aria-invalid", "false");
  });

  it("labels the name field Guide name for a guide", () => {
    renderTab({ category: "guides" });
    expect(screen.getByLabelText("Guide name")).toBeInTheDocument();
  });

  it("mounts Linked lists with roles for a guide only (LNK-08)", () => {
    renderTab({ category: "guides" });
    expect(manageLinked.mock.lastCall?.[0]).toMatchObject({ collectionId: "list_1", rolesEnabled: true });
    renderTab({ category: "movies" });
    expect(manageLinked.mock.lastCall?.[0]).toMatchObject({ rolesEnabled: false });
  });

  it("saves name and description on Save details", async () => {
    const a = renderTab();
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Cosy movies" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(a.rename).toHaveBeenCalledWith({ title: "Cosy movies", description: null }));
  });

  it("slug change warns that the old link keeps working, validates, and saves", async () => {
    const a = renderTab();
    const input = screen.getByLabelText("List URL");
    fireEvent.change(input, { target: { value: "Bad Slug" } });
    expect(screen.getByText("Use lowercase letters, numbers and dashes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save URL" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "cosy-movies" } });
    expect(screen.getByText("Old links and printed QR codes keep working.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save URL" }));
    await waitFor(() => expect(a.rename).toHaveBeenCalledWith({ slug: "cosy-movies" }));
  });

  it("has no Published toggle and no per-item publish (LP-04, LP-05)", () => {
    renderTab();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Published/)).toBeNull();
  });

  it("Archive explains it frees the URL and can be restored", async () => {
    const a = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Archive list" }));
    expect(screen.getByText("Archived lists are hidden and free their URL. Restore them from Archived on the category page.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(a.archive).toHaveBeenCalled());
  });

  it("Guide Manage archive requires confirmation and Cancel performs no lifecycle write", async () => {
    const a = renderGuide();
    const trigger = screen.getByRole("button", { name: "Archive Guide" });
    fireEvent.click(trigger);
    const dialog = () => within(screen.getByRole("dialog", { name: "Archive Guide?" }));
    const cancel = dialog().getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    expect(a.archive).not.toHaveBeenCalled();
    fireEvent.click(cancel);
    expect(a.archive).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(dialog().getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(a.archive).toHaveBeenCalledTimes(1));
  });

  it("Guide Manage delete stays disabled until the exact title is confirmed and Cancel writes nothing", async () => {
    const a = renderGuide();
    const trigger = screen.getByRole("button", { name: "Delete permanently" });
    fireEvent.click(trigger);
    const dialog = () => within(screen.getByRole("dialog", { name: "Delete Guide permanently?" }));
    const confirmation = () => dialog().getByLabelText('Type "Comfort movies" to confirm');
    expect(confirmation()).toHaveFocus();
    fireEvent.change(confirmation(), { target: { value: "comfort movies" } });
    expect(dialog().getByRole("button", { name: "Delete forever" })).toBeDisabled();
    fireEvent.keyDown(confirmation(), { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(a.purge).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(confirmation()).toHaveValue("");
    fireEvent.change(confirmation(), { target: { value: "Comfort movies" } });
    fireEvent.click(dialog().getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(a.purge).toHaveBeenCalledTimes(1));
  });

  it("Guide Manage keeps a failed deletion in its dialog and leaves the Guide visible on cancel", async () => {
    const a = renderGuide();
    a.purge.mockRejectedValueOnce(new Error("Stale Guide revision"));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const dialog = within(screen.getByRole("dialog", { name: "Delete Guide permanently?" }));
    fireEvent.change(dialog.getByLabelText('Type "Comfort movies" to confirm'), { target: { value: "Comfort movies" } });
    fireEvent.click(dialog.getByRole("button", { name: "Delete forever" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Stale Guide revision");
    expect(dialog.getByRole("button", { name: "Delete forever" })).toBeEnabled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Manage Guide" })).toBeVisible();
    expect(a.purge).toHaveBeenCalledOnce();
  });

  it("Delete needs an in-page confirm by typing the list name", async () => {
    const a = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const confirm = screen.getByRole("button", { name: "Delete forever" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type "Comfort movies" to confirm'), { target: { value: "Comfort movies" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(a.purge).toHaveBeenCalled());
  });

  it("a failed delete shows the server's message and keeps the page", async () => {
    const a = renderTab();
    a.purge.mockRejectedValue(Object.assign(new Error("Stale list revision"), { status: 409 }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    fireEvent.change(screen.getByLabelText('Type "Comfort movies" to confirm'), { target: { value: "Comfort movies" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Stale list revision");
    expect(screen.getByLabelText("List name")).toBeInTheDocument();
  });

  it("renders nothing without a list", () => {
    const { container } = render(<MemoryRouter><ManageTab adapter={adapterFixture({ list: null })} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });
});
