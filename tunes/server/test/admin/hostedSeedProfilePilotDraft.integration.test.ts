import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { provisionAdminRoles } from "../../db/adminRoles";
import { migrateMusicDatabase } from "../../db/migrate";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";

const digest = () => createHash("sha256").update(randomBytes(32)).digest();
const command = "ops.stage_hosted_seed_profile(uuid,bytea,uuid,jsonb)";
const profile = {
  platform: "instagram", handle: "fixture_explorer", profileUrl: "https://www.instagram.com/fixture_explorer/",
  displayName: "Fixture Explorer", accountType: "creator",
};
const forbidden = { error: "forbidden" };

describe.sequential("hosted profile intake draft on disposable PostgreSQL", () => {
  const database = "hosted_profile_pilot_" + randomUUID().replaceAll("-", "");
  const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? "");
  const cluster = new pg.Pool({ connectionString: target.href, max: 1 });
  const clientId = randomUUID(), otherClientId = randomUUID();
  const credentialDigest = digest(), otherDigest = digest();
  let owner: pg.Pool;
  let runtime: pg.Pool;
  let createdLogin = false;

  beforeAll(async () => {
    await cluster.query(`CREATE DATABASE ${database}`);
    target.pathname = "/" + database;
    owner = new pg.Pool({ connectionString: target.href, max: 3 });
    await migrateMusicDatabase(owner);
    await owner.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await owner.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
    await owner.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC");
    const connection = await owner.connect();
    try { await provisionAdminRoles(connection); } finally { connection.release(); }
    await owner.query(readFileSync(new URL("../../../deployment/hosted-seed-profile-pilot-draft.sql", import.meta.url), "utf8"));
    const password = randomBytes(32).toString("base64url");
    await owner.query(`CREATE ROLE ops_seed_mcp_login LOGIN INHERIT PASSWORD '${password}'`);
    createdLogin = true;
    await owner.query("GRANT ops_seed_mcp TO ops_seed_mcp_login");
    target.username = "ops_seed_mcp_login";
    target.password = password;
    runtime = new pg.Pool({ connectionString: target.href, max: 3 });
    await owner.query(`INSERT INTO ops.hosted_seed_mcp_grants (client_id, credential_digest, scopes, expires_at)
      VALUES ($1,$2,ARRAY['seed:write'],clock_timestamp()+interval '1 hour'),
        ($3,$4,ARRAY['seed:write'],clock_timestamp()+interval '1 hour')`, [clientId, credentialDigest, otherClientId, otherDigest]);
    await owner.query("INSERT INTO ops.hosted_seed_profile_target (client_id, instagram_handle) VALUES ($1,$2)", [clientId, profile.handle]);
  }, 120_000);

  afterAll(async () => {
    await Promise.all([runtime?.end(), owner?.end()]);
    try {
      await cluster.query(`DROP DATABASE IF EXISTS ${database}`);
      if (createdLogin) await cluster.query("DROP ROLE ops_seed_mcp_login");
    } finally { await cluster.end(); }
  });

  async function stage(key = randomUUID(), body: unknown = profile, id = clientId, credential = credentialDigest) {
    const { rows: [row] } = await runtime.query("SELECT ops.stage_hosted_seed_profile($1,$2,$3,$4) AS result",
      [id, credential, key, body]);
    return row.result;
  }

  it("grants neither the command nor table access by default and remains paused after an explicit execute grant", async () => {
    await expect(stage()).rejects.toMatchObject({ code: "42501" });
    expect((await owner.query(`SELECT has_function_privilege('music_runtime', $1, 'EXECUTE') AS runtime,
      has_function_privilege('ops_command', $1, 'EXECUTE') AS founder`, [command])).rows)
      .toEqual([{ runtime: false, founder: false }]);
    await owner.query(`GRANT EXECUTE ON FUNCTION ${command} TO ops_seed_mcp`);
    await expect(stage()).resolves.toEqual(forbidden);
    for (const statement of ["SELECT * FROM ops.hosted_seed_profile_submission", "UPDATE ops.hosted_seed_profile_target SET enabled=true",
      "SELECT * FROM ops.admin_sessions", "SELECT * FROM public.creator_accounts"]) {
      await expect(runtime.query(statement), statement).rejects.toMatchObject({ code: "42501" });
    }
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query("UPDATE ops.hosted_seed_profile_target SET enabled=true");
    await expect(stage(randomUUID(), profile, otherClientId, otherDigest)).resolves.toEqual(forbidden);
    await expect(owner.query("UPDATE ops.hosted_seed_profile_target SET instagram_handle='new_target'"))
      .rejects.toThrow("Seed history is immutable");
  });

  it("validates exact profile fields and requires owner binding for any provider ID", async () => {
    for (const body of [
      { ...profile, platform: "tiktok" }, { ...profile, displayName: "Name\nwith a control" }, { ...profile, displayName: "x".repeat(121) },
      { ...profile, displayName: " leading space" }, { ...profile, profileUrl: [profile.profileUrl] },
      { ...profile, accountType: "owner" }, { ...profile, email: "private@example.test" },
      { ...profile, providerId: null }, { ...profile, bio: "x".repeat(8192) },
    ]) await expect(stage(randomUUID(), body)).resolves.toEqual({ error: "invalid_input" });
    for (const body of [
      { ...profile, providerId: "123456" }, { ...profile, handle: "another_profile" },
      { ...profile, profileUrl: `${profile.profileUrl}?secret=fixture` }, { ...profile, profileUrl: "https://instagram.example.test/fixture_explorer/" },
    ]) await expect(stage(randomUUID(), body)).resolves.toEqual(forbidden);
    expect((await owner.query("SELECT count(*)::int AS count FROM ops.hosted_seed_profile_submission")).rows)
      .toEqual([{ count: 0 }]);
  });

  it("rechecks bearer rotation, expiry, scope, revocation and pause in the stage transaction", async () => {
    const replacement = digest();
    await owner.query("UPDATE ops.hosted_seed_mcp_grants SET credential_digest=$2 WHERE client_id=$1", [clientId, replacement]);
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query(`UPDATE ops.hosted_seed_mcp_grants
      SET credential_digest=$2, issued_at=clock_timestamp()-interval '1 hour', expires_at=clock_timestamp()-interval '1 second'
      WHERE client_id=$1`, [clientId, credentialDigest]);
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query(`UPDATE ops.hosted_seed_mcp_grants SET expires_at=clock_timestamp()+interval '1 hour', scopes=ARRAY['seed:read']
      WHERE client_id=$1`, [clientId]);
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query("UPDATE ops.hosted_seed_mcp_grants SET scopes=ARRAY['seed:write'],revoked_at=clock_timestamp() WHERE client_id=$1", [clientId]);
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query("UPDATE ops.hosted_seed_mcp_grants SET revoked_at=NULL WHERE client_id=$1", [clientId]);
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=true");
    await expect(stage()).resolves.toEqual(forbidden);
    await owner.query("UPDATE ops.hosted_seed_mcp_settings SET paused=false");
  });

  it("commits one private proposal and replays its exact receipt across concurrent callers", async () => {
    const key = randomUUID();
    const [first, replay] = await Promise.all([stage(key), stage(key)]);
    expect(first).toEqual({ submissionId: expect.any(String), status: "staged" });
    expect(replay).toEqual(first);
    await expect(stage(key, { ...profile, displayName: "Changed display name" })).resolves.toEqual({ error: "conflict" });
    await expect(stage()).resolves.toEqual({ error: "conflict" });
    expect((await owner.query(`SELECT s.id, s.display_name, s.account_type, t.instagram_handle, t.instagram_provider_id
      FROM ops.hosted_seed_profile_submission s JOIN ops.hosted_seed_profile_target t USING (singleton)`)).rows)
      .toEqual([{ id: first.submissionId, display_name: profile.displayName, account_type: profile.accountType,
        instagram_handle: profile.handle, instagram_provider_id: null }]);
    expect((await owner.query(`SELECT (SELECT count(*) FROM ops.seed_drafts)::int AS drafts,
      (SELECT count(*) FROM public.creator_accounts)::int AS accounts,
      (SELECT count(*) FROM public.auth_user)::int AS users`)).rows).toEqual([{ drafts: 0, accounts: 0, users: 0 }]);
    await expect(owner.query("DELETE FROM ops.hosted_seed_profile_submission")).rejects.toThrow("Seed history is immutable");
    await owner.query("UPDATE ops.hosted_seed_profile_target SET enabled=false");
    await expect(stage(key)).resolves.toEqual(forbidden);
  });
});
