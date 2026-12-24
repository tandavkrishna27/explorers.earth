SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.trips ADD COLUMN completed_at timestamptz,
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN first_archived_at timestamptz,
 ADD CHECK(archived_at IS NULL OR first_archived_at IS NOT NULL);
ALTER TABLE public.participations ADD COLUMN trip_confirmed_at timestamptz;

-- A cancelled or withdrawn row alone does not establish that the guest was ever confirmed.
UPDATE public.participations att SET trip_confirmed_at=coalesce(
 (SELECT min(ev.created_at) FROM public.change_events ev
  WHERE ev.target_id=att.target_id AND ev.event_type='approval' AND (
    EXISTS(SELECT FROM public.deliveries d WHERE d.event_id=ev.id AND d.channel='bell'
      AND d.user_id=att.user_id)
    OR EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=ev.action_id
      AND r.operation IN ('participation.decision','sharing.accept.invitation') AND r.user_id=att.user_id)
  )),att.updated_at)
WHERE EXISTS(SELECT FROM public.participation_targets p WHERE p.target_id=att.target_id AND p.trip_id IS NOT NULL)
 AND (att.state IN ('confirmed','removed')
   OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=att.target_id
     AND i.state='accepted' AND i.accepted_by=att.user_id)
   OR EXISTS(SELECT FROM public.change_events ev WHERE ev.target_id=att.target_id AND ev.event_type='approval'
     AND (EXISTS(SELECT FROM public.deliveries d WHERE d.event_id=ev.id AND d.channel='bell' AND d.user_id=att.user_id)
       OR EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=ev.action_id
         AND r.operation IN ('participation.decision','sharing.accept.invitation') AND r.user_id=att.user_id))));

CREATE FUNCTION public.phase1_record_trip_confirmation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.trip_confirmed_at:=CASE WHEN TG_OP='UPDATE' THEN OLD.trip_confirmed_at END;
 IF NEW.trip_confirmed_at IS NULL
   AND (NEW.state='confirmed' OR (TG_OP='UPDATE' AND OLD.state='confirmed'))
   AND EXISTS(SELECT FROM public.participation_targets WHERE target_id=NEW.target_id AND trip_id IS NOT NULL)
 THEN NEW.trip_confirmed_at:=clock_timestamp(); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.phase1_record_trip_confirmation() FROM PUBLIC,music_runtime;
CREATE TRIGGER phase1_record_trip_confirmation BEFORE INSERT OR UPDATE ON public.participations
 FOR EACH ROW EXECUTE FUNCTION public.phase1_record_trip_confirmation();

