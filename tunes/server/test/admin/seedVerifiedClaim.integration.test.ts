import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { seedAdmin } from "../../admin/seeding";
import { readSeedGuest } from "../../application/seedPublication";
import { ensureInitialAccount } from "../../auth/initialAccount";
import { createSeedExecutor } from "../../mcp/seedTools";
import { PostgresPublicProfileGateway } from "../../publicProfile/postgresPublicProfileGateway";
import { PublicProfileService } from "../../publicProfile/publicProfileService";
import { canonicalSeedPilot } from "../uat/canonicalSeedPilot";
import { verifiedSeedClaimPilot } from "../uat/verifiedSeedClaim";
import { workspaceDatabase } from "./workspaceDatabase";
import { editionFixture } from "./seedContentFixture";

describe("verified first-profile seed claim rehearsal", () => {
  const state = workspaceDatabase();
  const instagram = { providerAccountId: "17841400000000006", username: "explorers.earth.official" };

  it("matches proof, binds the seeded profile once, and freezes further seed writes", async () => {
    const { db, guest, ctx } = state();
    const client = randomUUID();
    const identity = { platform: "instagram", handle: instagram.username, url: `https://www.instagram.com/${instagram.username}/` };
    const meta = { externalKey: `instagram:${instagram.username}`, requestKey: randomUUID(), runId: randomUUID() };
    const { lists: [places], guides } = editionFixture();
    const content = { lists: [{ ...places, items: places.items.slice(0, 1) }], guides };
    const submission = { ...meta, expectedRevision: 0, identity, content, payload: {
      name: "Explorers.earth", accountType: "business", username: "explorers-official",
      sources: [{ field: "name", url: identity.url }],
    } };
    await db.query("UPDATE ops.seed_settings SET paused=false");
    await db.query(`INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at)
      VALUES ($1,'test',true,ARRAY['seed:read','seed:write','seed:submit'],now()+interval '1 hour')`, [client]);
    const admin = seedAdmin(db, true, await canonicalSeedPilot(db));
    const confirm = await verifiedSeedClaimPilot(db);
    const run = createSeedExecutor(db);
    await run(client, "create_seed_profile", submission);
    await run(client, "submit_for_review", { ...meta, requestKey: randomUUID(), expectedRevision: 1 });
    const review = await admin.queue(ctx(), { query: "", status: "", ownership: "", page: 1 });
    const row = await admin.detail(ctx(), review.rows[0].draftId);
    const command = { draftId: row.draftId, revision: 1, digest: row.digest, confirmation: row.username };
    await admin.review(ctx(), { ...command, action: "approve", rightsConfirmed: true, requestKey: randomUUID() });
    await admin.review(ctx(), { ...command, action: "publish", requestKey: randomUUID() });
    const publication = await readSeedGuest(db, row.username);
    if (!publication?.accountId) throw Error("Expected a public canonical profile");
    const { accountId, publicationId } = publication;
    const profiles = new PublicProfileService(new PostgresPublicProfileGateway(guest), { ttlMs: 0 });
    const readPlaces = () => profiles.detail(row.username, "places", places.slug, 12);
    const readGuide = () => profiles.detail(row.username, "guides", guides[0].slug, 12);
    const [publishedList, publishedGuide] = await Promise.all([readPlaces(), readGuide()]);
    expect(publishedList).toMatchObject({ recommendationLists: [{ List_Name: places.title }] });
    expect(publishedGuide).toMatchObject({ guides: [{ Title: guides[0].title }] });

    async function claimant() {
      const userId = randomUUID(), sessionId = randomUUID();
      await db.query("INSERT INTO public.auth_user(id,name,email) VALUES ($1,'Test claimant',$2)", [userId, `${userId}@example.invalid`]);
      await db.query(`INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at)
        VALUES ($1,$2,'google',$3,now())`, [randomUUID(), randomUUID(), userId]);
      await db.query(`INSERT INTO public.auth_session(id,token,user_id,updated_at,expires_at)
        VALUES ($1,$2,$3,now(),now()+interval '1 hour')`, [sessionId, randomUUID(), userId]);
      return { userId, sessionId, sessionVersion: 1 };
    }

    const [first, second] = await Promise.all([claimant(), claimant()]);
    await expect(confirm(first, publicationId, { ...instagram, username: "someone.else" }))
      .rejects.toThrow("identity_mismatch");
    expect((await db.query("SELECT FROM public.initial_account_bindings WHERE user_id=$1", [first.userId])).rowCount).toBe(0);
    await db.query(`
      INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start)
      VALUES ($1,'first_ownership',now(),now())`, [accountId]);
    await expect(confirm(first, publicationId, instagram)).rejects.toThrow("stale_record");
    await db.query("DELETE FROM ops.creator_milestones WHERE account_id=$1 AND milestone='first_ownership'", [accountId]);
    const owners = [first, second];
    const results = await Promise.allSettled(owners.map(owner => confirm(owner, publicationId, instagram)));
    expect(results.filter(result => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: { accountId } }]);
    const owner = owners[results.findIndex(result => result.status === "fulfilled")];
    await expect(confirm(owner, publicationId, instagram)).resolves.toEqual({ accountId });
    await expect(ensureInitialAccount(db, owner.userId)).resolves.toEqual({ accountId });
    expect((await db.query("SELECT verified_handle,provider_id FROM ops.fixture_verified_seed_claims WHERE account_id=$1", [accountId])).rows)
      .toEqual([{ verified_handle: instagram.username, provider_id: instagram.providerAccountId }]);
    expect((await db.query("SELECT status FROM ops.seed_drafts WHERE id=$1", [row.draftId])).rows).toEqual([{ status: "frozen" }]);
    await expect(run(client, "update_seed_profile", { ...submission, requestKey: randomUUID(), expectedRevision: 1 })).rejects.toThrow();
    expect((await guest.query("SELECT id,handle FROM public.guest_creator_accounts WHERE handle_key=$1", [row.username])).rows)
      .toEqual([{ id: accountId, handle: row.username }]);
    await expect(readPlaces()).resolves.toEqual(publishedList);
    await expect(readGuide()).resolves.toEqual(publishedGuide);
    expect((await readSeedGuest(db, row.username))?.unclaimed).toBe(false);
    await db.query("DELETE FROM public.auth_session WHERE id=$1", [owner.sessionId]);
    await expect(confirm(owner, publicationId, instagram)).rejects.toThrow("stale_record");
  }, 15_000);
});
