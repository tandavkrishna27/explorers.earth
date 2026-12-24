-- Trip covers use the same owned collection-media slot and media lifecycle as Guides.
CREATE FUNCTION public.phase1_trip_cover_attachment(media uuid, public_only boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(
   SELECT FROM public.collection_media cm
   JOIN public.trips tr ON tr.itinerary_id=cm.collection_id AND tr.account_id=cm.account_id
   WHERE cm.media_id=media AND cm.slot='cover'
     AND (NOT public_only OR (public.phase1_policy('target',tr.target_id,NULL,NULL,NULL)->>'publiclyVisible')::boolean)
 )
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_cover_attachment(uuid,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_cover_attachment(uuid,boolean) TO music_runtime;

CREATE FUNCTION public.phase1_guard_trip_cover_asset()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF public.phase1_trip_cover_attachment(NEW.id,false) AND EXISTS(
   SELECT FROM public.media_assets WHERE id=NEW.id AND (status<>'ready' OR purpose<>'collection')
 ) THEN RAISE EXCEPTION 'Referenced Trip cover must remain ready' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.phase1_guard_trip_cover_asset() FROM PUBLIC,music_runtime;
CREATE CONSTRAINT TRIGGER phase1_trip_cover_asset_guard AFTER UPDATE OF status,purpose ON public.media_assets
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_trip_cover_asset();

CREATE FUNCTION public.phase1_set_trip_cover(sid text,uid text,action uuid,trip_id uuid,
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
 IF current_media IS NOT DISTINCT FROM media THEN RETURN tr.revision; END IF;
 IF media IS NULL THEN
   DELETE FROM public.collection_media WHERE collection_id=tr.itinerary_id AND slot='cover';
 ELSE
   PERFORM FROM public.media_assets WHERE id=media AND account_id=tr.account_id AND purpose='collection'
      AND status='ready' AND mime_type IN ('image/jpeg','image/png','image/webp','image/gif') FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid Trip cover' USING ERRCODE='23514'; END IF;
   INSERT INTO public.collection_media(collection_id,account_id,slot,media_id) VALUES(tr.itinerary_id,tr.account_id,'cover',media)
    ON CONFLICT(collection_id,slot) DO UPDATE SET media_id=excluded.media_id;
 END IF;
 -- Trip identity trigger advances the revision without changing the departure or its commitments.
 UPDATE public.trips SET title=tr.title WHERE id=trip_id RETURNING revision INTO tr.revision;
 RETURN tr.revision;
END $$;
REVOKE ALL ON FUNCTION public.phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,'startDate',tr.start_date,'endDate',tr.end_date,
   'timeZone',tr.departure_zone,'startsAt',tr.starts_at,'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
   'coverMediaId',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'publiclyVisible')::boolean THEN (
     SELECT cm.media_id FROM public.collection_media cm JOIN public.media_assets m ON m.id=cm.media_id AND m.account_id=cm.account_id
     WHERE cm.collection_id=tr.itinerary_id AND cm.account_id=tr.account_id AND cm.slot='cover' AND m.status='ready' AND m.purpose='collection'
   ) END,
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
 WHERE tr.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean WHEN proof IS NOT NULL THEN (p.scope->>'linked')::boolean
  ELSE (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR ((p.scope->>'viewer')::boolean AND (p.scope->>'published')::boolean)
    OR ((p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed')) END
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) TO music_runtime;