-- Retained confirmations on an archived Trip are history, while active Trips and
-- hosted Experiences still require organizers to resolve commitments before hiding.
CREATE OR REPLACE FUNCTION public.phase1_protect_commitment_visibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.audience IN ('invited','public') AND OLD.published_at IS NOT NULL
    AND (NEW.audience IN ('private','link') OR NEW.published_at IS NULL)
    AND (EXISTS(
      SELECT FROM public.trips tr JOIN public.content_targets ct ON ct.id=OLD.target_id
      WHERE (tr.target_id=ct.id OR tr.account_id=ct.profile_id) AND tr.first_archived_at IS NULL
       AND (EXISTS(SELECT FROM public.participations att WHERE att.target_id=tr.target_id
              AND att.state IN ('confirmed','requested'))
         OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=tr.target_id
              AND i.state='pending' AND i.expires_at>clock_timestamp()))
    ) OR EXISTS(
      SELECT FROM public.content_targets ct
      JOIN public.experience_runs r ON (r.target_id=ct.id OR r.offering_target=ct.id OR r.account_id=ct.profile_id
        OR EXISTS(SELECT FROM public.experience_sessions s WHERE s.run_id=r.id AND s.target_id=ct.id))
      JOIN public.participation_targets p ON p.target_id=r.target_id OR EXISTS(
        SELECT FROM public.experience_sessions s WHERE s.run_id=r.id AND s.target_id=p.target_id
          AND (ct.session_id IS NULL OR s.id=ct.session_id))
      WHERE ct.id=OLD.target_id AND (
        EXISTS(SELECT FROM public.participations att WHERE att.target_id=p.target_id AND att.state IN ('confirmed','requested'))
        OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=p.target_id
                   AND i.state='pending' AND i.expires_at>clock_timestamp()))
    ))
 THEN RAISE EXCEPTION 'Resolve participation before hiding dates' USING ERRCODE='P4090'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.phase1_trip_lifecycle(t uuid,uid text,sid text,action uuid,expected bigint,
 expected_access bigint,transition text,confirmation text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; facts jsonb; access public.resource_access%ROWTYPE; stamp timestamptz;
BEGIN
 IF transition IS NULL OR transition NOT IN ('complete','archive','restore','delete') OR
   NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
     AND r.operation='trip.lifecycle.'||transition AND r.scope_id=t AND r.status='pending'
     AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 facts:=public.phase1_policy('target',t,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 -- Same parent, Trip, access and pool order used by publication and participation decisions.
 PERFORM FROM public.creator_accounts WHERE id=(facts->>'ownerId')::uuid FOR UPDATE;
 SELECT * INTO tr FROM public.trips WHERE target_id=t FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO access FROM public.resource_access WHERE target_id=t FOR UPDATE;
 facts:=public.phase1_policy('target',t,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 IF tr.revision IS DISTINCT FROM expected OR access.revision IS DISTINCT FROM expected_access
 THEN RAISE EXCEPTION 'Trip lifecycle changed' USING ERRCODE='P4090'; END IF;
 PERFORM FROM public.participation_targets WHERE target_id=t FOR UPDATE;
 stamp:=clock_timestamp();

 IF transition='delete' THEN
  IF confirmation IS DISTINCT FROM tr.title THEN
   RAISE EXCEPTION 'Trip name did not match' USING ERRCODE='23514';
  END IF;
  IF (tr.archived_at IS NULL AND (access.audience<>'private' OR access.published_at IS NOT NULL
       OR tr.starts_at<=stamp))
    OR EXISTS(SELECT FROM public.participations WHERE target_id=t)
    OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=t AND i.state='accepted')
    OR EXISTS(SELECT FROM public.change_events e WHERE e.target_id=t AND e.event_type='approval')
  THEN RAISE EXCEPTION 'Trip has history or must be archived first' USING ERRCODE='P4090'; END IF;
  -- The scoped copy cleanup trigger deletes this Trip and its policy, never the source Guide.
  DELETE FROM public.collections WHERE id=tr.itinerary_id AND account_id=tr.account_id AND trip_copy=tr.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN expected+1;
 ELSIF transition='complete' THEN
  IF tr.archived_at IS NOT NULL OR num_nonnulls(tr.completed_at,tr.cancelled_at,tr.ended_early_at)>0
    OR tr.end_date IS NULL OR stamp<greatest(tr.starts_at,(tr.end_date+1)::timestamp AT TIME ZONE tr.departure_zone)
  THEN RAISE EXCEPTION 'Trip has not finished' USING ERRCODE='P4090'; END IF;
 ELSIF transition='archive' THEN
  IF tr.archived_at IS NOT NULL OR num_nonnulls(tr.completed_at,tr.cancelled_at,tr.ended_early_at)=0
  THEN RAISE EXCEPTION 'Record a Trip outcome before archiving' USING ERRCODE='P4090'; END IF;
 ELSE
  IF tr.archived_at IS NULL THEN RAISE EXCEPTION 'Trip is not archived' USING ERRCODE='P4090'; END IF;
 END IF;

 UPDATE public.participation_targets SET admissions_paused=true,invites_enabled=false,
  commitment_revision=commitment_revision+1 WHERE target_id=t;
 IF transition IN ('archive','restore') THEN
  IF transition='archive' THEN
   UPDATE public.participations SET state='declined',last_action_id=action,
    revision=revision+1,updated_at=stamp WHERE target_id=t AND state='requested';
  END IF;
  UPDATE public.share_links SET revoked_at=stamp WHERE target_id=t AND revoked_at IS NULL;
  UPDATE public.access_grants SET revoked_at=stamp WHERE target_id=t AND revoked_at IS NULL;
  UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL,pending_actor=NULL
   WHERE target_id=t AND state='pending';
 END IF;
 UPDATE public.trips SET completed_at=CASE WHEN transition='complete' THEN stamp ELSE completed_at END,
  archived_at=CASE transition WHEN 'archive' THEN stamp WHEN 'restore' THEN NULL ELSE archived_at END,
  first_archived_at=CASE WHEN transition='archive' THEN coalesce(first_archived_at,stamp) ELSE first_archived_at END
  WHERE id=tr.id RETURNING revision INTO expected;
 IF transition IN ('archive','restore') THEN
  UPDATE public.resource_access SET audience='private',published_at=NULL,managed=true,revision=revision+1 WHERE target_id=t;
 END IF;
 RETURN expected;
END $$;
REVOKE ALL ON FUNCTION public.phase1_trip_lifecycle(uuid,text,text,uuid,bigint,bigint,text,text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_lifecycle(uuid,text,text,uuid,bigint,bigint,text,text) TO music_runtime;

-- Archived Trips are available to the owner only. Historical participation is not a new content grant.
CREATE OR REPLACE FUNCTION public.phase1_policy(k text,parent uuid,uid text,sid text,proof bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.content_targets%ROWTYPE; p public.resource_access%ROWTYPE;
  acct public.creator_accounts%ROWTYPE; aid uuid; cat text; version bigint;
  published boolean; eligible boolean; legacy boolean; visible boolean; discoverable boolean;
  trip_archived boolean; trip_was_archived boolean;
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
    SELECT account_id,'guides',p.audience='public',archived_at IS NOT NULL,first_archived_at IS NOT NULL
      INTO aid,cat,legacy,trip_archived,trip_was_archived FROM public.trips WHERE id=t.trip_id;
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
    AND (cat IS NULL OR EXISTS(SELECT FROM public.account_category_settings WHERE account_id=aid AND category=cat AND is_public));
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

-- An archive or recorded end keeps admissions closed even after restoring or republishing.
CREATE OR REPLACE FUNCTION public.phase1_configure_trip_pool(target uuid,uid text,sid text,action uuid,
  expected bigint,expected_access bigint,next_mode text,next_capacity integer)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; trip public.trips%ROWTYPE; pool public.participation_targets%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.participation' AND r.scope_id=target AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips WHERE target_id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access WHERE target_id=target FOR SHARE;
 facts:=public.phase1_policy('target',target,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO pool FROM public.participation_targets WHERE target_id=target FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected OR (facts->>'revision')::bigint IS DISTINCT FROM expected_access
   OR num_nonnulls(trip.archived_at,trip.first_archived_at,trip.completed_at,trip.ended_early_at)>0
   OR pool.target_id IS NULL OR trip.cancelled_at IS NOT NULL OR trip.starts_at<=clock_timestamp()
   OR next_mode NOT IN ('view','instant','request')
   OR EXISTS(SELECT FROM public.participations WHERE target_id=target AND state IN ('requested','confirmed'))
 THEN RAISE EXCEPTION 'Trip participation conflict' USING ERRCODE='P4090'; END IF;
 UPDATE public.participation_targets SET mode=next_mode,capacity=next_capacity,invites_enabled=(next_mode<>'view') WHERE target_id=target;
 UPDATE public.trips SET title=trip.title WHERE id=trip.id RETURNING revision INTO expected;
 RETURN expected;
END $$;

-- Keep the complete authorized summary and add the owner lifecycle affordances there.
CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,'startDate',tr.start_date,'endDate',tr.end_date,
   'timeZone',tr.departure_zone,'startsAt',tr.starts_at,'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
   'coverMediaId',coalesce(cover_override.media_id,inherited.media_id),
   'restoresSourceCoverOnRemove',coalesce((p.scope->>'owner')::boolean,false)
     AND cover_override.media_id IS NOT NULL AND inherited.media_id IS NOT NULL,
   'destinationLabels',public.phase1_trip_destination_labels(d.multi_city,d.place_snapshot),
   'durationDays',CASE WHEN tr.start_date IS NOT NULL AND tr.end_date IS NOT NULL
     THEN tr.end_date-tr.start_date+1 ELSE nullif(itinerary.day_count,0) END,
   'groupOrigin',tr.group_origin,
   'overview',tr.overview,
   'meeting',jsonb_build_object('generalArea',tr.meeting->'generalArea','detailAudience',tr.meeting->'detailAudience',
     'placeName',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND tr.first_archived_at IS NULL AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'placeName' ELSE 'null'::jsonb END,
     'latitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND tr.first_archived_at IS NULL AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'latitude' ELSE 'null'::jsonb END,
     'longitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND tr.first_archived_at IS NULL AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'longitude' ELSE 'null'::jsonb END,
     'instructions',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND tr.first_archived_at IS NULL AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'instructions' ELSE 'null'::jsonb END),
   'cancelled',tr.cancelled_at IS NOT NULL,'endedEarly',tr.ended_early_at IS NOT NULL,'endedEarlyAt',tr.ended_early_at,
   'completed',tr.completed_at IS NOT NULL,'archived',tr.archived_at IS NOT NULL,
   'audience',p.scope->>'audience','published',(p.scope->>'published')::boolean,'accessRevision',(p.scope->>'revision')::bigint,
   'owner',coalesce((p.scope->>'owner')::boolean,false),'mode',coalesce(pool.mode,'view'),'capacity',pool.capacity,
   'openForParticipation',coalesce(pool.status='active' AND NOT pool.admissions_paused AND num_nonnulls(tr.ended_early_at,tr.completed_at,tr.first_archived_at)=0 AND pool.cutoff_at>statement_timestamp()
      AND pool.mode<>'view' AND (pool.capacity IS NULL OR pool.capacity>(SELECT count(*) FROM public.participations q WHERE q.target_id=tr.target_id AND q.state='confirmed')),false),
   'grants',CASE WHEN uid IS NULL OR public_only THEN '[]'::jsonb ELSE public.phase1_share('mine',uid,sid,target,'{}'::jsonb) END,
   'items',itinerary.items)
   || CASE WHEN (p.scope->>'owner')::boolean AND NOT public_only THEN jsonb_build_object(
     'canComplete',tr.archived_at IS NULL AND num_nonnulls(tr.completed_at,tr.cancelled_at,tr.ended_early_at)=0
       AND tr.end_date IS NOT NULL AND statement_timestamp()>=greatest(tr.starts_at,(tr.end_date+1)::timestamp AT TIME ZONE tr.departure_zone),
     'restored',tr.archived_at IS NULL AND tr.first_archived_at IS NOT NULL,
     'canArchive',tr.archived_at IS NULL AND num_nonnulls(tr.completed_at,tr.cancelled_at,tr.ended_early_at)>0,
     'canRestore',tr.archived_at IS NOT NULL,
     'canDelete',(tr.archived_at IS NOT NULL OR (p.scope->>'audience'='private' AND (p.scope->>'published')::boolean IS FALSE
       AND (tr.starts_at IS NULL OR tr.starts_at>statement_timestamp())))
       AND NOT EXISTS(SELECT FROM public.participations q WHERE q.target_id=target)
       AND NOT EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=target AND i.state='accepted')
       AND NOT EXISTS(SELECT FROM public.change_events e WHERE e.target_id=target AND e.event_type='approval')
   ) ELSE '{}'::jsonb END
 FROM public.trips tr JOIN public.creator_accounts acct ON acct.id=tr.account_id LEFT JOIN public.participation_targets pool ON pool.trip_id=tr.id
 LEFT JOIN public.guide_collection_details d ON d.collection_id=tr.itinerary_id AND d.account_id=tr.account_id
 CROSS JOIN LATERAL (
   SELECT count(*) AS day_count,coalesce(jsonb_agg(jsonb_build_object('id',gs.id,
     'title',coalesce(nullif(gs.title,''),'Day '||(gs.display_order+1))) ORDER BY gs.display_order),'[]'::jsonb) AS items
   FROM public.guide_sections gs WHERE gs.collection_id=tr.itinerary_id AND gs.archived_at IS NULL
 ) itinerary
 CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,proof) scope OFFSET 0) p
 LEFT JOIN LATERAL (
   SELECT cm.media_id FROM public.collection_media cm
   JOIN public.media_assets m ON m.id=cm.media_id AND m.account_id=cm.account_id
   WHERE cm.collection_id=tr.itinerary_id AND cm.account_id=tr.account_id AND cm.slot='cover'
     AND m.status='ready' AND m.purpose='collection'
 ) cover_override ON (p.scope->>'owner')::boolean OR (p.scope->>'publiclyVisible')::boolean
 LEFT JOIN LATERAL (
   SELECT tr.inherited_cover_media_id AS media_id
   WHERE tr.inherited_cover_media_id IS NOT NULL
     AND tr.inherited_cover_media_id=public.phase1_source_guide_cover(tr.source_guide_id,
       CASE WHEN (p.scope->>'owner')::boolean THEN tr.account_id END)
 ) inherited ON (p.scope->>'owner')::boolean OR (p.scope->>'publiclyVisible')::boolean
 WHERE tr.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean WHEN proof IS NOT NULL THEN (p.scope->>'linked')::boolean
  ELSE (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR ((p.scope->>'viewer')::boolean AND (p.scope->>'published')::boolean)
    OR (tr.first_archived_at IS NULL AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed')) END
$$;

-- Keep archived Trips addressable on the ordinary owner list.
CREATE OR REPLACE FUNCTION public.phase1_list_trips(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'tripId',q.id,'title',q.title,'startDate',q.start_date,'endDate',q.end_date,
   'timeZone',q.departure_zone,'sourceGuideId',q.source_guide_id,'cancelled',q.cancelled_at IS NOT NULL,
   'endedEarly',q.ended_early_at IS NOT NULL,'archived',q.archived_at IS NOT NULL,'completed',q.completed_at IS NOT NULL
 ) ORDER BY q.created_at DESC,q.id),'[]'))
 FROM public.phase1_trip_principal(sid) p
 CROSS JOIN LATERAL (SELECT t.id,t.title,t.start_date,t.end_date,t.departure_zone,
   t.source_guide_id,t.cancelled_at,t.ended_early_at,t.archived_at,t.completed_at,t.created_at
   FROM public.trips t WHERE t.account_id=p.account_id
   ORDER BY t.created_at DESC,t.id LIMIT 50) q
