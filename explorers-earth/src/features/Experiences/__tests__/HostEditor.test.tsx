import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ExperiencesPage } from "../ExperiencesPage";

const id = "81dd2710-58fb-47c6-a84e-a96685a13211";
const collectionId = "0b6c6806-404a-4fb7-bd3e-cc5647962371";
const save = vi.fn();
beforeEach(() => {
  vi.stubEnv("VITE_PHASE1_HOST", "true");
  save.mockReset().mockResolvedValue({ offeringId: id, targetId: id, revision: 1 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
    if (options.body) return Response.json(await save(options));
    if (url.includes("connections/search")) return Response.json({ items: [{ kind: "product", targetId: id, collectionId, title: "Footwear" }] });
    if (url.includes("experience-catalog")) return Response.json({ items: [
      { targetId: id, revision: 2, title: "Hill walk", family: "outdoor", defaults: { summary: "Sunrise" } },
    ], nextCursor: null });
    return Response.json({ items: [], lists: [], places: [{ id, title: "Moon Bay" }] });
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function start() {
  render(<ExperiencesPage />);
  const host = within(screen.getByRole("region", { name: "Hosted by me" }));
  const click = async (name: string) => fireEvent.click(await host.findByRole("button", { name }));
  const change = (label: string, value: string) => fireEvent.change(host.getByLabelText(label), { target: { value } });
  await click("Host");
  return { host, click, change };
}

it("keeps incomplete work local across tabs and retries a lost response with the same key", async () => {
  save.mockRejectedValueOnce(new Error("timeout"));
  const { host, click, change } = await start();
  await click("Start blank");
  change("Title", "Dawn trek");
  await click("Plan");
  await click("Details");
  expect(host.getByLabelText("Title")).toHaveValue("Dawn trek");
  expect(host.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
  change("Family", "outdoor");
  await click("Save draft");
  await host.findByRole("alert");
  await click("Save draft");
  await host.findByText("Draft saved");
  expect(save.mock.calls[1][0].headers["Idempotency-Key"]).toBe(save.mock.calls[0][0].headers["Idempotency-Key"]);
  expect(JSON.parse(save.mock.calls[1][0].body)).toMatchObject({ title: "Dawn trek", family: "outdoor" });
});

it("prefills shared facts and advances the offering revision without losing edits", async () => {
  const { host, click, change } = await start();
  change("Experience title", "Hill");
  await click("Hill walk");
  expect(host.getByLabelText("Summary")).toHaveValue("Sunrise");
  change("Summary", "Sunset");
  await click("Save draft");
  await host.findByText("Draft saved");
  change("Title", "Evening walk");
  await click("Save draft");
  await host.findByText("Draft saved");
  expect(save.mock.calls[1][0].method).toBe("PATCH");
  expect(JSON.parse(save.mock.calls[1][0].body)).toMatchObject({ summary: "Sunset", expectedRevision: 1 });
});

it("rejects invalid hours, clears stale minutes and saves a linked packing item", async () => {
  const { host, click, change } = await start();
  await click("Start blank");
  change("Title", "Hike");
  change("Family", "nature");
  await click("Plan");
  change("Duration", "hour");
  change("Extra minutes", "15");
  await click("Save draft");
  await host.findByRole("alert");
  change("Amount", "2");
  change("Extra minutes", "60");
  await click("Save draft");
  await host.findByRole("alert");
  expect(save).not.toHaveBeenCalled();
  change("Duration", "flexible");
  expect(host.queryByLabelText("Extra minutes")).toBeNull();
  await click("Add packing item");
  change("Item", "Boots");
  change("Find a product or list", "Foot");
  await click("Footwear");
  await click("Save draft");
  await host.findByText("Draft saved");
  expect(JSON.parse(save.mock.calls[0][0].body)).toEqual({
    title: "Hike", family: "nature", flexible: true, packing: [{ label: "Boots", targetId: id, collectionId }],
  });
});

it("keeps a selected place ID until the public venue is manually renamed", async () => {
  const { host, click, change } = await start();
  await click("Start blank");
  change("Title", "Kayaking");
  change("Family", "outdoor");
  await click("Add location");
  await host.findByLabelText("From my places");
  change("From my places", id);
  expect(host.getByLabelText("Location name")).toHaveValue("Moon Bay");
  await click("Save draft");
  await host.findByText("Draft saved");
  const first = JSON.parse(save.mock.calls[0][0].body).locations[0];
  expect(first).toMatchObject({ kind: "venue", name: "Moon Bay", placeId: id });
  change("Location name", "Sun Bay");
  await click("Save draft");
  await host.findByText("Draft saved");
  expect(JSON.parse(save.mock.calls[1][0].body).locations[0]).toEqual({ id: first.id, kind: "venue", name: "Sun Bay" });
});
