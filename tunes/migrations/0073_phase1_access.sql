-- Expansion only. No backfill, public projection or invitation dispatch.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 0022 already enforces both directions for initial_account_bindings. Include
-- membership-only owners in the same invariant without deleting any history.
LOCK TABLE public.account_memberships, public.initial_account_bindings IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT user_id FROM public.account_memberships WHERE role='owner' GROUP BY user_id HAVING count(*)>1)
    OR EXISTS (SELECT account_id FROM public.account_memberships WHERE role='owner' GROUP BY account_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Resolve conflicting owner memberships before expansion' USING ERRCODE='23505';
  END IF;
  -- The current /me route provisions a new account when no initial binding
  -- exists. Halt for explicit resolution instead of allowing a second owner.
  IF EXISTS (
    SELECT 1 FROM public.account_memberships AS m WHERE m.role='owner' AND NOT EXISTS (
      SELECT 1 FROM public.initial_account_bindings AS b
      WHERE b.account_id=m.account_id AND b.user_id=m.user_id)
  ) THEN
    RAISE EXCEPTION 'Resolve unbound owner memberships before expansion' USING ERRCODE='23514';
  END IF;
END $$;
CREATE UNIQUE INDEX memberships_one_owner ON public.account_memberships(account_id) WHERE role='owner';
CREATE UNIQUE INDEX memberships_one_publisher ON public.account_memberships(user_id) WHERE role='owner';

CREATE TABLE public.content_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  profile_id uuid UNIQUE REFERENCES public.creator_accounts(id),
  collection_id uuid UNIQUE REFERENCES public.collections(id),
  entity_id uuid UNIQUE REFERENCES public.entities(id),
  recommendation_id uuid UNIQUE REFERENCES public.recommendations(id),
  CONSTRAINT target_single_parent CHECK (num_nonnulls(profile_id,collection_id,entity_id,recommendation_id)=1),
  CONSTRAINT target_kind_matches CHECK (
    (kind='profile' AND profile_id IS NOT NULL) OR (kind='collection' AND collection_id IS NOT NULL)
    OR (kind='entity' AND entity_id IS NOT NULL) OR (kind='recommendation' AND recommendation_id IS NOT NULL)),
  UNIQUE(id,kind)
);

CREATE FUNCTION public.guard_phase1_target() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Target identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER content_targets_immutable BEFORE UPDATE ON public.content_targets
  FOR EACH ROW EXECUTE FUNCTION public.guard_phase1_target();

CREATE TABLE public.resource_access (
  target_id uuid PRIMARY KEY REFERENCES public.content_targets(id) ON DELETE CASCADE,
  audience text NOT NULL DEFAULT 'private' CHECK (audience IN ('private','invited','link','public')),
  published_at timestamptz,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
  CHECK (audience IN ('private','invited') OR published_at IS NOT NULL)
);
CREATE FUNCTION public.phase1_default_policy() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  -- Entity rows alone are neutral facts, not publications.
  IF NEW.kind <> 'entity' THEN
    INSERT INTO public.resource_access(target_id) VALUES (NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER content_targets_default_policy AFTER INSERT ON public.content_targets
  FOR EACH ROW EXECUTE FUNCTION public.phase1_default_policy();

CREATE TABLE public.share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id uuid NOT NULL REFERENCES public.resource_access(target_id) ON DELETE CASCADE,
  digest bytea NOT NULL UNIQUE CHECK (octet_length(digest)=32),
  key_version integer NOT NULL CHECK (key_version>0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz CHECK (revoked_at>=issued_at)
);
CREATE UNIQUE INDEX current_view_link ON public.share_links(target_id) WHERE revoked_at IS NULL;

CREATE TABLE public.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id uuid NOT NULL REFERENCES public.resource_access(target_id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('viewer','editor')),
  address_digest bytea NOT NULL CHECK (octet_length(address_digest)=32),
  address_ciphertext bytea CHECK (octet_length(address_ciphertext)>0),
  key_version integer NOT NULL CHECK (key_version>0),
  token_digest bytea UNIQUE CHECK (octet_length(token_digest)=32),
  generation integer NOT NULL DEFAULT 1 CHECK (generation>0),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','declined','revoked','expired')),
  accepted_by text REFERENCES public.auth_user(id),
  CHECK (expires_at>issued_at AND expires_at<=issued_at+interval '336 hours'),
  CHECK (state<>'pending' OR (address_ciphertext IS NOT NULL AND token_digest IS NOT NULL)),
  CHECK ((state='accepted')=(accepted_by IS NOT NULL)),
  UNIQUE(id,target_id,role,accepted_by)
);
CREATE UNIQUE INDEX one_pending ON public.invitations(target_id,address_digest,role) WHERE state='pending';
CREATE INDEX invitation_expiry ON public.invitations(expires_at,id) WHERE state='pending';
CREATE INDEX invitations_by_target ON public.invitations(target_id,id);