$$;

-- Redact historical Trip entries in the same snapshot used to authorize and paginate Timeline.
CREATE OR REPLACE FUNCTION public.phase1_timeline(
  uid text, sid text, email text, address_digest bytea, scope uuid, as_of timestamptz,
  after_bucket integer, after_time timestamptz, after_target uuid, page_size integer
) RETURNS TABLE(
  target_id uuid, run_id uuid, offering_id uuid, starts_at timestamptz, ends_at timestamptz,
  zone text, title text, cancelled boolean, organizer boolean, editor boolean, viewer boolean,
  state text, invite_id uuid, expires_at timestamptz, show_details boolean, bucket integer, sort_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
WITH login AS MATERIALIZED (
  SELECT u.id, (u.email_verified AND u.email = $3) AS recipient_matches
  FROM public.auth_session s
  JOIN public.auth_user u ON u.id = s.user_id
  JOIN public.user_security_state st ON st.user_id = u.id AND st.session_version = s.session_version
  WHERE u.id = $1 AND s.id = $2 AND st.blocked_at IS NULL
    AND $10 BETWEEN 1 AND 51
    AND EXISTS (SELECT FROM public.phase1_policy_state WHERE mode='enforce')
    AND s.expires_at > (statement_timestamp() AT TIME ZONE 'UTC')
    AND EXISTS (SELECT FROM public.auth_account g WHERE g.user_id = u.id AND g.provider_id = 'google')
    AND NOT EXISTS (
      SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id = b.account_id
      WHERE b.user_id = u.id AND a.status <> 'active'
    )
), owner_account AS MATERIALIZED (
  SELECT b.account_id
  FROM login JOIN public.initial_account_bindings b ON b.user_id = login.id
  JOIN public.account_memberships m ON m.account_id = b.account_id AND m.user_id = b.user_id AND m.role = 'owner'
), organizer AS (
  SELECT r.target_id
  FROM owner_account a JOIN public.experience_offerings o ON o.account_id = a.account_id
  JOIN public.experience_runs r ON r.offering_id = o.id
  JOIN public.experience_entity_details d ON d.entity_id = o.entity_id AND d.archived_at IS NULL
  WHERE r.mode = 'cohort' AND (o.assignment_id IS NULL OR EXISTS (
    SELECT FROM public.experience_assignments x
    WHERE x.id = o.assignment_id AND x.provider_id = o.account_id AND x.status = 'assigned'
  ))
  UNION ALL
  SELECT s.target_id
  FROM owner_account a JOIN public.experience_offerings o ON o.account_id = a.account_id
  JOIN public.experience_sessions s ON s.offering_id = o.id
  JOIN public.experience_entity_details d ON d.entity_id = o.entity_id AND d.archived_at IS NULL
  WHERE s.mode = 'drop_in' AND (o.assignment_id IS NULL OR EXISTS (
    SELECT FROM public.experience_assignments x
    WHERE x.id = o.assignment_id AND x.provider_id = o.account_id AND x.status = 'assigned'
  ))
  UNION ALL
  SELECT tr.target_id FROM owner_account a JOIN public.trips tr ON tr.account_id=a.account_id
  WHERE tr.starts_at IS NOT NULL OR tr.first_archived_at IS NOT NULL
), attendee AS (
  SELECT p.target_id, p.state, p.updated_at, p.trip_confirmed_at
  FROM login JOIN public.participations p ON p.user_id = login.id
), granted AS (
  SELECT g.target_id, bool_or(g.role = 'editor') AS editor, bool_or(g.role = 'viewer') AS viewer
  FROM login JOIN public.access_grants g ON g.user_id = login.id
  JOIN public.invitations i ON i.id = g.invitation_id AND i.state = 'accepted'
  JOIN public.resource_access policy ON policy.target_id = g.target_id
  WHERE g.revoked_at IS NULL AND policy.audience = 'invited'
  GROUP BY g.target_id
), invitee AS (
  SELECT DISTINCT ON (i.participant_target_id)
    i.participant_target_id AS target_id, i.id, i.expires_at
  FROM login JOIN public.invitations i ON login.recipient_matches AND i.address_digest = $4
  WHERE i.role = 'participant' AND i.state = 'pending'
    AND i.issued_at <= statement_timestamp() AND i.expires_at > statement_timestamp()
  ORDER BY i.participant_target_id, i.issued_at DESC, i.id
), candidates AS (
  SELECT organizer.target_id FROM organizer
  UNION SELECT attendee.target_id FROM attendee
  UNION SELECT granted.target_id FROM granted
  UNION SELECT invitee.target_id FROM invitee
), dated AS (
  SELECT c.target_id, r.id AS run_id, r.offering_id, r.starts_at, r.ends_at, r.details->'start'->>'zone' AS zone,
    o.overrides->>'title' AS title,
    r.cancelled_at IS NOT NULL AS cancelled,NULL::timestamptz AS first_archived_at,
    false AS trip_ended_early,false AS trip_completed
  FROM candidates c JOIN public.experience_runs r ON r.target_id = c.target_id
  JOIN public.experience_offerings o ON o.id = r.offering_id
  UNION ALL
  SELECT c.target_id, r.id, s.offering_id, s.starts_at, s.ends_at, s.details->'start'->>'zone',
    coalesce(s.details->>'title', o.overrides->>'title'),
    s.cancelled_at IS NOT NULL OR r.cancelled_at IS NOT NULL,NULL::timestamptz,false,false
  FROM candidates c JOIN public.experience_sessions s ON s.target_id = c.target_id
  JOIN public.experience_runs r ON r.id = s.run_id
  JOIN public.experience_offerings o ON o.id = s.offering_id
  UNION ALL
  SELECT c.target_id,tr.id,NULL::uuid,tr.starts_at,
    greatest(tr.starts_at,(tr.end_date+1)::timestamp AT TIME ZONE tr.departure_zone),
    tr.departure_zone,tr.title,tr.cancelled_at IS NOT NULL,tr.first_archived_at,
    tr.ended_early_at IS NOT NULL,tr.completed_at IS NOT NULL
  FROM candidates c JOIN public.trips tr ON tr.target_id=c.target_id
  WHERE tr.starts_at IS NOT NULL OR tr.first_archived_at IS NOT NULL
), scoped AS (
  SELECT d.*, owner.target_id IS NOT NULL AS organizer, coalesce(ed.editor,false) AND d.first_archived_at IS NULL AS editor,
    coalesce(ed.viewer AND f.published,false) AND d.first_archived_at IS NULL AS viewer,
    att.state, att.updated_at, att.trip_confirmed_at, inv.id AS invite_id, inv.expires_at,
    coalesce(f.eligible AND f.published, false) AS visible
  FROM dated d
  LEFT JOIN organizer owner USING (target_id)
  LEFT JOIN attendee att USING (target_id)
  LEFT JOIN public.participation_targets p USING (target_id)
  LEFT JOIN LATERAL public.phase1_seat_facts(d.target_id) f ON true
  LEFT JOIN granted ed ON ed.target_id = d.target_id AND f.eligible
  LEFT JOIN invitee inv ON inv.target_id = d.target_id AND f.eligible AND f.published
    AND p.status = 'active' AND p.invites_enabled AND NOT p.admissions_paused
    AND p.cutoff_at > statement_timestamp() AND d.first_archived_at IS NULL
  WHERE ($5::uuid IS NULL OR d.target_id = $5)
), authorized AS (
  SELECT *,
    CASE WHEN NOT show_details THEN 2 WHEN ends_at < $6::timestamptz THEN 1 ELSE 0 END AS bucket,
    CASE WHEN NOT show_details THEN date_trunc('milliseconds',coalesce(updated_at,first_archived_at)) WHEN ends_at < $6::timestamptz THEN to_timestamp(-extract(epoch FROM starts_at)) ELSE starts_at END AS sort_at
  FROM (SELECT *, (organizer AND starts_at IS NOT NULL) OR (first_archived_at IS NULL AND
    (editor OR viewer OR (visible AND (coalesce(state IN ('requested','confirmed'),false) OR invite_id IS NOT NULL))))
    AS show_details FROM scoped) visible_rows
  WHERE organizer OR (first_archived_at IS NOT NULL AND trip_confirmed_at IS NOT NULL)
    OR (first_archived_at IS NULL AND (editor OR viewer OR state IS NOT NULL OR invite_id IS NOT NULL))
)
SELECT target_id, CASE WHEN organizer THEN run_id END, CASE WHEN organizer THEN offering_id END,
  CASE WHEN show_details THEN starts_at END, CASE WHEN show_details THEN ends_at END,
  CASE WHEN show_details THEN zone END,
  CASE WHEN show_details THEN title WHEN first_archived_at IS NOT NULL THEN
    CASE WHEN cancelled THEN 'Cancelled Trip' WHEN trip_ended_early THEN 'Trip ended early'
      WHEN trip_completed THEN 'Completed Trip' ELSE 'Trip' END END,
  cancelled, organizer, editor, viewer, state, invite_id, expires_at, show_details, bucket, sort_at
FROM authorized
WHERE $7::int IS NULL OR (bucket,sort_at,target_id) > ($7,$8::timestamptz,$9::uuid)
ORDER BY bucket,sort_at,target_id LIMIT $10
$$;

-- Preserve the measured departure boundary and prevent replacing a recorded outcome.
CREATE OR REPLACE FUNCTION public.phase1_cancel_trip(target uuid,uid text,sid text,action uuid,expected bigint,expected_access bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; tr public.trips%ROWTYPE; pool_revision bigint; recipient record;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.cancel' AND r.scope_id=target AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips WHERE target_id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access WHERE target_id=target FOR SHARE;
 facts:=public.phase1_policy('target',target,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 IF tr.revision IS DISTINCT FROM expected OR (facts->>'revision')::bigint IS DISTINCT FROM expected_access
   OR num_nonnulls(tr.cancelled_at,tr.ended_early_at,tr.completed_at,tr.archived_at)>0
   OR tr.starts_at<=clock_timestamp() THEN RAISE EXCEPTION 'Trip cancellation conflict' USING ERRCODE='P4090'; END IF;
 UPDATE public.participation_targets SET status='cancelled',commitment_revision=commitment_revision+1
  WHERE target_id=target RETURNING commitment_revision INTO pool_revision;
 UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL
  WHERE participant_target_id=target AND state='pending';
 FOR recipient IN UPDATE public.participations SET state='cancelled',last_action_id=action,
  revision=revision+1,updated_at=clock_timestamp() WHERE target_id=target AND state IN ('confirmed','requested') RETURNING user_id
 LOOP
  PERFORM public.phase1_enqueue(action,gen_random_uuid(),target,pool_revision,'cancellation',
   jsonb_build_array(jsonb_build_object('channel','bell','loginId',recipient.user_id),
     jsonb_build_object('channel','email','loginId',recipient.user_id)));
 END LOOP;
 UPDATE public.trips SET cancelled_at=clock_timestamp() WHERE id=tr.id RETURNING revision INTO expected;
 RETURN expected;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_end_trip_early(target uuid,uid text,sid text,action uuid,expected bigint,expected_access bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; tr public.trips%ROWTYPE; pool_revision bigint; recipient record;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.end_early' AND r.scope_id=target AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips WHERE target_id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access WHERE target_id=target FOR SHARE;
 facts:=public.phase1_policy('target',target,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 IF tr.revision IS DISTINCT FROM expected OR (facts->>'revision')::bigint IS DISTINCT FROM expected_access
   OR num_nonnulls(tr.cancelled_at,tr.ended_early_at,tr.completed_at,tr.archived_at)>0 OR tr.starts_at IS NULL
   OR tr.starts_at>clock_timestamp() THEN
   RAISE EXCEPTION 'Trip end early conflict' USING ERRCODE='P4090';
 END IF;
 UPDATE public.participation_targets SET admissions_paused=true,
   commitment_revision=commitment_revision+1 WHERE target_id=target RETURNING commitment_revision INTO pool_revision;
 UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL
   WHERE participant_target_id=target AND state='pending';
 FOR recipient IN SELECT DISTINCT user_id FROM public.participations
   WHERE target_id=target AND state IN ('confirmed','requested')
 LOOP
  PERFORM public.phase1_enqueue(action,gen_random_uuid(),target,pool_revision,'ended_early',
   jsonb_build_array(jsonb_build_object('channel','bell','loginId',recipient.user_id),
     jsonb_build_object('channel','email','loginId',recipient.user_id)));
 END LOOP;
 UPDATE public.trips SET ended_early_at=clock_timestamp() WHERE id=tr.id RETURNING revision INTO expected;
 RETURN expected;
END $$;

-- Allow owner metadata edits on a restored private draft without rewriting the recorded departure.
CREATE OR REPLACE FUNCTION public.phase1_guard_ended_trip() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.ended_early_at IS NULL THEN RETURN NEW; END IF;
 IF (NEW.start_date,NEW.end_date,NEW.departure_zone,NEW.departure_time,NEW.departure_offset,NEW.starts_at,
    NEW.ended_early_at,NEW.cancelled_at) IS DISTINCT FROM
   (OLD.start_date,OLD.end_date,OLD.departure_zone,OLD.departure_time,OLD.departure_offset,OLD.starts_at,
    OLD.ended_early_at,OLD.cancelled_at)
   OR ((OLD.first_archived_at IS NULL OR OLD.archived_at IS NOT NULL) AND
     (NEW.title,NEW.public_sections,NEW.overview,NEW.meeting) IS DISTINCT FROM
     (OLD.title,OLD.public_sections,OLD.overview,OLD.meeting))
 THEN RAISE EXCEPTION 'Trip already ended early' USING ERRCODE='P4090'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_update_trip(sid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_collection bigint,input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE principal record; trip public.trips%ROWTYPE; itinerary_version bigint; access_version bigint;
 schedule_changed boolean; active boolean; access_audience text; access_published timestamptz; pool_revision bigint; recipient record; start_at timestamptz:=(input->>'startsAt')::timestamptz;
BEGIN
 SELECT * INTO principal FROM public.phase1_trip_principal(sid);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.user_id=principal.login_id
   AND r.scope_id=trip_id AND r.action_id=action AND r.operation='trip.edit' AND r.status='pending'
   AND r.xmin::text::bigint=(txid_current() % 4294967296) AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips t WHERE t.id=trip_id AND t.account_id=principal.account_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT revision INTO itinerary_version FROM public.collections WHERE id=trip.itinerary_id AND trip_copy=trip.id FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected_trip OR itinerary_version IS DISTINCT FROM expected_collection THEN RAISE EXCEPTION 'Trip changed' USING ERRCODE='P4090'; END IF;
 SELECT p.revision,p.audience,p.published_at INTO access_version,access_audience,access_published
  FROM public.resource_access p WHERE p.target_id=trip.target_id FOR SHARE;
 IF trip.archived_at IS NOT NULL OR (
   num_nonnulls(trip.cancelled_at,trip.ended_early_at,trip.completed_at)>0 AND
   (trip.first_archived_at IS NULL OR access_audience IS DISTINCT FROM 'private' OR access_published IS NOT NULL)
 ) THEN RAISE EXCEPTION 'Trip is closed' USING ERRCODE='P4090'; END IF;
 PERFORM FROM public.participation_targets p WHERE p.target_id=trip.target_id FOR UPDATE;
 IF jsonb_exists(input,'publicSections') AND input->'publicSections'<>'null'::jsonb AND (jsonb_typeof(input->'publicSections') IS DISTINCT FROM 'object'
   OR NOT jsonb_exists_all(input->'publicSections',ARRAY['transport','stay','tips'])
   OR ((input->'publicSections') - ARRAY['transport','stay','tips']::text[])<>'{}'::jsonb
   OR input->'publicSections'->>'transport' NOT IN ('true','false') OR input->'publicSections'->>'stay' NOT IN ('true','false')
   OR input->'publicSections'->>'tips' NOT IN ('true','false')) THEN RAISE EXCEPTION 'Invalid public sections' USING ERRCODE='23514'; END IF;
 IF jsonb_exists(input,'overview') AND input->'overview'<>'null'::jsonb AND NOT public.phase1_trip_overview_valid(input->'overview') THEN RAISE EXCEPTION 'Invalid Trip overview' USING ERRCODE='23514'; END IF;
 IF jsonb_exists(input,'meeting') AND input->'meeting'<>'null'::jsonb AND NOT public.phase1_trip_meeting_valid(input->'meeting') THEN RAISE EXCEPTION 'Invalid Trip meeting' USING ERRCODE='23514'; END IF;
 IF jsonb_exists(input,'groupOrigin') AND jsonb_typeof(input->'groupOrigin') NOT IN ('string','null')
 THEN RAISE EXCEPTION 'Invalid Trip group departure area' USING ERRCODE='23514'; END IF;
 schedule_changed:=(trip.start_date,trip.end_date,trip.departure_zone,trip.departure_time,trip.departure_offset,trip.starts_at)
   IS DISTINCT FROM ((input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone',(input->>'departureTime')::time,input->>'departureOffset',start_at);
 IF schedule_changed AND num_nonnulls(trip.cancelled_at,trip.ended_early_at,trip.completed_at)>0
 THEN RAISE EXCEPTION 'Past Trip schedules cannot change' USING ERRCODE='P4090'; END IF;
 active:=(EXISTS(SELECT FROM public.participations WHERE target_id=trip.target_id AND state IN ('requested','confirmed')) OR
   EXISTS(SELECT FROM public.invitations WHERE participant_target_id=trip.target_id AND state='pending' AND expires_at>clock_timestamp()));
 IF schedule_changed AND active AND (start_at IS NULL OR start_at<=clock_timestamp() OR (input->>'expectedAccessRevision')::bigint IS DISTINCT FROM access_version
   OR coalesce((input->>'confirmScheduleChange')::boolean,false) IS NOT TRUE) THEN RAISE EXCEPTION 'Confirm the Trip schedule change' USING ERRCODE='P4090'; END IF;
 IF input->>'title' IS NULL THEN RAISE EXCEPTION 'Trip title required' USING ERRCODE='23514'; END IF;
 UPDATE public.trips AS t SET title=input->>'title',start_date=(input->>'startDate')::date,end_date=(input->>'endDate')::date,
   departure_zone=input->>'timeZone',departure_time=(input->>'departureTime')::time,departure_offset=input->>'departureOffset',starts_at=start_at,
   public_sections=CASE WHEN input->'publicSections' IS NULL OR input->'publicSections'='null'::jsonb THEN t.public_sections ELSE input->'publicSections' END,
   group_origin=CASE WHEN jsonb_exists(input,'groupOrigin') THEN input->>'groupOrigin' ELSE t.group_origin END,
   overview=CASE WHEN input->'overview' IS NULL OR input->'overview'='null'::jsonb THEN t.overview ELSE input->'overview' END,
   meeting=CASE WHEN input->'meeting' IS NULL OR input->'meeting'='null'::jsonb THEN t.meeting ELSE input->'meeting' END
   WHERE t.id=trip_id RETURNING * INTO trip;
 IF schedule_changed AND active THEN
   UPDATE public.participation_targets SET commitment_revision=commitment_revision+1 WHERE target_id=trip.target_id RETURNING commitment_revision INTO pool_revision;
   UPDATE public.invitations SET expires_at=least(expires_at,trip.starts_at) WHERE participant_target_id=trip.target_id AND state='pending' AND expires_at>clock_timestamp();
   FOR recipient IN SELECT DISTINCT user_id FROM public.participations WHERE target_id=trip.target_id AND state IN ('requested','confirmed') LOOP
    PERFORM public.phase1_enqueue(action,gen_random_uuid(),trip.target_id,pool_revision,'schedule',jsonb_build_array(
      jsonb_build_object('channel','bell','loginId',recipient.user_id),jsonb_build_object('channel','email','loginId',recipient.user_id)));
   END LOOP;
 END IF;
 IF input->>'title' IS DISTINCT FROM (SELECT c.title FROM public.collections c WHERE id=trip.itinerary_id) THEN
   UPDATE public.collections SET title=input->>'title',revision=revision+1,updated_at=clock_timestamp() WHERE id=trip.itinerary_id RETURNING revision INTO itinerary_version;
 END IF;
 RETURN jsonb_build_object('tripId',trip.id,'targetId',trip.target_id,'itineraryId',trip.itinerary_id,'tripRevision',trip.revision,'collectionRevision',itinerary_version);
END $$;
