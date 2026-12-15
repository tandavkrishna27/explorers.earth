-- Founder access, frozen decisions and append-only audit. No enrollment here.
-- The journal applies each migration in one transaction. A schema-local
-- default cannot undo the global default EXECUTE granted to PUBLIC.
CREATE SCHEMA ops;
REVOKE ALL ON SCHEMA ops FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON FUNCTIONS FROM PUBLIC;

CREATE TABLE ops.admin_grants (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  environment text NOT NULL,
  google_issuer text NOT NULL,
  google_subject_digest bytea NOT NULL,
  verified_email_digest bytea NOT NULL,
  verified_email_ciphertext bytea NOT NULL,
  pin_key_version integer NOT NULL,
  verified_at timestamptz NOT NULL,
  provisioned_at timestamptz NOT NULL DEFAULT (now()),
  provision_ref uuid UNIQUE NOT NULL,
  revoked_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  CHECK (version > 0 AND pin_key_version > 0),
  CHECK (length(btrim(environment)) > 0 AND length(btrim(google_issuer)) > 0),
  CHECK (octet_length(google_subject_digest) = 32 AND octet_length(verified_email_digest) = 32 AND octet_length(verified_email_ciphertext) > 0),
  CHECK (verified_at <= provisioned_at AND (revoked_at IS NULL OR revoked_at >= provisioned_at))
);

CREATE TABLE ops.admin_sessions (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  grant_id uuid NOT NULL,
  grant_version bigint NOT NULL,
  generation bigint NOT NULL DEFAULT 1,
  token_digest bytea UNIQUE NOT NULL,
  device_class text,
  browser_family text,
  started_at timestamptz NOT NULL DEFAULT (now()),
  last_activity_at timestamptz NOT NULL,
  verified_at timestamptz NOT NULL,
  idle_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (grant_version > 0 AND generation > 0 AND last_activity_at >= started_at),
  CHECK (octet_length(token_digest) = 32),
  CHECK (expires_at <= started_at + interval '8 hours' AND idle_expires_at <= last_activity_at + interval '15 minutes'),
  CHECK (verified_at <= last_activity_at AND verified_at > started_at - interval '5 minutes'),
  CHECK (expires_at > started_at AND idle_expires_at <= expires_at AND idle_expires_at > last_activity_at)
);