CREATE TABLE public.access_grants (
  invitation_id uuid PRIMARY KEY, target_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','editor')),
  user_id text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz CHECK (revoked_at>=granted_at),
  FOREIGN KEY(invitation_id,target_id,role,user_id)
    REFERENCES public.invitations(id,target_id,role,accepted_by) ON DELETE CASCADE
);
CREATE UNIQUE INDEX live_access ON public.access_grants(user_id,target_id,role) WHERE revoked_at IS NULL;

CREATE TABLE public.profile_editions (
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
  revision bigint NOT NULL CHECK (revision>0),
  publication_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN ('draft','published','withdrawn')),
  source_ref uuid NOT NULL,
  PRIMARY KEY(account_id,revision),
  UNIQUE(account_id,publication_id,status),
  UNIQUE(account_id,publication_id,revision)
);
CREATE UNIQUE INDEX published_edition ON public.profile_editions(account_id) WHERE status='published';

-- Remove the reviewed authority before withdrawing an edition. A handle
-- or a profile name is never proof of control.
CREATE TABLE public.claim_authorities (
  account_id uuid NOT NULL,
  publication_id uuid NOT NULL,
  edition_status text NOT NULL DEFAULT 'published' CHECK (edition_status='published'),
  issuer text NOT NULL CHECK (length(btrim(issuer)) BETWEEN 1 AND 128),
  subject_digest bytea NOT NULL CHECK (octet_length(subject_digest)=32),
  PRIMARY KEY(account_id,publication_id,issuer,subject_digest),
  UNIQUE(issuer,subject_digest),
  FOREIGN KEY(account_id,publication_id,edition_status)
    REFERENCES public.profile_editions(account_id,publication_id,status)
);

CREATE TABLE public.profile_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL, user_id text NOT NULL REFERENCES public.auth_user(id),
  expected_revision bigint NOT NULL,
  publication_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','cancelled','conflict','expired')),
  proof_id uuid UNIQUE, consumed_at timestamptz,
  issuer text, subject_digest bytea CHECK (octet_length(subject_digest)=32),
  CHECK ((state='approved')=(issuer IS NOT NULL) AND (issuer IS NULL)=(subject_digest IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='approved')=(proof_id IS NOT NULL) AND (proof_id IS NULL)=(consumed_at IS NULL)),
  FOREIGN KEY(account_id,publication_id,expected_revision)
    REFERENCES public.profile_editions(account_id,publication_id,revision)
);
CREATE UNIQUE INDEX claim_reserved_profile ON public.profile_claims(account_id) WHERE state='pending';
CREATE UNIQUE INDEX claim_reserved_login ON public.profile_claims(user_id) WHERE state='pending';

CREATE TABLE public.claim_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.profile_claims(id) DEFERRABLE INITIALLY DEFERRED,
  digest bytea NOT NULL UNIQUE CHECK (octet_length(digest)=32),
  purpose text NOT NULL CHECK (purpose='profile-claim'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at>issued_at AND (consumed_at IS NULL OR (consumed_at>=issued_at AND consumed_at<expires_at))),
  UNIQUE(claim_id,id,consumed_at)
);
ALTER TABLE public.profile_claims ADD CONSTRAINT approved_claim_proof
  FOREIGN KEY(id,proof_id,consumed_at) REFERENCES public.claim_proofs(claim_id,id,consumed_at)
  DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX claim_proofs_expiry ON public.claim_proofs(expires_at,id) WHERE consumed_at IS NULL;

