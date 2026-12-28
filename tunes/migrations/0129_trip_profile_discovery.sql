-- Profile discovery does not grant access to any individual Trip.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.creator_accounts
  ADD COLUMN trip_profile_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN trip_profile_pin integer CHECK (trip_profile_pin BETWEEN 0 AND 3);

-- Preserve public links already exposed by the Guides category. Previously hidden
-- Trips require an explicit release in the existing audience dialog.
ALTER TABLE public.trips ADD COLUMN independent_publication boolean NOT NULL DEFAULT false;
UPDATE public.trips t SET independent_publication=true WHERE EXISTS(
  SELECT FROM public.account_category_settings s
  WHERE s.account_id=t.account_id AND s.category='guides' AND s.is_public
);
ALTER TABLE public.trips ALTER COLUMN independent_publication SET DEFAULT true;

CREATE OR REPLACE FUNCTION public.phase1_policy(k text,parent uuid,uid text,sid text,proof bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.content_targets%ROWTYPE; p public.resource_access%ROWTYPE;
  acct public.creator_accounts%ROWTYPE; aid uuid; cat text; version bigint;
  published boolean; eligible boolean; legacy boolean; visible boolean; discoverable boolean;
  trip_archived boolean; trip_was_archived boolean; trip_publication_reviewed boolean;
  owns boolean:=false; via_link boolean:=false; edits boolean:=false; views boolean:=false;
BEGIN
  IF NOT EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce') THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.content_targets WHERE
    (k='target' AND id=parent) OR (k='profile' AND profile_id=parent)
    OR (k='collection' AND collection_id=parent) OR (k='recommendation' AND recommendation_id=parent);
  IF NOT FOUND OR t.kind='entity' THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.resource_access WHERE target_id=t.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  published:=p.published_at IS NOT NULL;
  IF t.kind='profile' THEN
    aid:=t.profile_id;
  ELSIF t.kind='trip' THEN
    SELECT account_id,'guides',p.audience='public',archived_at IS NOT NULL,first_archived_at IS NOT NULL,independent_publication
      INTO aid,cat,legacy,trip_archived,trip_was_archived,trip_publication_reviewed FROM public.trips WHERE id=t.trip_id;
  ELSIF t.kind='collection' THEN
    SELECT account_id,category,visibility='public' AND publication_state='published'
      INTO aid,cat,legacy FROM public.collections WHERE id=t.collection_id AND archived_at IS NULL AND NOT is_sample;
  ELSE
    SELECT r.account_id,r.category,r.publication_state='published' INTO aid,cat,legacy
      FROM public.recommendations r WHERE r.id=t.recommendation_id AND r.archived_at IS NULL AND NOT r.is_sample
      AND public.phase1_public('entity',r.entity_id);
  END IF;
  SELECT * INTO acct FROM public.creator_accounts WHERE id=aid AND status='active';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.kind='profile' THEN legacy:=acct.public_profile AND acct.onboarding_status='complete'; END IF;
  IF legacy IS DISTINCT FROM (p.audience='public') THEN RETURN NULL; END IF;
  IF uid IS NOT NULL THEN
    SELECT s.session_version INTO version FROM public.auth_session s
      JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
      WHERE s.user_id=uid AND s.id=sid AND u.blocked_at IS NULL
      AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=s.user_id AND a.status<>'active')
      AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=s.user_id AND g.provider_id='google');
    IF NOT FOUND THEN RETURN NULL; END IF;
    owns:=EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.account_memberships m
      ON m.user_id=b.user_id AND m.account_id=b.account_id WHERE b.user_id=uid AND b.account_id=aid AND m.role='owner');
    IF p.audience='invited' THEN
      SELECT coalesce(bool_or(g.role='editor'),false),count(*)>0 INTO edits,views
        FROM public.access_grants g JOIN public.invitations i ON i.id=g.invitation_id AND i.state='accepted'
        WHERE g.target_id=t.id AND g.user_id=uid AND g.revoked_at IS NULL;
      IF t.kind='trip' AND published AND NOT trip_was_archived AND EXISTS(SELECT FROM public.participations att
        WHERE att.target_id=t.id AND att.user_id=uid AND att.state='confirmed') THEN views:=true; END IF;
    END IF;
  END IF;
  eligible:=EXISTS(SELECT FROM public.content_targets x JOIN public.resource_access a ON a.target_id=x.id
                   WHERE x.profile_id=aid AND (a.audience='public')=(acct.public_profile AND acct.onboarding_status='complete'))
    AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid)
      OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid AND status='published'));
  IF NOT eligible THEN RETURN NULL; END IF;
  discoverable:=acct.onboarding_status='complete' AND acct.public_profile
    AND public.phase1_public('profile',aid)
    AND CASE WHEN t.kind='trip' THEN coalesce(trip_publication_reviewed,false)
      ELSE (cat IS NULL OR EXISTS(SELECT FROM public.account_category_settings WHERE account_id=aid AND category=cat AND is_public)) END;
  visible:=legacy AND published AND discoverable;
  IF visible AND t.kind='recommendation' THEN
    visible:=EXISTS(SELECT FROM public.collection_items i JOIN public.collections c ON c.id=i.collection_id
      WHERE i.recommendation_id=t.recommendation_id AND c.archived_at IS NULL AND NOT c.is_sample
      AND c.visibility='public' AND c.publication_state='published' AND public.phase1_public('collection',c.id));
  END IF;
  via_link:=p.audience='link' AND published AND EXISTS(
    SELECT FROM public.share_links WHERE target_id=t.id AND digest=proof AND revoked_at IS NULL);
  IF trip_archived AND NOT owns THEN RETURN NULL; END IF;
  IF NOT (owns OR edits OR (views AND published) OR via_link OR visible) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('targetId',t.id,'revision',p.revision,'audience',p.audience,
    'published',published,'kind',t.kind,'parentId',coalesce(t.collection_id,t.profile_id,t.recommendation_id,t.trip_id),
    'ownerId',aid,'category',cat,'owner',owns,'editor',edits,'viewer',views,'linked',via_link,
    'sessionVersion',version,'publiclyVisible',visible,'discoverable',discoverable);
