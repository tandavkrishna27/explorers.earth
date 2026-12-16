import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CatalogPreview, CatalogSearch } from "./CatalogSearch";

const api = vi.fn();
const trail = {
  targetId: "81dd2710-58fb-47c6-a84e-a96685a13211", title: "Hampta Pass",
  revision: 4, family: "outdoor", artwork: "hampta-pass",
};
const page = (items: unknown[], nextCursor: string | null = null) =>
  Response.json({ items, nextCursor });
const enter = (value: string, name = "Experience title") =>
  fireEvent.change(screen.getByRole("searchbox", { name }), { target: { value } });
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => vi.stubGlobal("fetch", api.mockReset()));
afterEach(() => vi.unstubAllGlobals());

it("requests Host defaults and passes the selected target and observed revision", async () => {
  api.mockResolvedValueOnce(page([trail]));
  const onSelect = vi.fn();
  render(<CatalogSearch intent="host" onSelect={onSelect} onCreate={vi.fn()} />);
  enter("Hamta");
  await click(trail.title);
  expect(api).toHaveBeenCalledWith("/api/explorers/v1/experience-catalog?intent=host&q=Hamta",
    expect.objectContaining({ method: "GET", cache: "no-store" }));
  expect(onSelect).toHaveBeenCalledWith({ targetId: trail.targetId, expectedRevision: 4 }, trail);
});

it("keeps the exact title on Create new and requires an explicit provider choice", async () => {
  api.mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([
    { profileId: trail.targetId, name: "Maya", handle: "maya" },
    { profileId: "83cdc486-a9d3-45b2-9ff1-b106f228387d", name: "Maya", handle: "maya2" },
  ]));
  render(<CatalogPreview />);
  enter("Hills & Valleys");
  await screen.findByText("No matches found.");
  expect(api.mock.calls[0][0]).toBe("/api/explorers/v1/experience-catalog?intent=recommend&q=Hills+%26+Valleys");
  await click("Create new");
  expect(screen.getByLabelText("Selected title")).toHaveValue("Hills & Valleys");
  enter("Maya", "Provider name");
  await screen.findByText(/@maya2/);
  expect(api.mock.calls[1][0]).toBe("/api/explorers/v1/experience-catalog/providers?q=Maya");
  expect(screen.queryByLabelText("Selected provider")).toBeNull();
  await click("Maya @maya2");
  expect(screen.getByLabelText("Selected provider")).toHaveTextContent("@maya2");
});

it("drops late Recommend results when the user switches to Host", async () => {
  let finish!: (response: Response) => void;
  api.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(page([]));
  render(<CatalogPreview />);
  enter("Course");
  await waitFor(() => expect(api).toHaveBeenCalledOnce());
  await click("Host");
  finish(page([trail]));
  enter("Course");
  await screen.findByText("No matches found.");
  expect(screen.queryByText(trail.title)).toBeNull();
});

it("falls back to family artwork after an unavailable image and then the compass", async () => {
  api.mockResolvedValueOnce(page([{ ...trail, artwork: "media/" + trail.targetId, familyArtwork: "experience/outdoor" }]));
  render(<CatalogPreview />);
  enter("Hampta");
  const button = await screen.findByRole("button", { name: trail.title });
  const image = button.querySelector("img")!;
  expect(image.getAttribute("src")).toBe("/api/explorers/v1/media/" + trail.targetId + "/content?targetId=" + trail.targetId);
  fireEvent.error(image);
  expect(image.dataset.coverSource).toBe("family");
  fireEvent.error(image);
  expect(image.dataset.coverSource).toBe("generic");
});

it.each([["hampta-pass","catalog"],["experience/generic","generic"]])("respects reviewed fallback %s after failed media",async(fallbackArtwork,source)=>{
  api.mockResolvedValueOnce(page([{...trail, artwork:"media/"+trail.targetId, fallbackArtwork}]));
  render(<CatalogPreview />);
  enter("Hampta");
  const image=(await screen.findByRole("button",{name:trail.title})).querySelector("img")!;
  fireEvent.error(image);
  expect(image.dataset.coverSource).toBe(source);
  if(source==="catalog"){
    fireEvent.error(image);
    expect(image.dataset.coverSource).toBe("generic");
  }
});

it("keeps earlier results on a failed page and retries the same cursor", async () => {
  const targetId = "97759b59-58f8-45ca-8acb-648658cf939f";
  api.mockResolvedValueOnce(page([trail], trail.targetId))
    .mockResolvedValueOnce(Response.json({ items: [{ title: "Untrusted" }], nextCursor: null }))
    .mockResolvedValueOnce(page([{ ...trail, title: "Another trail", targetId }]));
  render(<CatalogPreview />);
  enter("Trail");
  await click("Show more");
  await screen.findByRole("alert");
  expect(screen.queryByText("Untrusted")).toBeNull();
  await click("Retry");
  await screen.findByText("Another trail");
  expect(screen.getByText(trail.title)).toBeVisible();
  expect(api.mock.calls[1][0]).toBe("/api/explorers/v1/experience-catalog?intent=recommend&q=Trail&cursor=" + trail.targetId);
  expect(api.mock.calls[2][0]).toBe(api.mock.calls[1][0]);
});

it("keeps a suggested site local and refuses embedded credentials", async () => {
  api.mockResolvedValueOnce(page([]));
  render(<CatalogPreview />);
  enter("New course");
  await screen.findByText("No matches found.");
  await click("Create new");
  fireEvent.click(screen.getByText("Suggest a missing provider"));
  fireEvent.change(screen.getByLabelText("Suggestion source"), { target: { value: "site" } });
  const input = screen.getByLabelText("Provider suggestion");
  fireEvent.change(input, { target: { value: "https://username@provider.invalid" } });
  expect(screen.getByRole("button", { name: "Use suggestion" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "https://provider.invalid" } });
  await click("Use suggestion");
  expect(screen.getByLabelText("Selected provider")).toHaveTextContent("Suggested only · https://provider.invalid");
  expect(api).toHaveBeenCalledOnce();
});