CREATE TABLE ops.auth_attempts (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  grant_id uuid NOT NULL,
  grant_version bigint NOT NULL,
  session_id uuid,
  session_generation bigint,
  purpose text NOT NULL,
  inspection_account_id uuid,
  inspection_purpose_digest bytea,
  action_id uuid,
  bound_action_type text,
  bound_target_id text,
  bound_preview_id uuid,
  state_digest bytea UNIQUE NOT NULL,
  nonce_digest bytea NOT NULL,
  browser_binding_digest bytea NOT NULL,
  verifier_ciphertext bytea,
  return_path text,
  created_at timestamptz NOT NULL DEFAULT (now()),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK ((purpose = 'sign_in' AND num_nonnulls(session_id,session_generation,inspection_account_id,inspection_purpose_digest,action_id,bound_action_type,bound_target_id,bound_preview_id) = 0) OR (purpose = 'reauthenticate' AND num_nonnulls(session_id,session_generation,action_id,bound_action_type,bound_target_id,bound_preview_id) = 6 AND num_nonnulls(inspection_account_id,inspection_purpose_digest) = 0) OR (purpose = 'inspection' AND num_nonnulls(session_id,session_generation,inspection_account_id,inspection_purpose_digest) = 4 AND num_nonnulls(action_id,bound_action_type,bound_target_id,bound_preview_id) = 0)),
  CHECK (octet_length(state_digest) = 32 AND octet_length(nonce_digest) = 32 AND octet_length(browser_binding_digest) = 32),
  CHECK (octet_length(inspection_purpose_digest) = 32 AND octet_length(verifier_ciphertext) > 0),
  CHECK (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes' AND grant_version > 0),
  CHECK ((consumed_at IS NULL AND verifier_ciphertext IS NOT NULL) OR (consumed_at IS NOT NULL AND verifier_ciphertext IS NULL))
);

CREATE TABLE ops.actions (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  ticket_id uuid,
  actor_grant_id uuid NOT NULL,
  grant_version bigint NOT NULL,
  session_id uuid NOT NULL,
  session_generation bigint NOT NULL,
  request_key uuid UNIQUE NOT NULL,
  digest_version integer NOT NULL,
  preview_ciphertext bytea,
  request_digest bytea NOT NULL,
  action_type text NOT NULL,
  reason_code text NOT NULL,
  explanation_ciphertext bytea,
  explanation_erase_after timestamptz,
  preview_id uuid UNIQUE NOT NULL,
  preview_expires_at timestamptz NOT NULL,
  expected_ticket_version bigint,
  target_type text NOT NULL,
  target_id text NOT NULL,
  expected_target_version text NOT NULL,
  subject_uuid uuid,
  verified_at timestamptz,
  reauth_ref uuid UNIQUE,
  expected_binding_version text,
  prior_binding_state text,
  proposed_binding_state text,
  prior_user_id text,
  proposed_user_id text,
  selected_hold_id uuid,
  selected_hold_version bigint,
  proof_ref uuid,
  proof_expires_at timestamptz,
  receipt_state text NOT NULL DEFAULT 'previewed',
  authority_receipt_ref text,
  outcome_code text,
  reverses_action_id uuid,
  created_at timestamptz NOT NULL DEFAULT (now()),
  requested_at timestamptz,
  completed_at timestamptz,
  CHECK ((explanation_ciphertext IS NULL) = (explanation_erase_after IS NULL)),
  CHECK (grant_version > 0 AND session_generation > 0 AND digest_version > 0 AND octet_length(request_digest) = 32),
  CHECK ((receipt_state IN ('previewed','pending')) = (preview_ciphertext IS NOT NULL) AND (preview_ciphertext IS NULL OR octet_length(preview_ciphertext) > 0)),
  CHECK (length(btrim(reason_code)) > 0 AND length(btrim(target_id)) > 0 AND length(btrim(expected_target_version)) > 0),
  CHECK ((receipt_state IN ('previewed','pending')) = (completed_at IS NULL)),
  CHECK (receipt_state <> 'previewed' OR requested_at IS NULL),
  CHECK (action_type IN ('revoke_sessions','connect','disconnect','reconnect','replace_login','hide','restore','edit_profile','change_type','change_handle','deactivate_account','reactivate_account','schedule_account_deletion','cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed','publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','verify','revoke_verification')),
  CHECK ((ticket_id IS NULL) = (expected_ticket_version IS NULL)),
  CHECK (subject_uuid IS NULL OR subject_uuid::text = target_id),
  CHECK (action_type NOT IN ('connect','disconnect','reconnect','replace_login','deactivate_account','reactivate_account','schedule_account_deletion','cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed','publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','verify','revoke_verification') OR (target_type = 'account' AND subject_uuid IS NOT NULL)),
  CHECK (action_type NOT IN ('deactivate_account','reactivate_account','schedule_account_deletion','cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed','publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed') OR receipt_state NOT IN ('pending','applied') OR (reauth_ref IS NOT NULL AND verified_at >= created_at AND requested_at < verified_at + interval '5 minutes')),
  CHECK (action_type NOT IN ('connect','disconnect','reconnect','replace_login','deactivate_account','reactivate_account','schedule_account_deletion','cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed','publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed') OR receipt_state <> 'applied' OR (authority_receipt_ref IS NOT NULL AND length(btrim(authority_receipt_ref)) > 0)),
  CHECK (action_type NOT IN ('invite','cancel_invite','approve_outreach')),
  CHECK (receipt_state IN ('previewed','pending','applied','rejected','cancelled','expired')),
  CHECK (expected_ticket_version > 0),
  CHECK (preview_expires_at > created_at AND (requested_at IS NULL OR (requested_at >= created_at AND requested_at < preview_expires_at))),
  CHECK (receipt_state NOT IN ('pending','applied') OR (verified_at IS NOT NULL AND requested_at IS NOT NULL AND verified_at <= requested_at)),
  CHECK (completed_at IS NULL OR completed_at >= COALESCE(requested_at, created_at)),
  CHECK ((action_type = 'restore') = (selected_hold_id IS NOT NULL) AND (selected_hold_id IS NULL) = (selected_hold_version IS NULL)),
  CHECK (selected_hold_version > 0),
  CHECK (action_type NOT IN ('hide','restore') OR (target_type IN ('profile','list','guide','recommendation') AND subject_uuid IS NOT NULL)),
  CHECK (reverses_action_id IS NULL OR reverses_action_id <> id),
  CHECK (CASE WHEN action_type IN ('connect','disconnect','reconnect','replace_login') THEN num_nonnulls(expected_binding_version,prior_binding_state,proposed_binding_state) = 3 AND length(btrim(expected_binding_version)) > 0 ELSE num_nonnulls(expected_binding_version,prior_binding_state,proposed_binding_state,prior_user_id,proposed_user_id) = 0 END),
  CHECK (length(btrim(prior_user_id)) > 0 AND length(btrim(proposed_user_id)) > 0),
  CHECK (action_type <> 'connect' OR (prior_binding_state = 'assignable' AND proposed_binding_state = 'connected' AND prior_user_id IS NULL AND proposed_user_id IS NOT NULL)),
  CHECK (action_type <> 'disconnect' OR (prior_binding_state = 'connected' AND proposed_binding_state = 'disconnected' AND prior_user_id IS NOT NULL AND proposed_user_id IS NULL)),
  CHECK (action_type <> 'reconnect' OR (prior_binding_state = 'disconnected' AND proposed_binding_state = 'connected' AND num_nonnulls(prior_user_id,proposed_user_id) = 2 AND prior_user_id = proposed_user_id)),
  CHECK (action_type <> 'replace_login' OR (prior_binding_state IN ('connected','disconnected') AND proposed_binding_state = 'connected' AND num_nonnulls(prior_user_id,proposed_user_id) = 2 AND prior_user_id <> proposed_user_id)),
  CHECK (action_type NOT IN ('connect','disconnect','reconnect','replace_login') OR receipt_state NOT IN ('pending','applied') OR (requested_at < verified_at + interval '5 minutes' AND (reauth_ref IS NULL OR verified_at >= created_at))),
  CHECK ((action_type IN ('connect','reconnect','replace_login')) = (proof_ref IS NOT NULL)),
  CHECK ((proof_ref IS NULL) = (proof_expires_at IS NULL)),
  CHECK (proof_ref IS NULL OR (proof_expires_at > created_at AND (requested_at IS NULL OR requested_at < proof_expires_at))),
  CHECK (action_type <> 'revoke_sessions' OR target_type = 'user'),
  CHECK (action_type NOT IN ('edit_profile','change_type','change_handle') OR (target_type = 'account' AND subject_uuid IS NOT NULL))
);

CREATE TABLE ops.audit_events (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  environment text NOT NULL,
  actor text NOT NULL,
  actor_grant_id uuid,
  action_id uuid,
  ticket_id uuid,
  request_id uuid NOT NULL,
  request_key uuid UNIQUE,
  payload_digest bytea,
  hold_id uuid,
  hold_version bigint,
  review_due_at timestamptz,
  event_type text NOT NULL,
  target_type text,
  account_scope_ref bytea,
  user_scope_ref bytea,
  target_ref text,
  reason_code text,
  outcome_code text NOT NULL,
  prior_state_code text,
  resulting_state_code text,
  occurred_at timestamptz NOT NULL DEFAULT (now()),
  CHECK (actor IN ('founder','operator','requester','system','unidentified')),
  CHECK (actor <> 'founder' OR actor_grant_id IS NOT NULL),
  CHECK (event_type <> 'decision_applied' OR action_id IS NOT NULL),
  CHECK ((event_type = 'hold_reviewed' AND num_nonnulls(request_key,payload_digest,hold_id,hold_version,review_due_at) = 5 AND actor = 'founder' AND action_id IS NULL AND reason_code IS NOT NULL AND length(btrim(reason_code)) > 0 AND outcome_code = 'renewed' AND octet_length(payload_digest) = 32 AND hold_version > 0 AND review_due_at > occurred_at) OR (event_type <> 'hold_reviewed' AND num_nonnulls(request_key,payload_digest,hold_id,hold_version,review_due_at) = 0))
);

CREATE TABLE ops.job_runs (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  environment text NOT NULL,
  job_key text NOT NULL,
  state text NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  processed_count integer,
  failed_count integer,
  skipped_count integer,
  error_code text,
  reference uuid UNIQUE NOT NULL DEFAULT (gen_random_uuid()),
  CHECK (state IN ('running','succeeded','partial','failed','paused')),
  CHECK (finished_at IS NULL OR finished_at >= started_at),
  CHECK (state IN ('running','paused') OR finished_at IS NOT NULL),
  CHECK (processed_count >= 0 AND failed_count >= 0 AND skipped_count >= 0)
);

CREATE UNIQUE INDEX admin_one_current_founder ON ops.admin_grants (environment, (CASE WHEN revoked_at IS NULL THEN 1 ELSE NULL END));

CREATE INDEX ON ops.admin_sessions (grant_id, revoked_at, expires_at);

CREATE UNIQUE INDEX session_exact_grant_version ON ops.admin_sessions (id, grant_id, grant_version, generation);

CREATE INDEX ON ops.auth_attempts (expires_at);

CREATE INDEX ON ops.actions (ticket_id, created_at);

CREATE INDEX ON ops.actions (target_type, target_id, created_at);

CREATE INDEX ON ops.actions (receipt_state, requested_at);

CREATE UNIQUE INDEX pending_transfer_account ON ops.actions (subject_uuid, (CASE WHEN receipt_state = 'pending' AND expected_binding_version IS NOT NULL THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX pending_transfer_prior_user ON ops.actions (prior_user_id, (CASE WHEN receipt_state = 'pending' THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX pending_transfer_proposed_user ON ops.actions (proposed_user_id, (CASE WHEN receipt_state = 'pending' THEN 1 ELSE NULL END));

CREATE INDEX ON ops.actions (explanation_erase_after);

CREATE UNIQUE INDEX one_specific_restore ON ops.actions (id, selected_hold_id, selected_hold_version);

CREATE UNIQUE INDEX one_grant_per_identity_proof ON ops.actions (proof_ref, (CASE WHEN receipt_state IN ('pending','applied') THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX one_applied_link_per_receipt ON ops.actions (authority_receipt_ref, (CASE WHEN action_type IN ('connect','disconnect','reconnect','replace_login') AND receipt_state = 'applied' THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX ON ops.actions (id, expected_target_version);

CREATE UNIQUE INDEX actions_exact_reauth ON ops.actions (id, actor_grant_id, grant_version, session_id, session_generation, action_type, target_id, preview_id);

CREATE UNIQUE INDEX actions_exact_decision ON ops.actions (id, action_type, receipt_state, subject_uuid, target_type);

CREATE UNIQUE INDEX actions_exact_authority_receipt ON ops.actions (id, action_type, receipt_state, subject_uuid, authority_receipt_ref);

CREATE INDEX ON ops.audit_events (occurred_at, id);

CREATE INDEX ON ops.audit_events (actor_grant_id, occurred_at);

CREATE INDEX ON ops.audit_events (account_scope_ref, occurred_at, id);

CREATE INDEX ON ops.audit_events (user_scope_ref, occurred_at, id);

CREATE INDEX ON ops.audit_events (target_type, target_ref, occurred_at);

CREATE INDEX ON ops.audit_events (ticket_id, occurred_at);

CREATE INDEX ON ops.audit_events (request_id);

CREATE UNIQUE INDEX ON ops.audit_events (id, hold_id, hold_version, review_due_at);

CREATE UNIQUE INDEX ON ops.audit_events (hold_id, hold_version);

CREATE UNIQUE INDEX audit_one_applied_per_action ON ops.audit_events (action_id, (CASE WHEN event_type = 'decision_applied' THEN 1 ELSE NULL END));

CREATE INDEX ON ops.job_runs (environment, job_key, started_at);

CREATE INDEX ON ops.job_runs (environment, job_key, state, finished_at);

ALTER TABLE ops.admin_sessions ADD FOREIGN KEY (grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.auth_attempts ADD FOREIGN KEY (grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.auth_attempts ADD FOREIGN KEY (session_id, grant_id, grant_version, session_generation) REFERENCES ops.admin_sessions (id, grant_id, grant_version, generation) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.auth_attempts ADD FOREIGN KEY (action_id, grant_id, grant_version, session_id, session_generation, bound_action_type, bound_target_id, bound_preview_id) REFERENCES ops.actions (id, actor_grant_id, grant_version, session_id, session_generation, action_type, target_id, preview_id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.actions ADD FOREIGN KEY (actor_grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.actions ADD FOREIGN KEY (reverses_action_id) REFERENCES ops.actions (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.audit_events ADD FOREIGN KEY (actor_grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.audit_events ADD FOREIGN KEY (action_id) REFERENCES ops.actions (id) DEFERRABLE INITIALLY IMMEDIATE;

-- A revoked or replaced grant cannot create a new session or complete a
-- callback. Existing rows must still be revocable after the grant has ended.
CREATE FUNCTION ops.guard_admin_session() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.grant_id, NEW.grant_version, NEW.started_at, NEW.expires_at)
       IS DISTINCT FROM (OLD.id, OLD.grant_id, OLD.grant_version, OLD.started_at, OLD.expires_at)
       OR NEW.generation NOT BETWEEN OLD.generation AND OLD.generation + 1
       OR (NEW.generation = OLD.generation) <> (NEW.token_digest = OLD.token_digest)
       OR NEW.verified_at < OLD.verified_at OR NEW.last_activity_at < OLD.last_activity_at
       OR (NEW.generation = OLD.generation AND NEW.verified_at <> OLD.verified_at)
       OR (OLD.revoked_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) THEN
      RAISE EXCEPTION 'Invalid session rotation' USING ERRCODE='23514';
    END IF;
    IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  PERFORM 1 FROM ops.admin_grants
    WHERE id=NEW.grant_id AND version=NEW.grant_version AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive grant' USING ERRCODE='23514'; END IF;
  IF TG_OP = 'UPDATE' AND least(OLD.idle_expires_at,OLD.expires_at) <= clock_timestamp() THEN
    RAISE EXCEPTION 'Expired session' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_admin_session() FROM PUBLIC;

CREATE TRIGGER guard_admin_session BEFORE INSERT OR UPDATE ON ops.admin_sessions
  FOR EACH ROW EXECUTE FUNCTION ops.guard_admin_session();

-- Only the one-way consume transition can change a live attempt. Failed
-- exchanges consume the attempt too. Expiry and quarantine DELETE the row.
CREATE FUNCTION ops.guard_auth_attempt() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  session_deadline timestamptz;
  preview_deadline timestamptz;
  checked_at timestamptz;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Attempt must start unspent' USING ERRCODE='23514';
    END IF;
  ELSIF OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL
      OR (to_jsonb(NEW) - 'consumed_at' - 'verifier_ciphertext')
         <> (to_jsonb(OLD) - 'consumed_at' - 'verifier_ciphertext') THEN
    RAISE EXCEPTION 'Attempt already spent or changed' USING ERRCODE='23514';
  END IF;

  PERFORM 1 FROM ops.admin_grants
    WHERE id=NEW.grant_id AND version=NEW.grant_version AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive grant' USING ERRCODE='23514'; END IF;
  IF NEW.session_id IS NOT NULL THEN
    SELECT least(idle_expires_at,expires_at) INTO session_deadline FROM ops.admin_sessions
      WHERE id=NEW.session_id AND generation=NEW.session_generation AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive session' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.action_id IS NOT NULL THEN
    SELECT preview_expires_at INTO preview_deadline FROM ops.actions
      WHERE id=NEW.action_id AND receipt_state='previewed' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive preview' USING ERRCODE='23514'; END IF;
  END IF;
  -- A WHERE clause on a locking SELECT can be evaluated before it waits.
  checked_at := clock_timestamp();
  IF session_deadline <= checked_at OR preview_deadline <= checked_at THEN
    RAISE EXCEPTION 'Expired authorization context' USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.expires_at <= checked_at OR NEW.consumed_at > checked_at) THEN
    RAISE EXCEPTION 'Invalid attempt clock' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_auth_attempt() FROM PUBLIC;

CREATE TRIGGER guard_auth_attempt BEFORE INSERT OR UPDATE ON ops.auth_attempts
  FOR EACH ROW EXECUTE FUNCTION ops.guard_auth_attempt();

-- Check the live grant and session at reservation and dispatch. A permanent
-- FK here would prevent expiring old sessions. Pending reconciliation and
-- erasure of resolved payloads must continue even after access is revoked.
CREATE FUNCTION ops.guard_action() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  session_clock timestamptz;
  session_deadline timestamptz;
  challenge_deadline timestamptz;
  checked_at timestamptz;
  party text;
  changes constant text[] := ARRAY['receipt_state','preview_ciphertext','session_generation',
    'verified_at','reauth_ref','requested_at','authority_receipt_ref','outcome_code','completed_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_state <> 'previewed' OR NEW.reauth_ref IS NOT NULL
       OR NEW.verified_at IS NOT NULL OR NEW.authority_receipt_ref IS NOT NULL THEN
      RAISE EXCEPTION 'Reserve a preview first' USING ERRCODE='23514';
    END IF;
  ELSE
    IF OLD.receipt_state NOT IN ('previewed','pending') THEN
      IF NEW.explanation_ciphertext IS NULL AND
         (to_jsonb(NEW) - 'explanation_ciphertext' - 'explanation_erase_after') =
         (to_jsonb(OLD) - 'explanation_ciphertext' - 'explanation_erase_after') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Resolved decision' USING ERRCODE='23514';
    END IF;
    IF (to_jsonb(NEW) - changes) <> (to_jsonb(OLD) - changes)
       OR (NEW.preview_ciphertext IS NOT NULL AND NEW.preview_ciphertext IS DISTINCT FROM OLD.preview_ciphertext)
       OR (OLD.authority_receipt_ref IS NOT NULL AND NEW.authority_receipt_ref IS DISTINCT FROM OLD.authority_receipt_ref) THEN
      RAISE EXCEPTION 'Frozen preview changed' USING ERRCODE='23514';
    END IF;
    IF OLD.receipt_state = 'pending' THEN
      IF NEW.receipt_state NOT IN ('rejected','applied') OR
         (NEW.session_generation,NEW.verified_at,NEW.reauth_ref,NEW.requested_at) IS DISTINCT FROM
         (OLD.session_generation,OLD.verified_at,OLD.reauth_ref,OLD.requested_at) THEN
        RAISE EXCEPTION 'Pending dispatch must reconcile' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.receipt_state IN ('expired','cancelled','rejected') THEN
      IF (NEW.session_generation,NEW.verified_at,NEW.reauth_ref) IS DISTINCT FROM
         (OLD.session_generation,OLD.verified_at,OLD.reauth_ref) THEN
        RAISE EXCEPTION 'Cannot rebind an ended preview' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    -- In a deferred-FK transaction consume the exact attempt, rotate the
    -- session, rebind this preview, then delete old attempts before commit.
    -- Confirmation is a separate step. No dispatch on a Google return.
    IF NEW.session_generation <> OLD.session_generation OR NEW.reauth_ref IS DISTINCT FROM OLD.reauth_ref THEN
      SELECT a.expires_at INTO challenge_deadline FROM ops.auth_attempts a WHERE a.id=NEW.reauth_ref
        AND a.purpose='reauthenticate' AND a.action_id=OLD.id AND a.session_id=OLD.session_id
        AND a.grant_id=OLD.actor_grant_id AND a.grant_version=OLD.grant_version
        AND a.session_generation=OLD.session_generation AND a.bound_preview_id=OLD.preview_id
        AND a.bound_action_type=OLD.action_type AND a.bound_target_id=OLD.target_id
        AND a.consumed_at IS NOT NULL FOR SHARE;
      IF NOT FOUND OR NEW.receipt_state <> 'previewed' OR NEW.session_generation <> OLD.session_generation + 1 THEN
        RAISE EXCEPTION 'Wrong confirmation intent' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;

  SELECT s.verified_at,least(s.idle_expires_at,s.expires_at)
    INTO session_clock,session_deadline FROM ops.admin_grants g
    JOIN ops.admin_sessions s ON s.grant_id=g.id AND s.grant_version=g.version
    WHERE g.id=NEW.actor_grant_id AND g.version=NEW.grant_version AND g.revoked_at IS NULL
      AND s.id=NEW.session_id AND s.generation=NEW.session_generation AND s.revoked_at IS NULL
    FOR SHARE OF g,s;
  IF NOT FOUND OR
     ((NEW.receipt_state <> 'previewed' OR NEW.reauth_ref IS NOT NULL) AND
       NEW.verified_at IS DISTINCT FROM session_clock) THEN
    RAISE EXCEPTION 'Invalid decision authority' USING ERRCODE='23514';
  END IF;

  -- The unique indexes handle equal columns. Serialize crossed roles too
  -- (one command's previous user is another's proposed user). Identity must
  -- also reserve these parties against its independent public command path.
  IF NEW.expected_binding_version IS NOT NULL AND NEW.receipt_state IN ('pending','applied') THEN
    IF current_setting('transaction_isolation') = 'repeatable read' THEN
      RAISE EXCEPTION 'Transfer requires read committed or serializable isolation' USING ERRCODE='23514';
    END IF;
    FOR party IN SELECT DISTINCT u FROM unnest(ARRAY[NEW.prior_user_id,NEW.proposed_user_id]) u
        WHERE u IS NOT NULL ORDER BY u LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('ops.transfer:' || party,0));
    END LOOP;
    IF EXISTS (SELECT 1 FROM ops.actions a WHERE a.receipt_state='pending'
        AND a.expected_binding_version IS NOT NULL AND a.id<>NEW.id
        AND (a.subject_uuid=NEW.subject_uuid OR a.prior_user_id IN (NEW.prior_user_id,NEW.proposed_user_id)
          OR a.proposed_user_id IN (NEW.prior_user_id,NEW.proposed_user_id))) THEN
      RAISE EXCEPTION 'Unresolved transfer' USING ERRCODE='23514';
    END IF;
  END IF;

  -- requested_at is the dispatch request time, which can precede a lock wait.
  -- Sample the database clock only after all row and party locks are held.
  checked_at := clock_timestamp();
  IF session_clock > checked_at OR session_deadline <= checked_at
     OR challenge_deadline <= checked_at OR NEW.preview_expires_at <= checked_at THEN
    RAISE EXCEPTION 'Invalid decision authority' USING ERRCODE='23514';
  END IF;
  IF NEW.receipt_state IN ('pending','applied') AND
     (NEW.requested_at > checked_at OR NEW.proof_expires_at <= checked_at
      OR (NEW.action_type <> 'edit_profile' AND session_clock + interval '5 minutes' <= checked_at)) THEN
    RAISE EXCEPTION 'Decision proof expired' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_action() FROM PUBLIC;

-- Validate after unique index insertion. Another transaction can hold the same
-- account or proof for a different user and roll back only after expiry.
-- This guard does not rewrite NEW. An exception rolls back the entire statement.
CREATE TRIGGER guard_action AFTER INSERT OR UPDATE ON ops.actions
  FOR EACH ROW EXECUTE FUNCTION ops.guard_action();

REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ops FROM PUBLIC;