END $$;

-- The existing access command must not bypass the archived state.
CREATE OR REPLACE FUNCTION public.phase1_change_access(t uuid,uid text,sid text,expected bigint,scope text,released boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; parent uuid; rev bigint;
BEGIN
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
  parent:=(facts->>'parentId')::uuid;
  PERFORM FROM public.creator_accounts WHERE id=(facts->>'ownerId')::uuid FOR UPDATE;
  IF facts->>'kind'='trip' THEN
    PERFORM FROM public.trips WHERE id=parent FOR UPDATE;
  ELSIF facts->>'kind'='collection' THEN
    PERFORM FROM public.collections WHERE id=parent FOR UPDATE;
  ELSIF facts->>'kind'='recommendation' THEN
    PERFORM FROM public.recommendations WHERE id=parent FOR UPDATE;
  END IF;
  SELECT revision INTO rev FROM public.resource_access WHERE target_id=t FOR UPDATE;
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
  IF facts->>'kind'='trip' AND (scope<>'private' OR released)
    AND EXISTS(SELECT FROM public.trips WHERE id=parent AND archived_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Restore this Trip before publishing' USING ERRCODE='P4090'; END IF;
  IF rev IS DISTINCT FROM expected OR scope NOT IN ('public','private','link','invited')
     OR scope IS NULL OR released IS NULL OR (scope IN ('link','public') AND NOT released)
     OR (facts->>'kind'='profile' AND released AND NOT EXISTS(
       SELECT FROM public.creator_accounts WHERE id=parent AND onboarding_status='complete'))
  THEN RAISE EXCEPTION 'Access conflict' USING ERRCODE='P4090'; END IF;
  IF scope<>facts->>'audience' THEN
    UPDATE public.share_links SET revoked_at=clock_timestamp() WHERE target_id=t AND revoked_at IS NULL;
    UPDATE public.access_grants SET revoked_at=clock_timestamp() WHERE target_id=t AND revoked_at IS NULL;
    UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL
      WHERE target_id=t AND state='pending';
  END IF;
  UPDATE public.resource_access SET audience=scope,managed=true,
    published_at=CASE WHEN released THEN coalesce(published_at,now()) END WHERE target_id=t;
  -- Parent trigger advances policy revision exactly once, even for a change
  -- between two audiences with identical legacy fields.
  IF facts->>'kind'='trip' THEN
    IF scope='public' AND released THEN
      UPDATE public.trips SET independent_publication=true WHERE id=parent AND NOT independent_publication;
    END IF;
    UPDATE public.resource_access SET revision=revision+1 WHERE target_id=t;
  ELSIF facts->>'kind'='collection' THEN
    UPDATE public.collections SET visibility=CASE WHEN scope='public' THEN 'public' ELSE 'private' END,
      publication_state=CASE WHEN scope='public' THEN 'published' ELSE 'draft' END,
      pin_order=CASE WHEN scope='public' THEN pin_order END,revision=revision+1,updated_at=now() WHERE id=parent;
  ELSIF facts->>'kind'='recommendation' THEN
    UPDATE public.recommendations SET publication_state=CASE WHEN scope='public' THEN 'published' ELSE 'draft' END,
      revision=revision+1,updated_at=now() WHERE id=parent;
  ELSE
    UPDATE public.creator_accounts SET public_profile=(scope='public'),revision=revision+1,updated_at=now() WHERE id=parent;
  END IF;
  RETURN (SELECT revision FROM public.resource_access WHERE target_id=t);
END $$;

CREATE FUNCTION public.phase1_eligible_trip_ids(owner uuid) RETURNS TABLE(id uuid,target_id uuid,start_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.id,t.target_id,t.start_date FROM public.trips t
 WHERE t.account_id=$1 AND t.archived_at IS NULL AND t.cancelled_at IS NULL
   AND (public.phase1_policy('target',t.target_id,NULL,NULL,NULL)->>'publiclyVisible')::boolean IS TRUE
$$;
REVOKE ALL ON FUNCTION public.phase1_eligible_trip_ids(uuid) FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_discoverable_trip_ids(owner uuid) RETURNS TABLE(id uuid,target_id uuid,start_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT trips.id,trips.target_id,trips.start_date
 FROM public.creator_accounts a
 CROSS JOIN LATERAL public.phase1_eligible_trip_ids(a.id) trips
 WHERE a.id=$1 AND a.trip_profile_visible
$$;
REVOKE ALL ON FUNCTION public.phase1_discoverable_trip_ids(uuid) FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_own_eligible_trip_count(sid text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT count(trips.id)::integer
 FROM public.phase1_trip_principal(sid) principal
 LEFT JOIN LATERAL public.phase1_eligible_trip_ids(principal.account_id) trips ON true
 GROUP BY principal.account_id
$$;

CREATE FUNCTION public.phase1_public_trip_count(owner uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT count(*)::integer FROM public.phase1_discoverable_trip_ids(owner)
$$;
CREATE FUNCTION public.phase1_public_trip_listing(handle text, cursor_date date, cursor_id uuid)
RETURNS TABLE(id uuid,start_date date,summary jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.id,t.start_date,public.phase1_trip_summary(t.target_id,NULL,NULL,NULL,true)
 FROM public.creator_accounts a
 CROSS JOIN LATERAL public.phase1_discoverable_trip_ids(a.id) t
 WHERE a.handle_key=lower($1)
   AND (cursor_id IS NULL OR (coalesce(t.start_date,'infinity'::date),t.id)>
     (coalesce(cursor_date,'infinity'::date),cursor_id))
 ORDER BY coalesce(t.start_date,'infinity'::date),t.id
 LIMIT 13
$$;
REVOKE ALL ON FUNCTION public.phase1_own_eligible_trip_count(text),public.phase1_public_trip_count(uuid),
  public.phase1_public_trip_listing(text,date,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_own_eligible_trip_count(text),public.phase1_public_trip_count(uuid),
  public.phase1_public_trip_listing(text,date,uuid) TO music_runtime;
