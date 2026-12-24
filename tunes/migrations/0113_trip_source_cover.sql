-- Inheritance remembers the asset seen at copy time without attaching it to the Trip.
-- This identifier does not retain the source asset. Every read rechecks the live attachment.
ALTER TABLE public.trips ADD COLUMN inherited_cover_media_id uuid;

CREATE FUNCTION public.phase1_source_guide_cover(guide_id uuid,owner_account uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT m.id FROM public.collections c
 JOIN public.creator_accounts a ON a.id=c.account_id
 JOIN public.collection_media cm ON cm.collection_id=c.id AND cm.account_id=c.account_id AND cm.slot='cover'
 JOIN public.media_assets m ON m.id=cm.media_id AND m.account_id=cm.account_id
 WHERE c.id=guide_id AND c.category='guides' AND c.trip_copy IS NULL AND NOT c.is_sample AND c.archived_at IS NULL
   AND m.status='ready' AND m.purpose='collection'
   AND m.mime_type IN ('image/jpeg','image/png','image/webp','image/gif')
   AND a.status='active' AND (c.account_id=owner_account OR (
     a.onboarding_status='complete' AND a.public_profile AND public.phase1_public('profile',a.id)
     AND c.visibility='public' AND c.publication_state='published' AND public.phase1_public('collection',c.id)
     AND EXISTS(SELECT FROM public.account_category_settings s
       WHERE s.account_id=c.account_id AND s.category='guides' AND s.is_public)
   ))
$$;
REVOKE ALL ON FUNCTION public.phase1_source_guide_cover(uuid,uuid) FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_capture_trip_source_cover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.inherited_cover_media_id:=public.phase1_source_guide_cover(NEW.source_guide_id,NEW.account_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.phase1_capture_trip_source_cover() FROM PUBLIC,music_runtime;
CREATE TRIGGER phase1_capture_trip_source_cover BEFORE INSERT ON public.trips
 FOR EACH ROW EXECUTE FUNCTION public.phase1_capture_trip_source_cover();

CREATE OR REPLACE FUNCTION public.phase1_set_trip_cover(sid text,uid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_plan bigint,media uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_revision bigint; current_media uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
    AND r.scope_id=trip_id AND r.operation='trip.cover.edit' AND r.status='pending'
    AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND OR (public.phase1_policy('target',tr.target_id,uid,sid,NULL)->>'owner')::boolean IS NOT TRUE
 THEN RETURN NULL; END IF;
 SELECT revision INTO plan_revision FROM public.collections WHERE id=tr.itinerary_id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.ended_early_at IS NOT NULL
    OR tr.revision IS DISTINCT FROM expected_trip OR plan_revision IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip cover conflict' USING ERRCODE='P4090'; END IF;
 SELECT cm.media_id INTO current_media FROM public.collection_media cm WHERE cm.collection_id=tr.itinerary_id AND cm.slot='cover';
 IF current_media IS NOT DISTINCT FROM media AND (media IS NOT NULL OR tr.inherited_cover_media_id IS NULL)
 THEN RETURN tr.revision; END IF;
 IF media IS NULL THEN
   IF current_media IS NULL THEN
     -- Removing the inherited cover itself opts this Trip out. Removing an override restores the fallback.
     tr.inherited_cover_media_id:=NULL;
   ELSE
     DELETE FROM public.collection_media WHERE collection_id=tr.itinerary_id AND slot='cover';
   END IF;
 ELSE
   PERFORM FROM public.media_assets WHERE id=media AND account_id=tr.account_id AND purpose='collection'
      AND status='ready' AND mime_type IN ('image/jpeg','image/png','image/webp','image/gif') FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid Trip cover' USING ERRCODE='23514'; END IF;
   INSERT INTO public.collection_media(collection_id,account_id,slot,media_id) VALUES(tr.itinerary_id,tr.account_id,'cover',media)
    ON CONFLICT(collection_id,slot) DO UPDATE SET media_id=excluded.media_id;
 END IF;
 -- Trip identity trigger advances the revision without changing the departure or its commitments.
 UPDATE public.trips SET inherited_cover_media_id=tr.inherited_cover_media_id WHERE id=trip_id RETURNING revision INTO tr.revision;
 RETURN tr.revision;
END $$;
REVOKE ALL ON FUNCTION public.phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,'startDate',tr.start_date,'endDate',tr.end_date,
   'timeZone',tr.departure_zone,'startsAt',tr.starts_at,'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
   'coverMediaId',coalesce(cover_override.media_id,inherited.media_id),
   'restoresSourceCoverOnRemove',coalesce((p.scope->>'owner')::boolean,false)
     AND cover_override.media_id IS NOT NULL AND inherited.media_id IS NOT NULL,
   'groupOrigin',tr.group_origin,
   'overview',tr.overview,
   'meeting',jsonb_build_object('generalArea',tr.meeting->'generalArea','detailAudience',tr.meeting->'detailAudience',
     'placeName',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'placeName' ELSE 'null'::jsonb END,
     'latitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'latitude' ELSE 'null'::jsonb END,
     'longitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'longitude' ELSE 'null'::jsonb END,
     'instructions',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'instructions' ELSE 'null'::jsonb END),
   'cancelled',tr.cancelled_at IS NOT NULL,'endedEarly',tr.ended_early_at IS NOT NULL,'endedEarlyAt',tr.ended_early_at,
   'audience',p.scope->>'audience','published',(p.scope->>'published')::boolean,'accessRevision',(p.scope->>'revision')::bigint,
   'owner',coalesce((p.scope->>'owner')::boolean,false),'mode',coalesce(pool.mode,'view'),'capacity',pool.capacity,
   'openForParticipation',coalesce(pool.status='active' AND NOT pool.admissions_paused AND tr.ended_early_at IS NULL AND pool.cutoff_at>statement_timestamp()
      AND pool.mode<>'view' AND (pool.capacity IS NULL OR pool.capacity>(SELECT count(*) FROM public.participations q WHERE q.target_id=tr.target_id AND q.state='confirmed')),false),
   'grants',CASE WHEN uid IS NULL OR public_only THEN '[]'::jsonb ELSE public.phase1_share('mine',uid,sid,target,'{}'::jsonb) END,
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',gs.id,'title',coalesce(nullif(gs.title,''),'Day '||(gs.display_order+1))) ORDER BY gs.display_order)
      FROM public.guide_sections gs WHERE gs.collection_id=tr.itinerary_id AND gs.archived_at IS NULL),'[]'::jsonb))
 FROM public.trips tr JOIN public.creator_accounts acct ON acct.id=tr.account_id LEFT JOIN public.participation_targets pool ON pool.trip_id=tr.id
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
    OR ((p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed')) END
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) TO music_runtime;
