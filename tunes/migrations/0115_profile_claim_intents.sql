CREATE TABLE public.profile_claim_intents (
  intent_digest bytea PRIMARY KEY CHECK (octet_length(intent_digest) = 32),
  publication_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  publication_revision bigint NOT NULL CHECK (publication_revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  user_id text REFERENCES public.auth_user(id) ON DELETE CASCADE,
  session_id text REFERENCES public.auth_session(id) ON DELETE CASCADE,
  instagram_state_digest bytea CHECK (octet_length(instagram_state_digest) = 32),
  instagram_consumed_at timestamptz,
  instagram_account_id text CHECK (instagram_account_id ~ '^[1-9][0-9]{0,30}$'),
  instagram_handle text CHECK (instagram_handle ~ '^[a-z0-9._]{1,30}$'),
  closed_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK ((user_id IS NULL) = (session_id IS NULL)),
  CHECK (instagram_state_digest IS NULL OR user_id IS NOT NULL),
  CHECK (instagram_consumed_at IS NULL OR instagram_state_digest IS NOT NULL),
  CHECK ((instagram_account_id IS NULL) = (instagram_handle IS NULL)),
  CHECK (instagram_account_id IS NULL OR instagram_consumed_at IS NOT NULL)
);
CREATE INDEX profile_claim_intents_expiry ON public.profile_claim_intents(expires_at);
CREATE INDEX profile_claim_intents_account ON public.profile_claim_intents(account_id);
CREATE INDEX profile_claim_intents_user ON public.profile_claim_intents(user_id,expires_at)
  WHERE closed_at IS NULL AND user_id IS NOT NULL;

REVOKE ALL ON public.profile_claim_intents FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profile_claim_intents TO music_runtime;

-- Only active, never-owned canonical seed publications can enter the claim flow.
CREATE VIEW public.guest_seed_claim_targets WITH (security_barrier = true) AS
SELECT p.publication_id,p.account_id,g.revision,g.handle_key,g.display_name,i.handle AS instagram_handle
FROM ops.seed_publications p
JOIN public.guest_creator_accounts g ON g.id=p.account_id
JOIN ops.seed_identities i ON (i.client_id,i.draft_id,i.revision)=(p.client_id,p.draft_id,p.revision)
WHERE p.canonical_materialized AND p.claimed_at IS NULL AND p.withdrawn_at IS NULL
  AND g.revision=p.published_account_version AND g.handle_key=p.username
  AND i.platform='instagram'
  AND NOT EXISTS (SELECT FROM public.account_memberships m WHERE m.account_id=g.id)
  AND NOT EXISTS (SELECT FROM public.initial_account_bindings b WHERE b.account_id=g.id)
  AND NOT EXISTS (SELECT FROM ops.creator_milestones m WHERE m.account_id=g.id AND m.milestone='first_ownership')
  AND NOT EXISTS (SELECT FROM ops.account_history h
    WHERE h.account_scope_ref=sha256(convert_to('account:'||g.id::text,'UTF8'))
      AND h.event_type IN ('member_added','member_removed','ownership_changed','claim_completed'))
  AND NOT EXISTS (SELECT FROM ops.profile_provenance v WHERE v.account_id=g.id)
  AND 1=(SELECT count(*) FROM ops.seed_publications other
    JOIN ops.seed_identities oi USING(client_id,draft_id,revision)
    WHERE other.canonical_materialized AND other.withdrawn_at IS NULL
      AND oi.platform='instagram' AND oi.handle=i.handle);

REVOKE ALL ON public.guest_seed_claim_targets FROM PUBLIC;
GRANT SELECT ON public.guest_seed_claim_targets TO music_runtime;

CREATE FUNCTION public.confirm_seeded_profile_claim(p_intent bytea,p_user text,p_session text,p_pilot text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  intent public.profile_claim_intents%ROWTYPE;
  publication ops.seed_publications%ROWTYPE;
  confirmation_time timestamptz;
  updated integer;
BEGIN
  IF NOT pg_has_role(session_user,'music_runtime','MEMBER') THEN
    RAISE insufficient_privilege;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('explorers-initial-account:'||p_user,0));
  PERFORM pg_advisory_xact_lock(81282,1);
  SELECT * INTO intent FROM public.profile_claim_intents
    WHERE intent_digest=p_intent AND user_id=p_user AND session_id=p_session;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO publication FROM ops.seed_publications WHERE publication_id=intent.publication_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM ops.seed_drafts WHERE id=publication.draft_id AND status='published' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO publication FROM ops.seed_publications WHERE publication_id=intent.publication_id FOR UPDATE;
  PERFORM FROM public.creator_accounts WHERE id=intent.account_id FOR UPDATE;

  INSERT INTO public.user_security_state(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
  PERFORM FROM public.user_security_state WHERE user_id=p_user AND blocked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.auth_session s JOIN public.user_security_state u ON u.user_id=s.user_id
    WHERE s.id=p_session AND s.user_id=p_user AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND s.session_version=u.session_version
      AND EXISTS (SELECT FROM public.auth_account a WHERE a.user_id=s.user_id AND a.provider_id='google')
    FOR SHARE OF s;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT * INTO intent FROM public.profile_claim_intents WHERE intent_digest=p_intent
    AND user_id=p_user AND session_id=p_session AND closed_at IS NULL AND expires_at>clock_timestamp()
    AND instagram_account_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM public.initial_account_bindings WHERE user_id=p_user)
    OR EXISTS (SELECT FROM public.account_memberships WHERE user_id=p_user)
    OR NOT EXISTS (SELECT FROM public.guest_seed_claim_targets t WHERE t.publication_id=intent.publication_id
      AND t.account_id=intent.account_id AND t.revision=intent.publication_revision
      AND t.handle_key=p_pilot AND t.instagram_handle=intent.instagram_handle)
  THEN RETURN false; END IF;

  confirmation_time:=clock_timestamp();
  INSERT INTO public.instagram_connections AS c(user_id,provider_account_id,username,verified_at)
    VALUES(p_user,intent.instagram_account_id,intent.instagram_handle,confirmation_time)
    ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,verified_at=excluded.verified_at
      WHERE c.provider_account_id=excluded.provider_account_id;
  GET DIAGNOSTICS updated=ROW_COUNT;
  IF updated<>1 THEN RETURN false; END IF;

  INSERT INTO public.account_memberships(account_id,user_id) VALUES(intent.account_id,p_user);
  INSERT INTO public.initial_account_bindings(account_id,user_id) VALUES(intent.account_id,p_user);
  INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
    VALUES(intent.account_id,'first_ownership',confirmation_time,confirmation_time,confirmation_time);
  UPDATE ops.seed_publications p SET claimed_at=confirmation_time
    WHERE p.publication_id=intent.publication_id;
  UPDATE ops.seed_drafts SET status='frozen',updated_at=confirmation_time WHERE id=publication.draft_id;
  INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type,occurred_at)
    VALUES(publication.client_id,publication.draft_id,publication.revision,'frozen',confirmation_time);
  INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision,occurred_at)
    VALUES(NULL,'claim','succeeded',publication.draft_id,publication.revision,confirmation_time);
  UPDATE public.profile_claim_intents SET closed_at=confirmation_time,instagram_account_id=NULL,instagram_handle=NULL
    WHERE intent_digest=p_intent;
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_seeded_profile_claim(bytea,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_seeded_profile_claim(bytea,text,text,text) TO music_runtime;
