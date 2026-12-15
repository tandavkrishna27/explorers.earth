-- Expansion. The runtime cannot enable mirroring, advance checkpoints or cut over.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.phase1_policy_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  mode text NOT NULL CHECK(mode IN ('off','mirror','enforce'))
);
INSERT INTO public.phase1_policy_state(mode) VALUES ('off');
CREATE TABLE public.phase1_policy_progress (
  kind text PRIMARY KEY, last_id uuid, done boolean NOT NULL DEFAULT false
);
CREATE TABLE public.phase1_policy_exceptions (
  kind text NOT NULL, parent_id uuid NOT NULL, reason text NOT NULL,
  PRIMARY KEY(kind,parent_id)
);
REVOKE ALL ON public.phase1_policy_state,public.phase1_policy_progress,public.phase1_policy_exceptions
  FROM PUBLIC,music_runtime;

ALTER TABLE public.resource_access ADD COLUMN managed boolean NOT NULL DEFAULT false;
-- A legacy hard delete must remove its own dependent authorization state.
ALTER TABLE public.content_targets
  DROP CONSTRAINT content_targets_profile_id_fkey,
  ADD FOREIGN KEY (profile_id) REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  DROP CONSTRAINT content_targets_collection_id_fkey,
  ADD FOREIGN KEY (collection_id) REFERENCES public.collections(id) ON DELETE CASCADE,
  DROP CONSTRAINT content_targets_recommendation_id_fkey,
  ADD FOREIGN KEY (recommendation_id) REFERENCES public.recommendations(id) ON DELETE CASCADE,
  DROP CONSTRAINT content_targets_entity_id_fkey,
  ADD FOREIGN KEY (entity_id) REFERENCES public.entities(id) ON DELETE CASCADE;

