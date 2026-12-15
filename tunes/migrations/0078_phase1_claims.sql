-- Bind a reviewed, ownerless publisher in place. The application verifies
-- signed proofs before calling complete. No signing material resides in SQL.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE INDEX phase1_claim_account_review ON public.profile_claims(account_id,state)
  WHERE state IN ('conflict','approved');
CREATE INDEX phase1_claim_proof_attempt ON public.claim_proofs(claim_id);

-- Expiry is an absolute deadline from first open. A read never renews it.
-- Preserve the 0074 ACL and the separate holds for released or disputed identities.
CREATE OR REPLACE FUNCTION public.phase1_claim_state(p_user text, p_session text)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT FROM public.binding_history h WHERE h.user_id=s.user_id AND h.state='released')
      THEN 'reserved'
    ELSE (SELECT c.state FROM public.profile_claims c
           WHERE c.user_id=s.user_id AND (c.state='conflict' OR (c.state='pending' AND c.created_at>clock_timestamp()-interval '24 hours'))
           ORDER BY (c.state='conflict') DESC LIMIT 1)
  END
  FROM public.auth_session s
  JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
  WHERE s.user_id=p_user AND s.id=p_session
    AND u.blocked_at IS NULL AND s.expires_at > (clock_timestamp() AT TIME ZONE 'UTC')
    AND EXISTS (SELECT FROM public.auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
$$;

CREATE FUNCTION public.phase1_claim(op text,uid text,sid text,ref uuid,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  aid uuid;
  actor_version bigint;
  publisher public.creator_accounts%ROWTYPE;
  edition public.profile_editions%ROWTYPE;
  attempt public.profile_claims%ROWTYPE;
  visible boolean;
  blocked boolean;
  proof uuid;
  proof_hash bytea;
  subject_hash bytea;
  issued timestamptz;
  deadline timestamptz;
  stamp timestamptz;
  matches_subject boolean;
BEGIN
  IF op IS NULL OR op NOT IN ('offer','current','open','status','cancel','complete')
     OR (ref IS NULL AND op<>'current') OR jsonb_typeof(data) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF op<>'offer' THEN
    IF op IN ('open','cancel','complete') THEN
      PERFORM FROM public.command_receipts WHERE action_id=(data->>'actionId')::uuid
        AND status='pending' AND user_id=uid AND operation='claim.'||op AND scope_id=ref
        AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp();
      IF NOT FOUND THEN RETURN NULL; END IF;
      -- Same order as publisher provisioning. No other login may be displaced.
      PERFORM FROM public.auth_user WHERE id=uid FOR NO KEY UPDATE;
    END IF;
    SELECT s.session_version INTO actor_version FROM public.auth_session s
      JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
      WHERE s.id=sid AND s.user_id=uid AND u.blocked_at IS NULL
        AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
        AND EXISTS(SELECT FROM public.auth_account p WHERE p.user_id=uid AND p.provider_id='google')
        AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a
          ON a.id=b.account_id WHERE b.user_id=uid AND a.status<>'active');
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  IF op IN ('status','current') THEN
    SELECT c.* INTO attempt FROM public.profile_claims c WHERE c.user_id=uid
      AND ((op='status' AND c.id=ref) OR (op='current' AND (
        (c.state='pending' AND c.created_at>clock_timestamp()-interval '24 hours') OR (c.state='approved' AND EXISTS(
          SELECT FROM public.initial_account_bindings b JOIN public.account_memberships m USING(user_id,account_id)
          JOIN public.creator_accounts a ON a.id=b.account_id
          WHERE b.user_id=uid AND b.account_id=c.account_id AND a.status='active')))))
      ORDER BY c.created_at DESC,c.id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF attempt.state='pending' AND attempt.created_at<=clock_timestamp()-interval '24 hours' THEN
      attempt.state:='expired';
    END IF;
  ELSE
    IF op IN ('offer','open') THEN aid:=ref;
    ELSE
      SELECT account_id INTO aid FROM public.profile_claims WHERE id=ref AND user_id=uid;
      IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    IF op<>'offer' THEN
      PERFORM FROM public.creator_accounts WHERE id=aid FOR UPDATE;
      PERFORM FROM public.initial_account_bindings WHERE account_id=aid OR user_id=uid ORDER BY user_id FOR UPDATE;
      PERFORM FROM public.account_memberships WHERE account_id=aid OR user_id=uid ORDER BY user_id FOR UPDATE;
      PERFORM FROM public.profile_editions WHERE account_id=aid AND status='published' FOR UPDATE;
      PERFORM FROM public.claim_authorities WHERE account_id=aid ORDER BY issuer,subject_digest FOR SHARE;
      IF op IN ('complete','cancel') THEN
        SELECT * INTO attempt FROM public.profile_claims WHERE id=ref AND account_id=aid AND user_id=uid FOR UPDATE;
        IF NOT FOUND OR attempt.state<>'pending' OR attempt.created_at<=clock_timestamp()-interval '24 hours'
          THEN RETURN NULL; END IF;
      END IF;
    END IF;
    IF op='cancel' THEN
      UPDATE public.profile_claims SET state='cancelled' WHERE id=ref RETURNING * INTO attempt;
    ELSE
      SELECT * INTO publisher FROM public.creator_accounts WHERE id=aid AND status='active'
        AND public_profile AND onboarding_status='complete';
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT * INTO edition FROM public.profile_editions WHERE account_id=aid AND status='published';
      IF NOT FOUND THEN RETURN NULL; END IF;
      visible:=(public.phase1_policy('profile',aid,NULL,NULL,NULL)->>'publiclyVisible')::boolean;
      IF visible IS NOT TRUE OR NOT EXISTS(SELECT FROM public.claim_authorities
           WHERE account_id=aid AND publication_id=edition.publication_id AND issuer=data->>'issuer')
         OR EXISTS(SELECT FROM public.account_handle_holds h WHERE h.handle_key=publisher.handle_key
           AND h.account_id<>aid AND h.held_until>clock_timestamp()) THEN RETURN NULL; END IF;
      blocked:=EXISTS(SELECT FROM public.account_memberships WHERE account_id=aid OR (op<>'offer' AND user_id=uid))
        OR EXISTS(SELECT FROM public.initial_account_bindings WHERE account_id=aid OR (op<>'offer' AND user_id=uid))
        OR EXISTS(SELECT FROM public.account_recovery_proofs WHERE account_id=aid OR (op<>'offer' AND user_id=uid))
        OR EXISTS(SELECT FROM public.binding_history WHERE account_id=aid OR (op<>'offer' AND user_id=uid))
        OR EXISTS(SELECT FROM public.profile_claims WHERE state IN ('conflict','approved')
          AND (account_id=aid OR (op<>'offer' AND user_id=uid)));
      IF op='offer' THEN
        IF blocked THEN RETURN NULL; END IF;
        RETURN jsonb_build_object('publicationId',edition.publication_id,
          'revision',edition.revision,'handle',publisher.handle);
      END IF;
      IF (op='open' AND publisher.handle IS DISTINCT FROM data->>'handle') OR blocked OR edition.publication_id IS DISTINCT FROM (data->>'publicationId')::uuid
         OR edition.revision IS DISTINCT FROM (data->>'revision')::bigint THEN
        RAISE EXCEPTION 'Claim unavailable' USING ERRCODE='P4090';
      END IF;
      IF op='open' THEN
        UPDATE public.profile_claims SET state='expired'
          WHERE state='pending' AND (account_id=aid OR user_id=uid) AND created_at<=clock_timestamp()-interval '24 hours';
        SELECT * INTO attempt FROM public.profile_claims WHERE account_id=aid AND user_id=uid
          AND state='pending' AND publication_id=edition.publication_id AND expected_revision=edition.revision FOR UPDATE;
        IF NOT FOUND THEN
          INSERT INTO public.profile_claims(id,user_id,account_id,publication_id,expected_revision,created_at)
            VALUES((data->>'id')::uuid,uid,aid,edition.publication_id,edition.revision,clock_timestamp())
            ON CONFLICT DO NOTHING RETURNING * INTO attempt;
          IF NOT FOUND THEN RAISE EXCEPTION 'Claim unavailable' USING ERRCODE='P4090'; END IF;
        END IF;
      ELSE
        proof:=(data->>'proofId')::uuid;
        proof_hash:=decode(data->>'proofDigest','hex');
        subject_hash:=decode(data->>'subjectDigest','hex');
        issued:=(data->>'issuedAt')::timestamptz;
        deadline:=(data->>'expiresAt')::timestamptz;
        IF (data->>'accountId')::uuid IS DISTINCT FROM aid OR attempt.publication_id<>edition.publication_id
          OR attempt.expected_revision<>edition.revision OR proof IS NULL
          OR octet_length(proof_hash) IS DISTINCT FROM 32 OR octet_length(subject_hash) IS DISTINCT FROM 32
          OR issued IS NULL OR deadline IS NULL OR issued<attempt.created_at-interval '1 millisecond'
          OR deadline<=issued OR deadline>issued+interval '5 minutes' THEN RETURN NULL; END IF;
        SELECT bool_or(a.subject_digest=subject_hash) INTO matches_subject FROM public.claim_authorities a
          WHERE a.account_id=aid AND a.publication_id=edition.publication_id AND a.issuer=data->>'issuer';
        IF matches_subject IS NULL THEN RETURN NULL; END IF;
        stamp:=clock_timestamp();
        IF issued>stamp OR deadline<=stamp OR attempt.created_at<=stamp-interval '24 hours' THEN RETURN NULL; END IF;
        -- Consume uncertain submissions too. They grant no authority and
        -- cannot become valid retroactively after a later authority change.
        INSERT INTO public.claim_proofs(id,claim_id,digest,purpose,issued_at,expires_at,consumed_at)
          VALUES(proof,ref,proof_hash,'profile-claim',issued,deadline,stamp)
          ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RAISE EXCEPTION 'Claim proof unavailable' USING ERRCODE='P4090'; END IF;
        IF matches_subject THEN
          INSERT INTO public.account_memberships(account_id,user_id) VALUES(aid,uid);
          INSERT INTO public.initial_account_bindings(account_id,user_id) VALUES(aid,uid);
          INSERT INTO public.binding_history(user_id,account_id,action_id,state,occurred_at)
            VALUES(uid,aid,(data->>'actionId')::uuid,'bound',stamp);
          UPDATE public.profile_claims SET state='approved',proof_id=proof,consumed_at=stamp,
            issuer=data->>'issuer',subject_digest=subject_hash WHERE id=ref RETURNING * INTO attempt;
          -- Any retained recovery proof blocked the claim before this point.
          UPDATE public.user_security_state SET session_version=session_version+1,updated_at=stamp
            WHERE user_id=uid AND session_version=actor_version AND blocked_at IS NULL;
          IF NOT FOUND THEN RAISE EXCEPTION 'Claim unavailable' USING ERRCODE='P4090'; END IF;
          DELETE FROM public.auth_session WHERE user_id=uid;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('id',attempt.id,'state',attempt.state,'accountId',attempt.account_id,
    'publicationId',attempt.publication_id,'revision',attempt.expected_revision);
END $$;

REVOKE ALL ON FUNCTION public.phase1_claim(text,text,text,uuid,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_claim(text,text,text,uuid,jsonb) TO music_runtime;