-- An approval records the exact reviewed identity. Lock its live authority
-- until commit, but allow that authority to be withdrawn afterwards.
CREATE FUNCTION public.guard_phase1_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.state='approved' THEN
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Approved claim is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.state='approved' THEN
    PERFORM 1 FROM public.claim_authorities
      WHERE account_id=NEW.account_id AND publication_id=NEW.publication_id
        AND issuer=NEW.issuer AND subject_digest=NEW.subject_digest FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Claim authority unavailable' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER profile_claims_approval BEFORE INSERT OR UPDATE ON public.profile_claims
  FOR EACH ROW EXECUTE FUNCTION public.guard_phase1_claim();

CREATE TABLE public.binding_history (
  user_id text NOT NULL REFERENCES public.auth_user(id),
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
  action_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('bound','released')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(action_id,user_id,account_id,state)
);
CREATE INDEX binding_history_login ON public.binding_history(user_id,occurred_at);
CREATE INDEX binding_history_account ON public.binding_history(account_id,occurred_at);

CREATE TABLE public.change_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
  action_id uuid NOT NULL,
  event_type text NOT NULL CHECK (length(btrim(event_type)) BETWEEN 1 AND 100),
  subject_key uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(action_id,event_type,subject_key)
);
CREATE INDEX events_by_target ON public.change_events(target_id) WHERE target_id IS NOT NULL;
CREATE FUNCTION public.guard_phase1_event() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF (NEW.id,NEW.action_id,NEW.event_type,NEW.subject_key,NEW.revision,NEW.created_at)
       IS DISTINCT FROM (OLD.id,OLD.action_id,OLD.event_type,OLD.subject_key,OLD.revision,OLD.created_at)
       OR (NEW.target_id IS NOT NULL AND NEW.target_id IS DISTINCT FROM OLD.target_id) THEN
    RAISE EXCEPTION 'Event identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER change_events_immutable BEFORE UPDATE ON public.change_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_phase1_event();

CREATE TABLE public.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.change_events(id) ON DELETE CASCADE,
  user_id text REFERENCES public.auth_user(id),
  invite_id uuid REFERENCES public.invitations(id) ON DELETE CASCADE,
  invite_generation integer CHECK (invite_generation>0),
  channel text NOT NULL CHECK (channel IN ('bell','email','index')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','delivered','failed','skipped')),
  next_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  lease_id uuid UNIQUE, lease_until timestamptz, read_at timestamptz,
  CHECK ((invite_id IS NULL)=(invite_generation IS NULL)),
  CHECK (read_at IS NULL OR channel='bell'),
  CHECK ((state='leased')=(lease_id IS NOT NULL) AND (lease_id IS NULL)=(lease_until IS NULL)),
  CHECK ((channel='index' AND num_nonnulls(user_id,invite_id)=0)
    OR (channel='bell' AND user_id IS NOT NULL AND invite_id IS NULL)
    OR (channel='email' AND num_nonnulls(user_id,invite_id)=1)),
  UNIQUE NULLS NOT DISTINCT(event_id,user_id,invite_id,invite_generation,channel)
);
CREATE INDEX delivery_due ON public.deliveries(next_at,id) WHERE state='pending';
CREATE INDEX delivery_lease_expiry ON public.deliveries(lease_until,id) WHERE state='leased';
CREATE INDEX bell_feed ON public.deliveries(user_id,event_id) WHERE channel='bell';
CREATE INDEX deliveries_invite ON public.deliveries(invite_id,invite_generation) WHERE invite_id IS NOT NULL;

-- 0010 defaults also apply during offline migrations. The runtime must not read
-- or write private staged tables until the corresponding access paths ship.
REVOKE ALL ON public.access_grants,
  public.binding_history,
  public.change_events,
  public.claim_authorities,
  public.claim_proofs,
  public.content_targets,
  public.deliveries,
  public.invitations,
  public.profile_claims,
  public.profile_editions,
  public.resource_access,
  public.share_links
  FROM PUBLIC, music_runtime;
REVOKE ALL ON FUNCTION public.guard_phase1_claim(), public.guard_phase1_target(), public.guard_phase1_event(), public.phase1_default_policy()
  FROM PUBLIC, music_runtime;