-- Called while holding the source row. An existing decision always wins over a retry.
CREATE FUNCTION public.phase1_mirror(k text, parent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t uuid; visible boolean; released boolean;
BEGIN
  IF k='profile' THEN
    SELECT public_profile AND onboarding_status='complete',onboarding_status='complete'
      INTO visible,released FROM public.creator_accounts WHERE id=parent;
  ELSIF k='collection' THEN
    SELECT visibility='public' AND publication_state='published' AND NOT is_sample,
           publication_state='published' AND NOT is_sample
      INTO visible,released FROM public.collections WHERE id=parent;
  ELSIF k='recommendation' THEN
    SELECT publication_state='published' AND NOT is_sample,publication_state='published' AND NOT is_sample
      INTO visible,released FROM public.recommendations WHERE id=parent;
  ELSIF k='entity' THEN
    PERFORM FROM public.entities WHERE id=parent;
  ELSE RAISE EXCEPTION 'Invalid target kind' USING ERRCODE='22023';
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.content_targets(kind,profile_id,collection_id,recommendation_id,entity_id)
    VALUES(k,CASE WHEN k='profile' THEN parent END,CASE WHEN k='collection' THEN parent END,
      CASE WHEN k='recommendation' THEN parent END,CASE WHEN k='entity' THEN parent END)
    ON CONFLICT DO NOTHING RETURNING id INTO t;
  IF t IS NULL THEN
    SELECT id INTO t FROM public.content_targets
      WHERE kind=k AND (profile_id=parent OR collection_id=parent OR recommendation_id=parent OR entity_id=parent);
  ELSIF k<>'entity' THEN
    UPDATE public.resource_access SET audience=CASE WHEN visible THEN 'public' ELSE 'private' END,
      published_at=CASE WHEN released THEN now() END WHERE target_id=t;
  END IF;
  RETURN t;
END $$;

CREATE FUNCTION public.phase1_mirror_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE k text:=TG_ARGV[0]; stage text; t uuid; policy public.resource_access%ROWTYPE;
  changed boolean; visible boolean; released boolean;
BEGIN
  SELECT mode INTO STRICT stage FROM public.phase1_policy_state;
  IF TG_OP='DELETE' THEN
    DELETE FROM public.phase1_policy_exceptions WHERE kind=k AND parent_id=OLD.id;
    RETURN NULL;
  END IF;
  IF stage='off' THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' OR stage='mirror' THEN
    t:=public.phase1_mirror(k,NEW.id);
  ELSE
    SELECT id INTO t FROM public.content_targets WHERE kind=k AND
      (profile_id=NEW.id OR collection_id=NEW.id OR recommendation_id=NEW.id OR entity_id=NEW.id);
  END IF;
  IF t IS NULL THEN RAISE EXCEPTION 'Missing target' USING ERRCODE='P4090'; END IF;
  IF k='entity' OR TG_OP='INSERT' THEN RETURN NULL; END IF;
  SELECT * INTO policy FROM public.resource_access WHERE target_id=t FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing policy' USING ERRCODE='P4090'; END IF;
  IF k='profile' THEN
    changed:=(NEW.public_profile,NEW.onboarding_status) IS DISTINCT FROM (OLD.public_profile,OLD.onboarding_status);
    released:=NEW.onboarding_status='complete';
    visible:=NEW.public_profile AND released;
  ELSIF k='collection' THEN
    changed:=(NEW.visibility,NEW.publication_state,NEW.is_sample) IS DISTINCT FROM
             (OLD.visibility,OLD.publication_state,OLD.is_sample);
    released:=NEW.publication_state='published' AND NOT NEW.is_sample;
    visible:=NEW.visibility='public' AND released;
    IF (policy.audience IN ('invited','link') OR (policy.managed AND policy.audience='private')) AND NEW.visibility<>'private' THEN
      RAISE EXCEPTION 'Use access command' USING ERRCODE='P4090';
    END IF;
  ELSE
    changed:=(NEW.publication_state,NEW.is_sample) IS DISTINCT FROM (OLD.publication_state,OLD.is_sample);
    released:=NEW.publication_state='published' AND NOT NEW.is_sample;
    visible:=released;
  END IF;
  -- The command sets the policy first. Its draft compatibility write must
  -- preserve the actual publication timestamp and audience.
  IF changed AND policy.managed AND policy.audience<>'public' AND NOT (k='profile' AND policy.audience='private') THEN
    IF visible OR (k<>'profile' AND released) THEN
      RAISE EXCEPTION 'Use access command' USING ERRCODE='P4090';
    END IF;
    changed:=false;
  END IF;
  IF changed AND policy.audience IN ('invited','link') THEN
    RAISE EXCEPTION 'Use access command' USING ERRCODE='P4090';
  END IF;
  UPDATE public.resource_access SET revision=revision+1,
    audience=CASE WHEN NOT changed THEN audience WHEN visible THEN 'public' ELSE 'private' END,
    published_at=CASE WHEN NOT changed THEN published_at WHEN released THEN coalesce(published_at,now()) END
    WHERE target_id=t;
  RETURN NULL;
END $$;

CREATE FUNCTION public.phase1_membership_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE lists uuid[]; recs uuid[]; stage text;
BEGIN
  SELECT mode INTO STRICT stage FROM public.phase1_policy_state;
  IF stage='off' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='collection_items' THEN
    lists:=ARRAY[OLD.collection_id,NEW.collection_id];
    recs:=ARRAY[OLD.recommendation_id,NEW.recommendation_id];
  ELSIF TG_TABLE_NAME='collection_list_links' THEN
    lists:=ARRAY[OLD.host_collection_id,OLD.linked_collection_id,NEW.host_collection_id,NEW.linked_collection_id];
  ELSE
    lists:=ARRAY[OLD.collection_id,NEW.collection_id];
  END IF;
  IF stage='enforce' AND (
    EXISTS (SELECT FROM public.collections c WHERE c.id=ANY(lists) AND NOT EXISTS
      (SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.collection_id=c.id))
    OR EXISTS (SELECT FROM public.recommendations r WHERE r.id=ANY(recs) AND NOT EXISTS
      (SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.recommendation_id=r.id))
  ) THEN RAISE EXCEPTION 'Missing policy' USING ERRCODE='P4090'; END IF;
  UPDATE public.resource_access p SET revision=revision+1 FROM public.content_targets t
    WHERE t.id=p.target_id AND (t.collection_id=ANY(lists) OR t.recommendation_id=ANY(recs));
  RETURN NULL;
END $$;
CREATE TRIGGER phase1_mirror_parent AFTER INSERT OR UPDATE OR DELETE ON public.creator_accounts
  FOR EACH ROW EXECUTE FUNCTION public.phase1_mirror_trigger('profile');
CREATE TRIGGER phase1_mirror_parent AFTER INSERT OR UPDATE OR DELETE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.phase1_mirror_trigger('collection');
CREATE TRIGGER phase1_mirror_parent AFTER INSERT OR UPDATE OR DELETE ON public.recommendations
  FOR EACH ROW EXECUTE FUNCTION public.phase1_mirror_trigger('recommendation');
CREATE TRIGGER phase1_mirror_parent AFTER INSERT OR UPDATE OR DELETE ON public.entities
  FOR EACH ROW EXECUTE FUNCTION public.phase1_mirror_trigger('entity');
CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.collection_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();
CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.collection_list_links
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();

CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.collection_media
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();
CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.guide_collection_details
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();
CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.guide_sections
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();
CREATE TRIGGER phase1_mirror_membership AFTER INSERT OR UPDATE OR DELETE ON public.place_collection_details
  FOR EACH ROW EXECUTE FUNCTION public.phase1_membership_trigger();

-- One additional gate per alias in the set-based legacy visibility joins.
-- A neutral entity passing this gate still requires a public recommendation path.
CREATE FUNCTION public.phase1_public(k text,parent uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE decision boolean;
BEGIN
  IF k IS NULL OR k NOT IN ('profile','collection','recommendation','entity') OR parent IS NULL THEN RETURN false; END IF;
  IF k='profile' AND EXISTS(SELECT FROM public.profile_editions WHERE account_id=parent)
    AND NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=parent AND status='published')
    THEN RETURN false; END IF;
  IF k='entity' AND EXISTS(SELECT FROM public.person_entity_details WHERE entity_id=parent AND suppressed_at IS NOT NULL)
    THEN RETURN false; END IF;
  SELECT k='entity' OR (p.audience='public' AND p.published_at IS NOT NULL) INTO decision
    FROM public.content_targets t LEFT JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.kind=k AND (t.profile_id=parent OR t.collection_id=parent OR t.recommendation_id=parent OR t.entity_id=parent);
  IF FOUND THEN RETURN coalesce(decision,false); END IF;
  RETURN EXISTS(SELECT FROM public.phase1_policy_state WHERE mode IN ('off','mirror'));
END $$;

-- Explicit old-client audience writes can be indistinguishable from a no-op
-- on the compatibility columns. Call under the existing parent lock before
-- applying those fields. Unrelated content edits do not use this guard.
CREATE FUNCTION public.phase1_legacy_edit(k text,parent uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE allowed boolean;
BEGIN
  SELECT p.audience NOT IN ('invited','link') AND NOT
         (p.managed AND p.audience='private' AND p.published_at IS NOT NULL AND k<>'profile')
    INTO allowed FROM public.content_targets t LEFT JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.kind=k AND (t.profile_id=parent OR t.collection_id=parent OR t.recommendation_id=parent);
  IF FOUND THEN RETURN coalesce(allowed,false); END IF;
  RETURN EXISTS(SELECT FROM public.phase1_policy_state WHERE mode IN ('off','mirror'));
END $$;
REVOKE ALL ON FUNCTION public.phase1_legacy_edit(text,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_legacy_edit(text,uuid) TO music_runtime;

-- Resolve current facts without granting the runtime table access. A valid
-- session is necessary even if a caller knows an account or invitation ID.
CREATE FUNCTION public.phase1_policy(k text,parent uuid,uid text,sid text,proof bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.content_targets%ROWTYPE; p public.resource_access%ROWTYPE;
  acct public.creator_accounts%ROWTYPE; aid uuid; cat text; version bigint;
  published boolean; eligible boolean; legacy boolean; visible boolean; discoverable boolean;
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
    END IF;
  END IF;
  eligible:=EXISTS(SELECT FROM public.content_targets x JOIN public.resource_access a ON a.target_id=x.id
                   WHERE x.profile_id=aid AND (a.audience='public')=(acct.public_profile AND acct.onboarding_status='complete'))
    AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid)
      OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid AND status='published'));
  IF NOT eligible THEN RETURN NULL; END IF;
  discoverable:=acct.onboarding_status='complete' AND acct.public_profile
    AND public.phase1_public('profile',aid)
    AND (cat IS NULL OR EXISTS(SELECT FROM public.account_category_settings WHERE account_id=aid AND category=cat AND is_public));
  visible:=legacy AND published AND discoverable;
  IF visible AND t.kind='recommendation' THEN
    visible:=EXISTS(SELECT FROM public.collection_items i JOIN public.collections c ON c.id=i.collection_id
      WHERE i.recommendation_id=t.recommendation_id AND c.archived_at IS NULL AND NOT c.is_sample
      AND c.visibility='public' AND c.publication_state='published' AND public.phase1_public('collection',c.id));
  END IF;
  via_link:=p.audience='link' AND published AND EXISTS(
    SELECT FROM public.share_links WHERE target_id=t.id AND digest=proof AND revoked_at IS NULL);
  IF NOT (owns OR edits OR (views AND published) OR via_link OR visible) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('targetId',t.id,'revision',p.revision,'audience',p.audience,
    'published',published,'kind',t.kind,'parentId',coalesce(t.collection_id,t.profile_id,t.recommendation_id),
    'ownerId',aid,'category',cat,'owner',owns,'editor',edits,'viewer',views,'linked',via_link,
    'sessionVersion',version,'publiclyVisible',visible,'discoverable',discoverable);
END $$;

CREATE FUNCTION public.phase1_change_access(t uuid,uid text,sid text,expected bigint,scope text,released boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; parent uuid; rev bigint;
BEGIN
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
  parent:=(facts->>'parentId')::uuid;
  PERFORM FROM public.creator_accounts WHERE id=(facts->>'ownerId')::uuid FOR UPDATE;
  IF facts->>'kind'='collection' THEN
    PERFORM FROM public.collections WHERE id=parent FOR UPDATE;
  ELSIF facts->>'kind'='recommendation' THEN
    PERFORM FROM public.recommendations WHERE id=parent FOR UPDATE;
  END IF;
  SELECT revision INTO rev FROM public.resource_access WHERE target_id=t FOR UPDATE;
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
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
  IF facts->>'kind'='collection' THEN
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

REVOKE ALL ON FUNCTION public.phase1_mirror(text,uuid),public.phase1_mirror_trigger(),
  public.phase1_membership_trigger(),public.phase1_public(text,uuid),public.phase1_policy(text,uuid,text,text,bytea),
  public.phase1_change_access(uuid,text,text,bigint,text,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_public(text,uuid),public.phase1_policy(text,uuid,text,text,bytea),
  public.phase1_change_access(uuid,text,text,bigint,text,boolean) TO music_runtime;

-- 0056's internal helper runs as the owner of the worker entrypoints. Keep
-- its original ownership and ACL. The worker login receives no policy grant.
GRANT EXECUTE ON FUNCTION public.phase1_public(text,uuid) TO app_enrichment_worker_owner;
CREATE OR REPLACE FUNCTION public.app_enrichment_worker_binding_eligible(
  p_binding_id uuid,p_generation_id uuid,p_observed_revision bigint
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_enrichment_bindings b
    JOIN public.app_enrichment_generations g ON g.id=b.current_generation_id AND g.binding_id=b.id
    JOIN public.creator_accounts a ON a.id=b.account_id
    JOIN public.account_category_settings s ON s.account_id=a.id AND s.category='apps'
    JOIN public.recommendations r ON r.id=b.recommendation_id AND r.account_id=b.account_id
    JOIN public.entities e ON e.id=r.entity_id
    WHERE b.id=p_binding_id AND g.id=p_generation_id AND b.binding_revision=p_observed_revision
      AND b.opt_in AND b.app_entity_id=r.entity_id AND g.app_entity_id=r.entity_id
      AND a.status='active' AND a.onboarding_status='complete' AND a.public_profile AND s.is_public
      AND public.phase1_public('profile',a.id)
      AND r.category='apps' AND r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample
      AND public.phase1_public('recommendation',r.id)
      AND e.kind='app' AND e.origin='manual' AND public.phase1_public('entity',e.id)
      AND NOT EXISTS (SELECT 1 FROM public.app_enrichment_generation_retirements x WHERE x.generation_id=g.id)
      AND EXISTS (
        SELECT 1 FROM public.collection_items i JOIN public.collections c
          ON c.id=i.collection_id AND c.account_id=i.account_id AND c.category=i.category
        WHERE i.recommendation_id=r.id AND i.account_id=r.account_id AND i.category='apps'
          AND c.archived_at IS NULL AND c.visibility='public' AND c.publication_state='published'
          AND NOT c.is_sample AND public.phase1_public('collection',c.id)
      )
  )
$$;
