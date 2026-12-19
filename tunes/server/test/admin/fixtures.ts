import type { PoolClient } from "pg";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

// For an empty disposable database or a caller-owned rollback transaction.
// All times come from the injected UTC instant. No provider, recovery or
// session credentials are loaded or created for an actual person.
export async function seedAdminScenario(db: PoolClient, clock: () => Date) {
  const at = clock().toISOString();
  const founder = {
    grantId: id(1), grantVersion: "1", sessionId: id(2), sessionGeneration: "1",
    tokenDigest: Buffer.alloc(32, 11), environment: "test", verifiedAt: new Date(at),
  };
  const revokedFounder = id(3);
  const creator = "synthetic-independent-creator";
  const emptySignup = { userId: "synthetic-empty-signup", accountId: id(11) };
  const linked = id(10), disconnected = id(12), unclaimed = id(13);

  await db.query(`INSERT INTO ops.admin_grants
      (id,environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,
       pin_key_version,verified_at,provisioned_at,provision_ref,revoked_at)
    VALUES ($1,'test','https://accounts.google.com',$2,$3,$4,1,$5,$5,$6,NULL),
           ($7,'test','https://accounts.google.com',$8,$9,$10,1,$5,$5,$11,$5)`,
    [founder.grantId, Buffer.alloc(32, 1), Buffer.alloc(32, 2), Buffer.alloc(32, 3), at, id(4),
      revokedFounder, Buffer.alloc(32, 4), Buffer.alloc(32, 5), Buffer.alloc(32, 6), id(5)]);
  await db.query(`INSERT INTO ops.admin_sessions
      (id,grant_id,grant_version,token_digest,started_at,last_activity_at,verified_at,idle_expires_at,expires_at)
    VALUES ($1,$2,1,$3,$4,$4,$4,$4::timestamptz + interval '15 minutes',$4::timestamptz + interval '8 hours')`,
    [founder.sessionId, founder.grantId, founder.tokenDigest, at]);

  await db.query(`INSERT INTO public.auth_user (id,name,email,email_verified,created_at,updated_at)
    VALUES ($1,'River Club','river-club@example.invalid',true,$3,$3),
           ($2,'Empty Signup','empty-signup@example.invalid',true,$3,$3)`, [creator, emptySignup.userId, at]);
  await db.query(`INSERT INTO public.creator_accounts
      (id,handle,display_name,account_type,onboarding_status,public_profile,created_at,updated_at)
    VALUES ($1,'river-club','River Club','Business','complete',true,$5,$5),
           ($2,NULL,NULL,NULL,'incomplete',false,$5,$5),
           ($3,'reserved-profile','Reserved Profile','Creator','complete',false,$5,$5),
           ($4,'unclaimed-profile','Unclaimed Profile','Business','complete',false,$5,$5)`,
    [linked, emptySignup.accountId, disconnected, unclaimed, at]);
  for (const [account, user] of [[linked, creator], [emptySignup.accountId, emptySignup.userId]]) {
    await db.query("INSERT INTO public.account_memberships (account_id,user_id,created_at) VALUES ($1,$2,$3)", [account, user, at]);
    await db.query("INSERT INTO public.initial_account_bindings (account_id,user_id,created_at) VALUES ($1,$2,$3)", [account, user, at]);
  }
  // One profile was previously owned. The other has an identity import but
  // no reviewed publication. Neither may be inferred claimable from a join.
  await db.query(`INSERT INTO ops.creator_milestones (account_id,milestone,occurred_at,coverage_start,observed_at)
    VALUES ($1,'first_ownership',$2,$2,$2)`, [disconnected, at]);
  await db.query(`INSERT INTO ops.profile_provenance
      (id,account_id,event_type,authority_receipt_ref,source_kind,source_ref,purpose_code,profile_revision,occurred_at)
    VALUES ($1,$2,'identity_import','synthetic-unclaimed-import','identity',$3,'unclaimed','1',$4)`,
    [id(14), unclaimed, id(15), at]);
  return { founder, revokedFounder, creator, guest: { userId: null }, emptySignup, linked, disconnected, unclaimed };
}
