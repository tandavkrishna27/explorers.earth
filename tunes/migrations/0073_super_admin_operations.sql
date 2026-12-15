-- Support, moderation and account receipts. There is no foreign key to a
-- live public record. Keep decisions and histories through targeted erasure.
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON FUNCTIONS FROM PUBLIC;

CREATE TABLE ops.tickets (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  reference uuid UNIQUE NOT NULL DEFAULT (gen_random_uuid()),
  source text NOT NULL,
  type text NOT NULL,
  subject_ciphertext bytea,
  last_requester_at timestamptz,
  last_reviewed_version bigint NOT NULL DEFAULT 0,
  priority text NOT NULL DEFAULT 'routine',
  status text NOT NULL DEFAULT 'new',
  escalated boolean NOT NULL DEFAULT false,
  target_type text,
  target_id text,
  target_version text,
  profile_request_kind text,
  submitted_account_id uuid,
  submitted_publication_id uuid,
  primary_ticket_id uuid,
  received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT (now()),
  first_review_due_at timestamptz NOT NULL,
  first_reviewed_at timestamptz,
  next_review_at timestamptz,
  preservation_ref uuid UNIQUE,
  preservation_actor_grant_id uuid,
  preservation_started_at timestamptz,
  preservation_review_at timestamptz,
  preservation_released_at timestamptz,
  preservation_released_by uuid,
  resolution_code text,
  resolved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT (now()),
  version bigint NOT NULL DEFAULT 1,
  CHECK (source IN ('manual','contact','dashboard','observation','operation')),
  CHECK (type IN ('account_access','broken_link_or_qr','incorrect_content','harmful_content','technical','appeal','privacy','verification','complaint','feedback','feature_request','other')),
  CHECK (priority IN ('urgent','routine')),
  CHECK (status IN ('new','in_review','waiting','resolved')),
  CHECK (target_type IN ('user','account','profile','list','guide','recommendation','person','media','operation')),
  CHECK ((target_type IS NULL AND target_id IS NULL AND target_version IS NULL) OR (target_type IS NOT NULL AND target_id IS NOT NULL)),
  CHECK (profile_request_kind IN ('claim','correction','removal')),
  CHECK (num_nonnulls(profile_request_kind,submitted_account_id,submitted_publication_id) = 0 OR (source IN ('contact','dashboard') AND num_nonnulls(profile_request_kind,submitted_account_id,submitted_publication_id) = 3)),
  CHECK (primary_ticket_id IS NULL OR primary_ticket_id <> id),
  CHECK (last_reviewed_version BETWEEN 0 AND version),
  CHECK (num_nonnulls(preservation_ref,preservation_actor_grant_id,preservation_started_at,preservation_review_at) IN (0,4)),
  CHECK (preservation_review_at > preservation_started_at),
  CHECK ((preservation_released_at IS NULL AND preservation_released_by IS NULL) OR (preservation_ref IS NOT NULL AND preservation_released_at IS NOT NULL AND preservation_released_by IS NOT NULL AND preservation_released_at >= preservation_started_at)),
  CHECK (version > 0 AND first_review_due_at >= received_at),
  CHECK ((status <> 'waiting' AND NOT escalated) OR next_review_at IS NOT NULL),
  CHECK ((status = 'resolved' AND resolved_at IS NOT NULL AND resolution_code IS NOT NULL AND NOT escalated) OR (status <> 'resolved' AND resolved_at IS NULL AND resolution_code IS NULL))
);

CREATE TABLE ops.ticket_contacts (
  ticket_id uuid PRIMARY KEY,
  auth_user_id text,
  guest_name_ciphertext bytea,
  reply_address_ciphertext bytea,
  acknowledged_sequence bigint,
  address_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT (now()),
  erase_after timestamptz,
  CHECK (auth_user_id IS NOT NULL OR reply_address_ciphertext IS NOT NULL),
  CHECK (guest_name_ciphertext IS NULL OR (auth_user_id IS NULL AND reply_address_ciphertext IS NOT NULL)),
  CHECK (address_verified_at IS NULL OR reply_address_ciphertext IS NOT NULL)
);

