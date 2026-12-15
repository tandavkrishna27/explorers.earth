import { describe, expect, it } from "vitest";
import { checked, holdInput, parseSearch, publicDestination, inspectionDeadline } from "../../admin/records/inputs";
import { recordEndpoints } from "../../admin/lookup";
import { InspectionStore } from "../../admin/records/scopes";
import type { AdminContext } from "../../admin/context";

const origin = "https://admin-test.invalid";
const scope = {
  grantId: "g", grantVersion: "1", sessionId: "s", sessionGeneration: "3", environment: "test",
  signal: new AbortController().signal, requestId: "r",
  now: new Date("2026-12-15T01:04:59Z"), verifiedAt: new Date("2026-12-15T01:00:00Z"),
} satisfies AdminContext;

describe("R1 local destination resolution", () => {
  it("resolves only known public routes and strips tracking before search", () => {
    expect(parseSearch(origin + "/river-club/places/karwar/map?utm_source=qr#view", origin))
      .toEqual({ handle: "river-club", routeCategory: "places", slug: "karwar" });
    expect(parseSearch("/river-club/guides/map", origin)).toEqual({handle:"river-club",routeCategory:"guides",slug:"map"});
    expect(parseSearch("@River-Club", origin)).toEqual({ handle: "river-club" });
    expect(parseSearch(" User+Test@example.invalid ", origin)).toEqual({ email: "user+test@example.invalid" });
    expect(parseSearch("River Club", origin)).toEqual({ search: "River Club" });
  });
  it.each(["//outside.invalid/profile", "https://outside.invalid/x", "https://a@admin-test.invalid/name",
    "/river-club//hello", "/river-club/unknown/list", "/river-club/books/list/map", "/super-admin",
    "/river-club/places/%2e%2e/secrets", "/river-club\\places", "/river-club/places/../profile",
    "Find me at https://admin-test.invalid/user", "mailto:someone@example.invalid", "/river-club/places/%2fbooks"])
    ("rejects an ambiguous or foreign URL %s", raw => {
      expect(() => parseSearch(raw, origin)).toThrow();
    });
});

describe("S6 read-only hold filters", () => {
  const accountId = "00000000-0000-4000-8000-000000000010";
  const targetId = "00000000-0000-4000-8000-000000000011";
  it("defaults to active holds and preserves due item filters and the versioned cursor", () => {
    expect(checked(holdInput,{})).toEqual({status:"active"});
    const cursor = "00000000-0000-4000-8000-000000000012.1";
    for (const type of ["profile","list","guide","recommendation"]) {
      const filter = {status:"due",type,accountId,targetId:type === "profile" ? accountId : targetId,cursor};
      expect(checked(holdInput,filter)).toEqual(filter);
    }
  });
  it.each([{status:"released"}, {type:"account"}, {accountId:"not-a-uuid"}, {accountId,type:"list",targetId:"x"},
    {targetId,accountId}, {targetId,type:"list"}, {cursor:"25"}, {cursor:targetId}, {cursor:targetId+".0"},
    {cursor:targetId+".2.1"}, {cursor:targetId+".03"}, {cursor:targetId+".1 "}, {limit:200},
    {inspectionId:"a".repeat(43)}, {scope:"a".repeat(64)}, {purpose:"support"}, {grantId:targetId},
    {action:"restore"}, {reason:"ticket details"}])("rejects invalid or privileged filter %j before querying", async input => {
      const route = recordEndpoints.find(r => r.method === "POST" && r.path === "/holds/query");
      expect(route).toBeDefined();
      await expect(async () => route!.handler(scope,input,{})).rejects.toMatchObject({status:422,code:"invalid_input"});
    });
});

describe("R3 private inspection", () => {
  it("uses the original verification deadline, never a sliding five minutes", () => {
    expect(inspectionDeadline(scope)).toBe(Date.parse("2026-12-15T01:05:00Z"));
    expect(() => inspectionDeadline({...scope, now: new Date("2026-12-15T01:05:00Z")})).toThrow();
    expect(() => inspectionDeadline({...scope, now: new Date("2026-12-15T00:59:59Z")})).toThrow();
  });
  it("refuses another grant, account and generation, including after an explicit close or re-open", () => {
    const store = new InspectionStore();
    const id = store.open(scope, "a", "support", inspectionDeadline(scope)).id;
    expect(store.require(scope, id, "a").purpose).toBe("support");
    for (const changed of [{grantId:"other"},{sessionGeneration:"4"},{sessionId:"elsewhere"},
      {grantVersion:"2"},{environment:"live"},{now:new Date("2026-12-15T01:05:00Z")}]) {
      expect(() => store.require({...scope, ...changed}, id, "a")).toThrow();
    }
    expect(() => store.require(scope, id, "b")).toThrow();
    const next = store.open(scope, "b", "diagnosis", inspectionDeadline(scope));
    expect(() => store.require(scope, id)).toThrow();
    store.clear(scope);
    expect(() => store.require(scope, next.id)).toThrow();
  });
});

describe("R4 canonical QR", () => {
  it("uses persisted guide slugs, the deployment origin and existing traffic tags", () => {
    expect(publicDestination(origin, "/river-club/guides/map")).toEqual({
      url: origin + "/river-club/guides/map",
      qrUrl: origin + "/river-club/guides/map?utm_source=qr_code_scan&utm_medium=qr_code",
    });
    expect(publicDestination(origin, null)).toEqual({url:null, qrUrl:null});
    expect(() => publicDestination(origin, "//outside.invalid")).toThrow();
  });
});
