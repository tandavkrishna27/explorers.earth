SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- The owner editor checks this in its existing collection-locked write transaction.
-- Publication remains authoritative while a profile or category is unavailable to visitors.
CREATE FUNCTION public.phase1_guide_mapped_stop_required(guide uuid, uid text, sid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.archived_at IS NULL AND NOT c.is_sample
   AND EXISTS(SELECT FROM public.guide_collection_details d
     WHERE d.collection_id=c.id AND d.guide_type='itinerary')
   AND ((c.visibility='public' AND c.publication_state='published') OR EXISTS(
     SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id
     WHERE t.collection_id=c.id AND t.kind='collection' AND p.published_at IS NOT NULL AND p.audience IN ('public','link')))
 FROM public.collections c
 JOIN public.creator_accounts a ON a.id=c.account_id AND a.status='active'
 JOIN public.initial_account_bindings b ON b.account_id=c.account_id AND b.user_id=uid
 JOIN public.account_memberships m ON m.account_id=c.account_id AND m.user_id=uid AND m.role='owner'
 JOIN public.auth_session s ON s.user_id=uid AND s.id=sid
 JOIN public.user_security_state u ON u.user_id=uid AND u.session_version=s.session_version AND u.blocked_at IS NULL
 WHERE c.id=guide AND c.category='guides' AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
   AND EXISTS(SELECT FROM public.auth_account p WHERE p.user_id=uid AND p.provider_id='google')
$$;

REVOKE ALL ON FUNCTION public.phase1_guide_mapped_stop_required(uuid,text,text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_guide_mapped_stop_required(uuid,text,text) TO music_runtime;
