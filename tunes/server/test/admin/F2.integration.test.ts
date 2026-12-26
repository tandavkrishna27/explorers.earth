import pg from "pg";
import manifest from "../../../../fixtures/db/music-runtime-table-manifest.json";
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll } from "vitest";
import { inspectAdminSchema } from "../../db/adminSchema";
import { createMigrationDefinition, loadMusicMigrations, migrateMusicDatabase, verifyMusicDatabase } from "../../db/migrate";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { adminTables } from "../../../deployment/admin-schema.mjs";

const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
const cluster = new pg.Pool({connectionString: target.href, max: 1});
afterAll(() => cluster.end());
const head = "0117_hosted_seed_profile_pilot";
const migrations = loadMusicMigrations();
const prior = migrations.filter(m => m.id < "0072");
const options = (list: typeof migrations) => ({ migrations: list, testOnlyExpectedIds: list.map(m => m.id) });

async function isolated(work: (pool: pg.Pool) => Promise<void>) {
  const name = "ops_f2_" + randomUUID().replaceAll("-", "");
  const uri = new URL(target);
  uri.pathname = "/" + name;
  await cluster.query("CREATE DATABASE " + name + " TEMPLATE template0");
  const pool = new pg.Pool({ connectionString: uri.href, max: 4 });
  try { await work(pool); } finally {
    await pool.end();
    await cluster.query("DROP DATABASE " + name);
  }
}