CREATE TABLE ops.ticket_messages (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  ticket_id uuid NOT NULL,
  source text NOT NULL,
  sender text NOT NULL,
  sender_grant_id uuid,
  audience text NOT NULL DEFAULT 'internal',
  body_ciphertext bytea,
  opening_intent_digest bytea UNIQUE,
  requester_sequence bigint,
  dedupe_digest bytea UNIQUE NOT NULL,
  payload_digest bytea NOT NULL,
  received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT (now()),
  erase_after timestamptz,
  redacted_at timestamptz,
  CHECK (source IN ('manual','contact','dashboard','observation','operation')),
  CHECK (sender IN ('requester','founder','system')),
  CHECK ((sender = 'founder') = (sender_grant_id IS NOT NULL)),
  CHECK (audience IN ('internal','requester')),
  CHECK ((audience = 'requester') = (requester_sequence IS NOT NULL) AND (requester_sequence IS NULL OR requester_sequence > 0)),
  CHECK (octet_length(opening_intent_digest) = 32),
  CHECK (octet_length(dedupe_digest) = 32 AND octet_length(payload_digest) = 32),
  CHECK ((body_ciphertext IS NULL) = (redacted_at IS NOT NULL))
);

CREATE TABLE ops.ticket_events (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  ticket_id uuid NOT NULL,
  ticket_version bigint NOT NULL,
  actor text NOT NULL,
  actor_grant_id uuid,
  actor_scope_digest bytea NOT NULL,
  request_key uuid NOT NULL,
  payload_digest bytea NOT NULL,
  preservation_ref uuid,
  event_type text NOT NULL,
  previous_status text,
  resulting_status text NOT NULL,
  reason_code text,
  review_due_at timestamptz,
  occurred_at timestamptz NOT NULL DEFAULT (now()),
  CHECK (octet_length(actor_scope_digest) = 32 AND octet_length(payload_digest) = 32),
  CHECK ((event_type IN ('preservation_started','preservation_reviewed','preservation_released')) = (preservation_ref IS NOT NULL)),
  CHECK (preservation_ref IS NULL OR (actor = 'founder' AND review_due_at IS NOT NULL)),
  CHECK (ticket_version > 0 AND actor IN ('requester','founder','system')),
  CHECK ((actor = 'founder') = (actor_grant_id IS NOT NULL)),
  CHECK (previous_status IN ('new','in_review','waiting','resolved')),
  CHECK (resulting_status IN ('new','in_review','waiting','resolved'))
);

CREATE TABLE ops.visibility_holds (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  ticket_id uuid,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  owner_account_id uuid NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  review_event_id uuid UNIQUE,
  reviewed_version bigint,
  imposed_by_action_id uuid UNIQUE NOT NULL,
  impose_type text NOT NULL DEFAULT 'hide',
  release_type text NOT NULL DEFAULT 'restore',
  receipt_state text NOT NULL DEFAULT 'applied',
  reason_code text NOT NULL,
  owner_notice_code text NOT NULL,
  imposed_at timestamptz NOT NULL DEFAULT (now()),
  review_due_at timestamptz NOT NULL,
  released_by_action_id uuid UNIQUE,
  released_at timestamptz,
  CHECK (target_type IN ('profile','list','guide','recommendation')),
  CHECK (version > 0 AND ((version = 1 AND num_nonnulls(review_event_id,reviewed_version) = 0) OR (version > 1 AND num_nonnulls(review_event_id,reviewed_version) = 2 AND reviewed_version = version - 1))),
  CHECK (impose_type = 'hide' AND release_type = 'restore' AND receipt_state = 'applied'),
  CHECK (review_due_at > imposed_at),
  CHECK ((released_by_action_id IS NULL) = (released_at IS NULL)),
  CHECK (released_at IS NULL OR released_at >= imposed_at),
  CHECK (released_by_action_id IS NULL OR released_by_action_id <> imposed_by_action_id)
);

