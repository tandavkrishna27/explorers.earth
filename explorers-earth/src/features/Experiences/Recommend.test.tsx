import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ExperiencesPage } from "./ExperiencesPage";

const api = vi.fn();
const id = "81dd2710-58fb-47c6-a84e-a96685a13211";
const list = { id, title: "Walks", revision: 3 };
const data = { lists: [list], items: [], places: [] };
const saved = { listId: id, targetId: id, recommendationId: id, revision: 4 };
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => vi.stubGlobal("fetch", api.mockReset().mockResolvedValueOnce(Response.json(data))));
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("creates a private list and a missing experience, retaining the draft and key after a timeout", async () => {
  history.replaceState(null, "", "/recommendations?listId=invalid");
  api.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ ...data, items: [{ ...saved, title: "Hill walk", note: "Go early" }] }));
  render(<ExperiencesPage />);
  await screen.findByLabelText("Experience title");
  change("Experience title", "Hill walk");
  await click("Create new");
  change("Family", "outdoor");
  change("New private list name", "Weekends");
  change("Note", "Go early");
  await click("Save recommendation");
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Note")).toHaveValue("Go early");
  expect(screen.getByLabelText("Note")).toBeDisabled();
  expect(screen.queryByText("Refresh lists")).toBeNull();
  await click("Save recommendation");
  await screen.findByText("Recommendation saved");
  await screen.findByText("Hill walk");
  const first = api.mock.calls[1][1];
  expect(JSON.parse(first.body)).toEqual({
    subject: { title: "Hill walk", family: "outdoor" }, list: { title: "Weekends" }, note: "Go early",
  });
  expect(api.mock.calls[2][1].headers["Idempotency-Key"]).toEqual(first.headers["Idempotency-Key"]);
});

it("keeps the catalog immutable and submits only the exact selection and owned list", async () => {
  history.replaceState(null, "", "/recommendations?listId=" + id);
  api.mockResolvedValueOnce(Response.json({ items: [{
    targetId: id, title: "Hill walk", family: "outdoor", revision: 2, defaults: { summary: "Sunrise" },
  }], nextCursor: null })).mockResolvedValueOnce(new Response(null, { status: 409 }));
  render(<ExperiencesPage />);
  await screen.findByLabelText("Experience title");
  change("Experience title", "Hill");
  await click("Hill walk");
  expect(screen.getByLabelText("Selected title")).toHaveAttribute("readonly");
  expect(screen.queryByLabelText("Family")).toBeNull();
  expect(screen.queryByText(/host|registration|price|schedule/i)).toBeNull();
  await click("Save recommendation");
  await screen.findByRole("alert");
  expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({
    subject: { targetId: id, expectedRevision: 2 }, list: { listId: id, expectedRevision: 3 },
  });
  expect(screen.getByLabelText("Selected title")).toHaveValue("Hill walk");
});

it("keeps uploaded photos through a partial failure and attaches tips only to the recommendation", async () => {
  const second = "83cdc486-a9d3-45b2-9ff1-b106f228387d";
  api.mockResolvedValueOnce(Response.json({ media: { id } })).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ media: { id: second } }))
    .mockResolvedValueOnce(Response.json(saved)).mockResolvedValueOnce(Response.json(data));
  render(<ExperiencesPage />);
  await screen.findByLabelText("Experience title");
  change("Experience title", "Walk");
  await click("Create new");
  change("Family", "outdoor");
  change("Experiences list", id);
  change("Steps", "Start\n\nFinish");
  change("Post or reel", "https://example.com/post");
  fireEvent.click(screen.getByLabelText("Self-guided"));
  fireEvent.click(screen.getByText("Suggest a missing provider"));
  change("Provider suggestion", "River tours");
  await click("Use suggestion");
  const files = ["a", "b"].map(name => new File(["image"], name + ".jpg", { type: "image/jpeg" }));
  fireEvent.change(screen.getByLabelText("Photos"), { target: { files } });
  await click("Save recommendation");
  await screen.findByRole("alert");
  expect(api).toHaveBeenCalledTimes(3);
  await click("Save recommendation");
  await screen.findByText("Recommendation saved");
  expect(api.mock.calls[1][1].headers["X-Media-Purpose"]).toBe("recommendation");
  expect(api.mock.calls[3][1].body).toBe(files[1]);
  expect(JSON.parse(api.mock.calls[4][1].body)).toEqual({
    subject: { title: "Walk", family: "outdoor", plan: { steps: ["Start", "Finish"] } },
    list: { listId: id, expectedRevision: 3 }, mediaIds: [id, second], selfGuided: true,
    sourceUrl: "https://example.com/post", provider: { kind: "manual", value: "River tours" },
  });
});

it("lets the author review changes after a conflict without losing the tip or silently switching lists", async () => {
  history.replaceState(null, "", "/recommendations?listId=" + id);
  api.mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...data, lists: [] }))
    .mockResolvedValueOnce(Response.json({ ...data, lists: [{ ...list, revision: 9 }] }))
    .mockResolvedValueOnce(Response.json(saved)).mockResolvedValueOnce(Response.json(data));
  render(<ExperiencesPage />);
  await screen.findByLabelText("Experience title");
  change("Experience title", "Trail");
  await click("Create new");
  change("Family", "outdoor");
  change("Note", "Bring boots");
  await click("Save recommendation");
  await click("Refresh lists");
  await screen.findByText(/no longer available/);
  expect(screen.getByRole("button", { name: "Save recommendation" })).toBeDisabled();
  await click("Refresh lists");
  await screen.findByRole("option", { name: "Walks" });
  await click("Change experience");
  change("Experience title", "Other trail");
  await click("Create new");
  expect(screen.getByLabelText("Note")).toHaveValue("Bring boots");
  await click("Save recommendation");
  await screen.findByText("Recommendation saved");
  expect(JSON.parse(api.mock.calls[4][1].body)).toMatchObject({
    subject: { title: "Other trail" }, list: { listId: id, expectedRevision: 9 }, note: "Bring boots",
  });
});