describe.sequential("F2 private migrations on PostgreSQL 15", () => {
  it("installs from empty, serializes two starters and verifies repeat readiness", () => isolated(async pool => {
    const starts = await Promise.all([migrateMusicDatabase(pool), migrateMusicDatabase(pool)]);
    expect(starts.map(s => s.appliedIds.length).sort((a,b) => a-b)).toEqual([0,migrations.length]);
    expect((await migrateMusicDatabase(pool)).appliedIds).toEqual([]);
    const tables = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='ops'")).rows.map(row=>row.tablename).sort();
    expect(tables).toEqual(adminTables(head));
    expect(tables).toHaveLength(54);
    expect(tables.filter(name => /outreach|invites|recommendation_mentions|delivery_attempts/.test(name))).toEqual([]);
    expect((await pool.query("SELECT count(*)::int AS n FROM ops.admin_grants")).rows[0].n).toBe(0);
    const publicTables = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows.map(row=>row.tablename);
    expect(manifest.tables).toHaveLength(110);
    expect(publicTables).toEqual(expect.arrayContaining(manifest.tables.map(t=>t.name)));
  }), 120000);
  it("upgrades an actual 0071 journal, preserves history and blocks stale binaries and drift", () => isolated(async pool => {
    const previous = await migrateMusicDatabase(pool, options(prior));
    expect(previous.currentId).toBe("0071_explorers_samples");
    const history = "SELECT * FROM music_schema_migrations WHERE id < '0072' ORDER BY id";
    const original = (await pool.query(history)).rows;
    expect((await pool.query("SELECT to_regnamespace('ops') AS name")).rows[0].name).toBeNull();
    const metrics = migrations.filter(m => m.id < "0076");
    const installed = await migrateMusicDatabase(pool, options(metrics));
    expect(installed.appliedIds).toEqual(["0072_super_admin_foundation","0073_super_admin_operations","0074_super_admin_metrics","0075_super_admin_auth"]);
    const workspace = migrations.filter(m => m.id < "0077");
    expect((await migrateMusicDatabase(pool,options(workspace))).appliedIds).toEqual(["0076_super_admin_workspace"]);
    const visibility = migrations.filter(m => m.id < "0078");
    expect((await migrateMusicDatabase(pool,options(visibility))).appliedIds).toEqual(["0077_super_admin_visibility"]);
    const reviews = migrations.filter(m => m.id < "0079");
    expect((await migrateMusicDatabase(pool,options(reviews))).appliedIds).toEqual(["0078_super_admin_reviews"]);
    const decisions = migrations.filter(m => m.id < "0080");
    expect((await migrateMusicDatabase(pool,options(decisions))).appliedIds).toEqual(["0079_super_admin_decisions"]);
    const moderation = migrations.filter(m => m.id < "0081");
    expect((await migrateMusicDatabase(pool,options(moderation))).appliedIds).toEqual(["0080_super_admin_moderation"]);
    const seeding = migrations.filter(m => m.id < "0082");
    expect((await migrateMusicDatabase(pool,options(seeding))).appliedIds).toEqual(["0081_super_admin_seeding"]);
    const identities = migrations.filter(m => m.id < "0083");
    expect((await migrateMusicDatabase(pool,options(identities))).appliedIds).toEqual(["0082_super_admin_seed_identity"]);
    const content = migrations.filter(m => m.id < "0084");
    expect((await migrateMusicDatabase(pool,options(content))).appliedIds).toEqual(["0083_super_admin_seed_content"]);
    const seedReview = migrations.filter(m => m.id < "0085");
    expect((await migrateMusicDatabase(pool, options(seedReview))).appliedIds).toEqual(["0084_super_admin_seed_review"]);
    const browsing = migrations.filter(m => m.id < "0086");
    const throughBrowsing = await migrateMusicDatabase(pool, options(browsing));
    expect(throughBrowsing.appliedIds).toEqual(["0085_super_admin_content_browsing"]);
    const contentHistory = migrations.filter(m => m.id < "0087");
    expect((await migrateMusicDatabase(pool, options(contentHistory))).appliedIds).toEqual(["0086_super_admin_content_history"]);
    const contentActions = migrations.filter(m => m.id < "0088");
    expect((await migrateMusicDatabase(pool, options(contentActions))).appliedIds).toEqual(["0087_super_admin_content_actions"]);
    const contentPublication = migrations.filter(m => m.id < "0089");
    expect((await migrateMusicDatabase(pool, options(contentPublication))).appliedIds).toEqual(["0088_super_admin_content_publication"]);
    const activationSources = migrations.filter(m => m.id < "0090");
    expect((await migrateMusicDatabase(pool, options(activationSources))).appliedIds).toEqual(["0089_super_admin_activation_sources"]);
    const firstGuestPublication = migrations.filter(m => m.id < "0091");
    expect((await migrateMusicDatabase(pool, options(firstGuestPublication))).appliedIds).toEqual(["0090_super_admin_first_guest_publication"]);
    const dailyGrowth = migrations.filter(m => m.id < "0092");
    expect((await migrateMusicDatabase(pool, options(dailyGrowth))).appliedIds).toEqual(["0091_super_admin_daily_growth"]);
    const supportConversations = migrations.filter(m => m.id < "0093");
    expect((await migrateMusicDatabase(pool, options(supportConversations))).appliedIds).toEqual(["0092_super_admin_support_conversations"]);
    const growthSeries = migrations.filter(m => m.id < "0094");
    expect((await migrateMusicDatabase(pool, options(growthSeries))).appliedIds).toEqual(["0093_super_admin_growth_series"]);
    const liveSupportAssociations = migrations.filter(m => m.id < "0095");
    expect((await migrateMusicDatabase(pool, options(liveSupportAssociations))).appliedIds).toEqual(["0094_super_admin_live_support_associations"]);
    const supportHistory = migrations.filter(m => m.id < "0096");
    expect((await migrateMusicDatabase(pool, options(supportHistory))).appliedIds).toEqual(["0095_super_admin_support_history"]);
    const retainedActivation = migrations.filter(m => m.id < "0097");
    expect((await migrateMusicDatabase(pool, options(retainedActivation))).appliedIds).toEqual(["0096_super_admin_retained_activation"]);
    const supportTimeline = migrations.filter(m => m.id < "0098");
    expect((await migrateMusicDatabase(pool, options(supportTimeline))).appliedIds).toEqual(["0097_super_admin_support_timeline_preview"]);
    const gamesRating = migrations.filter(m => m.id < "0099");
    expect((await migrateMusicDatabase(pool, options(gamesRating))).appliedIds).toEqual(["0098_super_admin_games_rating_actions"]);
    const requesterPreview = migrations.filter(m => m.id < "0100");
    expect((await migrateMusicDatabase(pool, options(requesterPreview))).appliedIds).toEqual(["0099_super_admin_requester_conversation_preview"]);
    const requesterOrdering = migrations.filter(m => m.id < "0101");
    expect((await migrateMusicDatabase(pool, options(requesterOrdering))).appliedIds).toEqual(["0100_super_admin_requester_ordering_foundation"]);
    const liveRequesterPositions = migrations.filter(m => m.id < "0102");
    expect((await migrateMusicDatabase(pool, options(liveRequesterPositions))).appliedIds).toEqual(["0101_super_admin_live_requester_positions"]);
    const beforeWave0 = migrations.filter(m => m.id < "0103");
    expect((await migrateMusicDatabase(pool, options(beforeWave0))).appliedIds).toEqual(["0102_super_admin_requester_conversation_pagination"]);
    const beforeWave1 = migrations.filter(m => m.id < "0104");
    expect((await migrateMusicDatabase(pool, options(beforeWave1))).appliedIds).toEqual(["0103_super_admin_content_creation"]);
    const beforeNextWave = migrations.filter(m => m.id < "0105");
    expect((await migrateMusicDatabase(pool, options(beforeNextWave))).appliedIds).toEqual(["0104_super_admin_growth_breakdowns"]);
    const beforeDeliveryWave = migrations.filter(m => m.id < "0108");
    expect((await migrateMusicDatabase(pool, options(beforeDeliveryWave))).appliedIds).toEqual(["0105_super_admin_founder_draft_publication","0106_super_admin_traffic_drilldown","0107_super_admin_support_chat"]);
    const historicalJournal = "SELECT * FROM music_schema_migrations WHERE id < '0108' ORDER BY id";
    const beforeHistory = (await pool.query(historicalJournal)).rows;
    const upgraded = await migrateMusicDatabase(pool);
    await expect(verifyMusicDatabase(pool, options(beforeWave1))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(liveRequesterPositions))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(requesterOrdering))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(requesterPreview))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(gamesRating))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(supportTimeline))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(retainedActivation))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(supportHistory))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(liveSupportAssociations))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(growthSeries))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(supportConversations))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(dailyGrowth))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(firstGuestPublication))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(activationSources))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(contentPublication))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(contentActions))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(contentHistory))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(browsing))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(seedReview))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(content))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(identities))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(seeding))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(moderation))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(decisions))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(reviews))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(visibility))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(workspace))).rejects.toThrow(/future migration/);
    expect(upgraded.appliedIds).toEqual(["0108_super_admin_support_delivery","0109_super_admin_activation_funnel","0110_super_admin_inbox_operations","0111_super_admin_profile_corrections", "0112_instagram_connections", "0113_super_admin_hosted_seed_grants", "0114_canonical_seed_publication", "0115_profile_claim_intents", "0116_founder_seed_pilot", "0117_hosted_seed_profile_pilot"]);
    await expect(verifyMusicDatabase(pool, options(beforeDeliveryWave))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(beforeNextWave))).rejects.toThrow(/future migration/);
    await expect(verifyMusicDatabase(pool, options(metrics))).rejects.toThrow(/future migration/);
    expect(upgraded.schemaChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect(upgraded.schemaChecksum).not.toBe(throughBrowsing.schemaChecksum);
    expect((await verifyMusicDatabase(pool)).schemaChecksum).toBe(upgraded.schemaChecksum);
    expect((await pool.query(historicalJournal)).rows).toEqual(beforeHistory);
    expect((await pool.query(history)).rows).toEqual(original);
    await expect(verifyMusicDatabase(pool, options(prior))).rejects.toThrow(/future migration/);
    const client = await pool.connect();
    try {
      for (const change of [
        "ALTER FUNCTION ops.admin_hold_page(jsonb) SECURITY DEFINER",
        "ALTER TABLE ops.account_verifications DROP COLUMN verified_revision",
        "ALTER FUNCTION ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) SECURITY INVOKER",
        "ALTER FUNCTION ops.admin_moderation(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) SECURITY DEFINER",
        "ALTER FUNCTION ops.admin_content_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) SECURITY INVOKER",
        "ALTER FUNCTION ops.admin_recommendation_rating_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) SECURITY INVOKER",
        "ALTER FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) SECURITY INVOKER",
        "ALTER SEQUENCE ops.support_requester_position_seq CACHE 5",
        "ALTER FUNCTION ops.admin_growth_series(uuid,bigint,uuid,bigint,bytea,text,uuid,date,date) SECURITY INVOKER",
        "ALTER FUNCTION ops.support_conversation_preview(uuid,bigint,uuid,bigint,bytea,text,uuid,uuid) SECURITY INVOKER",
        "ALTER FUNCTION ops.backfill_support_conversation_messages(uuid,integer) SECURITY DEFINER",
        "ALTER FUNCTION ops.report_retained_activation(date,date,timestamptz) SECURITY DEFINER",
        "ALTER FUNCTION ops.allocate_live_support_requester_position(uuid,uuid) SECURITY DEFINER",
        "ALTER FUNCTION ops.save_seed_draft(uuid,jsonb) SECURITY DEFINER",
        "DROP INDEX ops.seed_identity_handle",
        "ALTER TABLE ops.seed_content DISABLE TRIGGER ALL",
        "DROP INDEX ops.seed_audit_client",
        "ALTER VIEW public.guest_creator_accounts RESET (security_barrier)",
        "ALTER VIEW ops.support_conversations RESET (security_barrier)",
        "DROP VIEW public.guest_recommendations",
        "ALTER TABLE ops.account_lifecycle_reviews DISABLE TRIGGER ALL",
        "DROP INDEX ops.admin_one_current_founder",
        "DROP INDEX public.growth_initial_binding_created_at_idx",
        "ALTER TABLE ops.admin_sessions ADD CONSTRAINT altered CHECK (generation < 3000)",
        "ALTER TABLE ops.admin_sessions ALTER COLUMN generation SET DEFAULT 4",
        "ALTER TABLE ops.admin_sessions DROP CONSTRAINT admin_sessions_pkey CASCADE",
        "ALTER FUNCTION ops.expire_admin_attempts() SECURITY INVOKER",
        "ALTER TABLE public.creator_accounts DISABLE TRIGGER erase_deleted_content_revisions",
        "ALTER TABLE public.creator_accounts DISABLE TRIGGER record_creator_onboarding",
        "ALTER TABLE public.recommendations DISABLE TRIGGER record_original_recommendation",
        "ALTER TABLE public.collection_items DISABLE TRIGGER record_creator_recommendation_parent_origin",
        "ALTER TABLE ops.creator_publication_checks DISABLE TRIGGER finalize_creator_publication",
        "ALTER TABLE ops.ticket_messages DISABLE TRIGGER reference_new_support_message",
        "ALTER FUNCTION public.explorers_media_has_revision_hold(uuid,uuid) SECURITY INVOKER",
        "CREATE FUNCTION ops.unknown() RETURNS int LANGUAGE SQL AS 'SELECT 1'",
        "CREATE TABLE ops.extra (id uuid)",
      ]) {
        await client.query("BEGIN");
        try {
          await client.query(change);
          expect((await inspectAdminSchema(client, head)).ready, change).toBe(false);
        } finally { await client.query("ROLLBACK"); }
      }
    } finally { client.release(); }
    await pool.query("DROP INDEX ops.admin_one_current_founder");
    await expect(verifyMusicDatabase(pool)).rejects.toThrow(/private schema drift/);
    await expect(migrateMusicDatabase(pool)).rejects.toThrow(/private schema drift/);
  }), 120000);
  it("rolls back a mismatched private version before recording its marker", () => isolated(async pool => {
    const next = migrations[prior.length];
    await migrateMusicDatabase(pool, options(prior));
    const invalid = createMigrationDefinition(next.id, next.sql + "\nCREATE TABLE ops.unexpected(id uuid);");
    await expect(migrateMusicDatabase(pool, options([...prior,invalid]))).rejects.toThrow(/private schema drift/);
    expect((await pool.query("SELECT to_regnamespace('ops') AS name")).rows[0].name).toBeNull();
    expect((await verifyMusicDatabase(pool, options(prior))).currentId).toEqual(prior.at(-1)?.id);
  }),120000);
});