CREATE TABLE ops.account_lifecycle_reviews (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  account_id uuid NOT NULL,
  transition text NOT NULL,
  action_id uuid UNIQUE,
  receipt_state text NOT NULL DEFAULT 'applied',
  authority_receipt_ref text UNIQUE NOT NULL,
  operation_ref uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  eligible_at timestamptz,
  prior_id uuid UNIQUE,
  prior_operation_ref uuid,
  prior_transition text,
  prior_at timestamptz,
  CHECK (receipt_state = 'applied'),
  CHECK ((transition IN ('deactivate_account','reactivate_account','schedule_account_deletion','cancel_account_deletion') AND action_id IS NOT NULL) OR (transition IN ('finalization_started','deletion_completed') AND action_id IS NULL)),
  CHECK ((num_nonnulls(prior_id,prior_transition,prior_at) = 0 AND transition = 'deactivate_account') OR (num_nonnulls(prior_id,prior_transition,prior_at) = 3 AND prior_id <> id AND occurred_at > prior_at)),
  CHECK ((prior_id IS NULL) = (prior_operation_ref IS NULL)),
  CHECK (transition NOT IN ('cancel_account_deletion','finalization_started','deletion_completed') OR operation_ref = prior_operation_ref),
  CHECK (prior_id IS NULL OR (transition = 'deactivate_account' AND prior_transition = 'reactivate_account') OR (transition IN ('reactivate_account','schedule_account_deletion') AND prior_transition IN ('deactivate_account','cancel_account_deletion')) OR (transition IN ('cancel_account_deletion','finalization_started') AND prior_transition = 'schedule_account_deletion') OR (transition = 'deletion_completed' AND prior_transition = 'finalization_started')),
  CHECK ((transition = 'schedule_account_deletion') = (eligible_at IS NOT NULL)),
  CHECK (eligible_at IS NULL OR eligible_at = occurred_at + interval '720 hours'),
  CHECK (transition <> 'finalization_started' OR occurred_at >= prior_at + interval '720 hours')
);

CREATE TABLE ops.account_suspensions (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  account_id uuid NOT NULL,
  suspended_by_action_id uuid UNIQUE NOT NULL,
  suspend_type text NOT NULL DEFAULT 'suspend',
  receipt_state text NOT NULL DEFAULT 'applied',
  suspension_ref text UNIQUE NOT NULL,
  suspended_at timestamptz NOT NULL,
  review_due_at timestamptz NOT NULL,
  owner_notice_code text NOT NULL,
  reinstated_by_action_id uuid UNIQUE,
  reinstate_type text NOT NULL DEFAULT 'reinstate',
  reinstatement_ref text UNIQUE,
  reinstated_at timestamptz,
  CHECK (receipt_state = 'applied' AND suspend_type = 'suspend' AND reinstate_type = 'reinstate'),
  CHECK (review_due_at > suspended_at),
  CHECK (num_nonnulls(reinstated_by_action_id,reinstatement_ref,reinstated_at) IN (0,3)),
  CHECK (reinstated_at IS NULL OR (reinstated_at >= suspended_at AND reinstatement_ref <> suspension_ref))
);

CREATE TABLE ops.profile_provenance (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  account_id uuid NOT NULL,
  event_type text NOT NULL,
  action_id uuid UNIQUE,
  receipt_state text NOT NULL DEFAULT 'applied',
  authority_receipt_ref text UNIQUE NOT NULL,
  source_kind text NOT NULL,
  source_ref uuid NOT NULL,
  purpose_code text NOT NULL,
  reviewed_source_ref uuid,
  publication_id uuid UNIQUE,
  profile_revision text NOT NULL,
  occurred_at timestamptz NOT NULL,
  prior_id uuid UNIQUE,
  prior_event_type text,
  prior_revision text,
  prior_at timestamptz,
  claim_ref uuid UNIQUE,
  CHECK (source_kind IN ('public_source','permission','referral','identity','correction','removal','claim')),
  CHECK (receipt_state = 'applied' AND length(btrim(profile_revision)) > 0),
  CHECK ((event_type IN ('create_draft','review_unclaimed','publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','archive_draft') AND action_id IS NOT NULL) OR (event_type IN ('identity_import','claim_completed') AND action_id IS NULL)),
  CHECK ((event_type IN ('create_draft','identity_import') AND num_nonnulls(prior_id,prior_event_type,prior_revision,prior_at) = 0) OR (event_type NOT IN ('create_draft','identity_import') AND num_nonnulls(prior_id,prior_event_type,prior_revision,prior_at) = 4 AND prior_id <> id AND occurred_at > prior_at)),
  CHECK (prior_event_type NOT IN ('claim_completed','remove_unclaimed','archive_draft')),
  CHECK (event_type <> 'unpublish_unclaimed' OR prior_event_type = 'publish_unclaimed'),
  CHECK (prior_event_type <> 'publish_unclaimed' OR event_type IN ('unpublish_unclaimed','correct_unclaimed','remove_unclaimed','claim_completed')),
  CHECK ((event_type = 'publish_unclaimed') = (publication_id IS NOT NULL)),
  CHECK ((event_type = 'publish_unclaimed') = (reviewed_source_ref IS NOT NULL)),
  CHECK (event_type <> 'publish_unclaimed' OR (prior_event_type = 'review_unclaimed' AND reviewed_source_ref = source_ref)),
  CHECK ((event_type = 'claim_completed') = (claim_ref IS NOT NULL)),
  CHECK (event_type <> 'claim_completed' OR (prior_event_type = 'publish_unclaimed' AND source_kind = 'claim')),
  CHECK (length(btrim(authority_receipt_ref)) > 0)
);

