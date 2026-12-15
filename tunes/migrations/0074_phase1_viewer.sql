-- Claims stay operator-only. Writers of claims and bindings must first lock
-- auth_user FOR NO KEY UPDATE in command order, then re-read eligibility.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE public.profile_claims IN SHARE MODE;
CREATE INDEX profile_claims_login_open ON public.profile_claims(user_id, state)
  WHERE state IN ('pending','conflict');

CREATE FUNCTION public.phase1_claim_state(p_user text, p_session text)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT FROM public.binding_history h WHERE h.user_id=s.user_id AND h.state='released')
      THEN 'reserved'
    ELSE (SELECT c.state FROM public.profile_claims c
           WHERE c.user_id=s.user_id AND c.state IN ('pending','conflict')
           ORDER BY (c.state='conflict') DESC LIMIT 1)
  END
  FROM public.auth_session s
  JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
  WHERE s.user_id=p_user AND s.id=p_session
    AND u.blocked_at IS NULL AND s.expires_at > (clock_timestamp() AT TIME ZONE 'UTC')
    AND EXISTS (SELECT FROM public.auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
$$;
REVOKE ALL ON FUNCTION public.phase1_claim_state(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase1_claim_state(text,text) TO music_runtime;
