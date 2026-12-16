import { describe, expect, it } from "vitest";
import { analytics, geography, operations } from "../../admin/metrics";
import { closeInspection, configureRecordReads, lookup, openInspection, publicView,
  readActivity, readContent, readRecord } from "../../admin/lookup";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { seedPilotData } from "./pilotData";

describe.sequential("local founder walkthrough data", () => {
  const state = workspaceDatabase();
  it("exercises the restricted readers without granting ownership or exposing the draft", async () => {
    const { db, fixture, ctx } = state();
    configureRecordReads({publicOrigin:"https://walkthrough.invalid", privateInspection:true});
    await seedPilotData(db, fixture);
    const directory = await lookup(ctx(), {query:""});
    expect(directory.accounts.items.map(row => row.type)).toEqual(expect.arrayContaining(["Personal","Creator","Business"]));
    expect(directory.accounts.items.some(row => row.status === "suspended")).toBe(true);
    expect(directory.users.items.find(row=>row.email==="eli@example.invalid")?.accounts).toEqual([]);
    expect(directory.users.items.find(row=>row.id===fixture.creator)?.accounts).toHaveLength(1);
    const multi = await readRecord(ctx(), "user", "synthetic-north-loft");
    expect(multi.accounts.map(a=>a.handle).sort()).toEqual(["north-loft","north-studio"]);
    for (const link of multi.accounts) {
      expect(directory.accounts.items.find(a=>a.id===link.id)).toMatchObject({manager:null, managerState:"conflict"});
    }
    const account = await readRecord(ctx(), "account", fixture.linked);
    expect(account.manager?.email).toBe("river-club@example.invalid");
    expect(account.activity.items.some(row => row.event === "profile_updated")).toBe(true);
    expect((await readActivity(ctx(),"user",fixture.creator,{event:"sign_in"})).items.length).toBeGreaterThan(0);
    expect((await readRecord(ctx(), "account", fixture.unclaimed)).managerState).toBe("unknown");
    const published = await readContent(ctx(), {accountId:fixture.linked});
    expect(published.restrictedCount).toBe(1);
    expect(JSON.stringify(published)).not.toContain("Winter reading shortlist");
    const books = published.items.find(row => row.title === "Reading by the river")!;
    expect((await publicView(ctx(),{type:"list",id:books.id,version:books.version})).qrUrl).toContain("qr_code_scan");
    const scope = await openInspection(ctx(), fixture.linked, "support");
    try {
      const content = await readContent(ctx(), {accountId:fixture.linked, inspectionId:scope.id});
      expect(content.items.some(row => row.title === "Winter reading shortlist")).toBe(true);
    } finally { await closeInspection(ctx(), scope.id); }

    const report = await analytics(ctx(), {});
    expect(report.current.publicProfiles).toBeGreaterThan(2);
    expect(report.current.recommendations).toBeGreaterThan(2);
    expect(report.current.users).toBeGreaterThan(0);
    // These counts are the expected values in the walkthrough guide.
    expect((await analytics(ctx(), {range:"today"})).current).toMatchObject({views:110,qr:23});
    expect(report.current).toMatchObject({views:843,qr:178});
    expect((await analytics(ctx(), {range:"30"})).current).toMatchObject({views:2223,qr:470});
    expect(report.previous.views).toBeGreaterThan(0);
    expect(report.current.daily).toHaveLength(7);
    expect(new Set(report.current.daily.map(day => day.views)).size).toBeGreaterThan(1);
    const geo = await geography(ctx(), {layer:"views"});
    expect(geo.total).toBe(report.current.views);
    expect(geo.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({name:"IN",count:273}), expect.objectContaining({name:"Unknown",count:92}),
    ]));
    expect((await geography(ctx(), {layer:"qr"})).total).toBe(report.current.qr);
    expect((await operations(ctx())).jobs.some(job=>job.key==="reporting")).toBe(true);
    expect((await db.query("SELECT FROM ops.actions")).rowCount).toBe(0);
    await expect(seedPilotData(db,fixture)).rejects.toThrow();
    expect((await analytics(ctx(),{})).current.views).toBe(report.current.views);
  }, 30_000);
});