CREATE TABLE ops.account_history (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  source_namespace text NOT NULL,
  recovery_outcome text,
  source_event_ref uuid NOT NULL,
  actor text NOT NULL,
  actor_user_ref bytea,
  account_scope_ref bytea,
  user_scope_ref bytea,
  event_type text NOT NULL,
  resource_ref uuid,
  previous_member_ref bytea,
  next_member_ref bytea,
  occurred_at timestamptz NOT NULL,
  erase_after timestamptz NOT NULL,
  CHECK (actor IN ('user','system') AND (actor = 'user') = (actor_user_ref IS NOT NULL)),
  CHECK (source_namespace ~ '^[a-z][a-z0-9_.-]{0,62}$'),
  CHECK ((event_type = 'recovery') = (recovery_outcome IS NOT NULL) AND (recovery_outcome IS NULL OR recovery_outcome IN ('succeeded','failed'))),
  CHECK (event_type IN ('recovery','sign_in','sign_out','login_updated','profile_updated','handle_changed','type_changed','onboarding_completed','content_created','content_updated','content_archived','published','unpublished','member_added','member_removed','membership_changed','ownership_changed','claim_completed','owner_deactivated','owner_reactivated','owner_deletion_scheduled','owner_deletion_cancelled','deletion_completed')),
  CHECK ((event_type = 'recovery' AND user_scope_ref IS NOT NULL AND account_scope_ref IS NOT NULL AND resource_ref IS NULL) OR (event_type IN ('sign_in','sign_out','login_updated') AND user_scope_ref IS NOT NULL AND account_scope_ref IS NULL AND resource_ref IS NULL) OR (event_type NOT IN ('recovery','sign_in','sign_out','login_updated') AND account_scope_ref IS NOT NULL AND user_scope_ref IS NULL)),
  CHECK (octet_length(user_scope_ref) = 32 AND octet_length(account_scope_ref) = 32 AND octet_length(actor_user_ref) = 32 AND octet_length(previous_member_ref) = 32 AND octet_length(next_member_ref) = 32),
  CHECK (user_scope_ref IS NULL OR actor <> 'user' OR user_scope_ref = actor_user_ref),
  CHECK ((event_type IN ('member_added','claim_completed') AND previous_member_ref IS NULL AND next_member_ref IS NOT NULL) OR (event_type = 'member_removed' AND previous_member_ref IS NOT NULL AND next_member_ref IS NULL) OR (event_type IN ('membership_changed','ownership_changed') AND num_nonnulls(previous_member_ref,next_member_ref) > 0) OR (event_type NOT IN ('member_added','member_removed','membership_changed','ownership_changed','claim_completed') AND num_nonnulls(previous_member_ref,next_member_ref) = 0)),
  CHECK (event_type <> 'ownership_changed' OR previous_member_ref IS DISTINCT FROM next_member_ref),
  CHECK (erase_after > occurred_at AND erase_after <= occurred_at + interval '8760 hours')
);

CREATE TABLE ops.account_verifications (
  id uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  account_id uuid NOT NULL,
  verified_by_action_id uuid UNIQUE NOT NULL,
  evidence_ref uuid,
  evidence_erased_at timestamptz,
  invalidation_event_ref uuid UNIQUE,
  target_type text NOT NULL DEFAULT 'account',
  verify_type text NOT NULL DEFAULT 'verify',
  receipt_state text NOT NULL DEFAULT 'applied',
  verified_at timestamptz NOT NULL,
  revoked_by_action_id uuid UNIQUE,
  revoke_type text NOT NULL DEFAULT 'revoke_verification',
  revoked_at timestamptz,
  CHECK (target_type = 'account' AND verify_type = 'verify' AND revoke_type = 'revoke_verification' AND receipt_state = 'applied'),
  CHECK ((evidence_ref IS NULL) = (evidence_erased_at IS NOT NULL)),
  CHECK (evidence_erased_at IS NULL OR evidence_erased_at >= verified_at),
  CHECK (num_nonnulls(revoked_by_action_id,invalidation_event_ref) = CASE WHEN revoked_at IS NULL THEN 0 ELSE 1 END),
  CHECK (revoked_at IS NULL OR revoked_at >= verified_at)
);

CREATE INDEX ON ops.tickets (status, priority, first_review_due_at, id);

CREATE INDEX ON ops.tickets (next_review_at, id);

CREATE INDEX ON ops.tickets (target_type, target_id, received_at);

CREATE INDEX ON ops.tickets (submitted_account_id, submitted_publication_id);

CREATE INDEX ON ops.tickets (primary_ticket_id);

CREATE INDEX ON ops.ticket_contacts (auth_user_id, created_at);

CREATE INDEX ON ops.ticket_contacts (erase_after);

CREATE INDEX ON ops.ticket_messages (ticket_id, audience, created_at, id);

CREATE UNIQUE INDEX ON ops.ticket_messages (ticket_id, requester_sequence);

CREATE UNIQUE INDEX one_opening_per_ticket ON ops.ticket_messages (ticket_id, (CASE WHEN opening_intent_digest IS NOT NULL THEN 1 ELSE NULL END));

CREATE INDEX ON ops.ticket_messages (erase_after);

CREATE UNIQUE INDEX ON ops.ticket_events (ticket_id, ticket_version);

CREATE UNIQUE INDEX ON ops.ticket_events (actor_scope_digest, request_key);

CREATE UNIQUE INDEX ON ops.ticket_events (actor_grant_id, request_key);

CREATE INDEX ON ops.ticket_events (event_type, occurred_at);

CREATE INDEX ON ops.visibility_holds (target_type, target_id, released_at);

CREATE INDEX ON ops.visibility_holds (owner_account_id, released_at);

CREATE INDEX ON ops.visibility_holds (released_at, review_due_at);

CREATE UNIQUE INDEX one_account_lifecycle_origin ON ops.account_lifecycle_reviews (account_id, (CASE WHEN prior_id IS NULL THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX one_lifecycle_schedule_per_operation ON ops.account_lifecycle_reviews (operation_ref, (CASE WHEN transition = 'schedule_account_deletion' THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX account_lifecycle_exact_step ON ops.account_lifecycle_reviews (account_id, id, transition, occurred_at, operation_ref);

CREATE INDEX ON ops.account_lifecycle_reviews (account_id, occurred_at, id);

CREATE INDEX ON ops.account_lifecycle_reviews (transition, eligible_at);

CREATE INDEX ON ops.account_lifecycle_reviews (operation_ref);

CREATE UNIQUE INDEX one_open_account_suspension ON ops.account_suspensions (account_id, (CASE WHEN reinstated_at IS NULL THEN 1 ELSE NULL END));

CREATE INDEX ON ops.account_suspensions (reinstated_at, review_due_at);

CREATE UNIQUE INDEX one_unclaimed_profile_origin ON ops.profile_provenance (account_id, (CASE WHEN prior_id IS NULL THEN 1 ELSE NULL END));

CREATE UNIQUE INDEX profile_exact_step ON ops.profile_provenance (account_id, id, event_type, profile_revision, occurred_at);

CREATE UNIQUE INDEX ON ops.profile_provenance (id, source_ref);

CREATE UNIQUE INDEX ON ops.profile_provenance (account_id, publication_id);

CREATE INDEX ON ops.profile_provenance (account_id, occurred_at, id);

CREATE INDEX ON ops.profile_provenance (event_type, occurred_at);

CREATE INDEX ON ops.account_history (account_scope_ref, occurred_at, id);

CREATE INDEX ON ops.account_history (user_scope_ref, occurred_at, id);

CREATE UNIQUE INDEX ON ops.account_history (source_namespace, source_event_ref);

CREATE INDEX ON ops.account_history (previous_member_ref, occurred_at, id);

CREATE INDEX ON ops.account_history (next_member_ref, occurred_at, id);

CREATE INDEX ON ops.account_history (erase_after);

CREATE UNIQUE INDEX one_current_account_verification ON ops.account_verifications (account_id, (CASE WHEN revoked_at IS NULL THEN 1 ELSE NULL END));

CREATE INDEX ON ops.account_verifications (verified_at, revoked_at);

ALTER TABLE ops.tickets ADD FOREIGN KEY (preservation_actor_grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.tickets ADD FOREIGN KEY (preservation_released_by) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_contacts ADD FOREIGN KEY (ticket_id, acknowledged_sequence) REFERENCES ops.ticket_messages (ticket_id, requester_sequence) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.tickets ADD FOREIGN KEY (primary_ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.tickets ADD FOREIGN KEY (submitted_account_id, submitted_publication_id) REFERENCES ops.profile_provenance (account_id, publication_id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_contacts ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_messages ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_messages ADD FOREIGN KEY (sender_grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_events ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.ticket_events ADD FOREIGN KEY (actor_grant_id) REFERENCES ops.admin_grants (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.actions ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.visibility_holds ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.visibility_holds ADD FOREIGN KEY (imposed_by_action_id, impose_type, receipt_state, target_id, target_type) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, target_type) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.visibility_holds ADD FOREIGN KEY (released_by_action_id, release_type, receipt_state, target_id, target_type) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, target_type) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.visibility_holds ADD FOREIGN KEY (released_by_action_id, id, version) REFERENCES ops.actions (id, selected_hold_id, selected_hold_version) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.audit_events ADD FOREIGN KEY (hold_id) REFERENCES ops.visibility_holds (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.visibility_holds ADD FOREIGN KEY (review_event_id, id, reviewed_version, review_due_at) REFERENCES ops.audit_events (id, hold_id, hold_version, review_due_at) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.audit_events ADD FOREIGN KEY (ticket_id) REFERENCES ops.tickets (id) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_lifecycle_reviews ADD FOREIGN KEY (action_id, transition, receipt_state, account_id, authority_receipt_ref) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, authority_receipt_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_lifecycle_reviews ADD FOREIGN KEY (account_id, prior_id, prior_transition, prior_at, prior_operation_ref) REFERENCES ops.account_lifecycle_reviews (account_id, id, transition, occurred_at, operation_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_suspensions ADD FOREIGN KEY (suspended_by_action_id, suspend_type, receipt_state, account_id, suspension_ref) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, authority_receipt_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_suspensions ADD FOREIGN KEY (reinstated_by_action_id, reinstate_type, receipt_state, account_id, reinstatement_ref) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, authority_receipt_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.profile_provenance ADD FOREIGN KEY (action_id, event_type, receipt_state, account_id, authority_receipt_ref) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, authority_receipt_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.profile_provenance ADD FOREIGN KEY (action_id, prior_revision) REFERENCES ops.actions (id, expected_target_version) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.profile_provenance ADD FOREIGN KEY (account_id, prior_id, prior_event_type, prior_revision, prior_at) REFERENCES ops.profile_provenance (account_id, id, event_type, profile_revision, occurred_at) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.profile_provenance ADD FOREIGN KEY (prior_id, reviewed_source_ref) REFERENCES ops.profile_provenance (id, source_ref) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_verifications ADD FOREIGN KEY (verified_by_action_id, verify_type, receipt_state, account_id, target_type) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, target_type) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE ops.account_verifications ADD FOREIGN KEY (revoked_by_action_id, revoke_type, receipt_state, account_id, target_type) REFERENCES ops.actions (id, action_type, receipt_state, subject_uuid, target_type) DEFERRABLE INITIALLY IMMEDIATE;

-- Lock the ticket when grouping or preserving it. Each preservation change
-- must identify the corresponding versioned event, author and review date.
CREATE FUNCTION ops.guard_ticket() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  required_event text;
  required_actor uuid;
BEGIN
  IF NEW.primary_ticket_id IS NOT NULL THEN
    PERFORM 1 FROM ops.tickets WHERE id=NEW.primary_ticket_id AND primary_ticket_id IS NULL FOR UPDATE;
    IF NOT FOUND OR EXISTS (SELECT 1 FROM ops.tickets WHERE primary_ticket_id=NEW.id) THEN
      RAISE EXCEPTION 'Ticket group must have exactly one primary' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.preservation_ref IS NOT NULL THEN
      RAISE EXCEPTION 'Preservation requires a ticket event' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.profile_request_kind,NEW.submitted_account_id,NEW.submitted_publication_id)
      IS DISTINCT FROM (OLD.profile_request_kind,OLD.submitted_account_id,OLD.submitted_publication_id) THEN
    RAISE EXCEPTION 'Submitted context is fixed' USING ERRCODE='23514';
  END IF;
  IF (OLD.preservation_ref IS NOT NULL AND OLD.preservation_released_at IS NULL)
      OR (NEW.preservation_ref IS NOT NULL AND NEW.preservation_released_at IS NULL) THEN
    IF NEW.subject_ciphertext IS DISTINCT FROM OLD.subject_ciphertext THEN
      RAISE EXCEPTION 'Preserved subject' USING ERRCODE='23514';
    END IF;
  END IF;
  IF (OLD.preservation_ref,OLD.preservation_actor_grant_id,OLD.preservation_started_at,
      OLD.preservation_review_at,OLD.preservation_released_at,OLD.preservation_released_by)
     IS NOT DISTINCT FROM
     (NEW.preservation_ref,NEW.preservation_actor_grant_id,NEW.preservation_started_at,
      NEW.preservation_review_at,NEW.preservation_released_at,NEW.preservation_released_by) THEN
    RETURN NEW;
  END IF;
  IF OLD.preservation_ref IS NULL OR OLD.preservation_released_at IS NOT NULL THEN
    IF NEW.preservation_ref IS NOT DISTINCT FROM OLD.preservation_ref OR NEW.preservation_released_at IS NOT NULL THEN
      RAISE EXCEPTION 'New preservation authority required' USING ERRCODE='23514';
    END IF;
    required_event := 'preservation_started';
    required_actor := NEW.preservation_actor_grant_id;
  ELSE
    IF (NEW.preservation_ref,NEW.preservation_actor_grant_id,NEW.preservation_started_at)
       IS DISTINCT FROM (OLD.preservation_ref,OLD.preservation_actor_grant_id,OLD.preservation_started_at) THEN
      RAISE EXCEPTION 'Active preservation may only be reviewed or released' USING ERRCODE='23514';
    END IF;
    required_event := CASE WHEN NEW.preservation_released_at IS NULL THEN 'preservation_reviewed' ELSE 'preservation_released' END;
    required_actor := NEW.preservation_released_by;
  END IF;
  IF NEW.version <> OLD.version+1 OR NOT EXISTS (
    SELECT 1 FROM ops.ticket_events e JOIN ops.admin_grants g ON g.id=e.actor_grant_id
      WHERE e.ticket_id=NEW.id AND e.ticket_version=NEW.version AND e.event_type=required_event
        AND e.preservation_ref=NEW.preservation_ref AND e.review_due_at=NEW.preservation_review_at
        AND g.revoked_at IS NULL AND (required_actor IS NULL OR required_actor=g.id) FOR SHARE OF e,g
  ) THEN
    RAISE EXCEPTION 'Missing preservation event' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_ticket() FROM PUBLIC;

CREATE TRIGGER guard_ticket BEFORE INSERT OR UPDATE ON ops.tickets
  FOR EACH ROW EXECUTE FUNCTION ops.guard_ticket();

-- A requester can acknowledge only its own visible sequence. The composite
-- FK prevents advancing past an actual reply or into a sibling ticket.
CREATE FUNCTION ops.guard_correspondence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  protected boolean;
  thread_id uuid;
BEGIN
  thread_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.ticket_id ELSE OLD.ticket_id END;
  SELECT preservation_ref IS NOT NULL AND preservation_released_at IS NULL INTO protected
    FROM ops.tickets WHERE id=thread_id FOR UPDATE;
  IF TG_OP = 'DELETE' THEN
    IF protected THEN RAISE EXCEPTION 'Preserved correspondence' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ticket_id <> OLD.ticket_id THEN
    RAISE EXCEPTION 'Cannot move correspondence' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME = 'ticket_contacts' THEN
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR coalesce(NEW.acknowledged_sequence,0) < coalesce(OLD.acknowledged_sequence,0)
       OR (protected AND (NEW.guest_name_ciphertext,NEW.reply_address_ciphertext)
           IS DISTINCT FROM (OLD.guest_name_ciphertext,OLD.reply_address_ciphertext)) THEN
      RAISE EXCEPTION 'Invalid requester change' USING ERRCODE='23514';
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF (NEW.opening_intent_digest IS NULL) <> EXISTS (SELECT 1 FROM ops.ticket_messages WHERE ticket_id=thread_id)
       OR (NEW.requester_sequence IS NOT NULL AND NEW.requester_sequence <>
         (SELECT coalesce(max(requester_sequence),0)+1 FROM ops.ticket_messages WHERE ticket_id=thread_id)) THEN
      RAISE EXCEPTION 'Invalid opening or requester sequence' USING ERRCODE='23514';
    END IF;
  ELSIF (to_jsonb(NEW) - 'body_ciphertext' - 'redacted_at' - 'erase_after') <>
        (to_jsonb(OLD) - 'body_ciphertext' - 'redacted_at' - 'erase_after')
        OR (protected AND NEW.body_ciphertext IS DISTINCT FROM OLD.body_ciphertext) THEN
    RAISE EXCEPTION 'Invalid message change' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_correspondence() FROM PUBLIC;

CREATE TRIGGER guard_ticket_contact BEFORE UPDATE OR DELETE ON ops.ticket_contacts
  FOR EACH ROW EXECUTE FUNCTION ops.guard_correspondence();
CREATE TRIGGER guard_ticket_message BEFORE INSERT OR UPDATE OR DELETE ON ops.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION ops.guard_correspondence();

-- A release references the selected version, and is terminal. A renewal can
-- change only the deadline and audit pointers of the still-active version.
CREATE FUNCTION ops.guard_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 OR NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'Expected a new active hold' USING ERRCODE='23514';
    END IF;
  ELSIF OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'Hold already released' USING ERRCODE='23514';
  ELSIF NEW.released_at IS NOT NULL THEN
    IF (to_jsonb(NEW) - 'released_by_action_id' - 'released_at') <>
       (to_jsonb(OLD) - 'released_by_action_id' - 'released_at') THEN
      RAISE EXCEPTION 'Release must preserve reviewed hold' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.version <> OLD.version + 1 OR
      (to_jsonb(NEW) - ARRAY['version','review_event_id','reviewed_version','review_due_at']) <>
      (to_jsonb(OLD) - ARRAY['version','review_event_id','reviewed_version','review_due_at']) THEN
    RAISE EXCEPTION 'Invalid hold review' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.guard_hold() FROM PUBLIC;

CREATE TRIGGER guard_hold BEFORE INSERT OR UPDATE ON ops.visibility_holds
  FOR EACH ROW EXECUTE FUNCTION ops.guard_hold();

-- One audited command drives the guarded update. If a restoration or another
-- renewal won the lock first, reject the audit row as well as the new date.
CREATE FUNCTION ops.apply_hold_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM ops.admin_grants WHERE id=NEW.actor_grant_id AND environment=NEW.environment
    AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive reviewer' USING ERRCODE='23514'; END IF;
  UPDATE ops.visibility_holds SET version=version+1, reviewed_version=version,
      review_event_id=NEW.id, review_due_at=NEW.review_due_at
    WHERE id=NEW.hold_id AND version=NEW.hold_version AND released_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale hold review' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.apply_hold_review() FROM PUBLIC;

CREATE TRIGGER apply_hold_review AFTER INSERT ON ops.audit_events
  FOR EACH ROW WHEN (NEW.event_type='hold_reviewed') EXECUTE FUNCTION ops.apply_hold_review();

REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ops FROM PUBLIC;
