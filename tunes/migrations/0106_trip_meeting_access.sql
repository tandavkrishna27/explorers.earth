SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.phase1_trip_meeting_valid(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_typeof(value)='object'
   AND value ?& ARRAY['generalArea','detailAudience','placeName','latitude','longitude','instructions']
   AND (value-ARRAY['generalArea','detailAudience','placeName','latitude','longitude','instructions']::text[])='{}'::jsonb
   AND (value->'generalArea'='null'::jsonb OR (jsonb_typeof(value->'generalArea')='string' AND length(value->>'generalArea')<=300))
   AND jsonb_typeof(value->'detailAudience')='string' AND value->>'detailAudience' IN ('viewers','confirmed')
   AND (value->'placeName'='null'::jsonb OR (jsonb_typeof(value->'placeName')='string' AND length(value->>'placeName')<=200))
   AND ((value->'latitude'='null'::jsonb AND value->'longitude'='null'::jsonb) OR
     (jsonb_typeof(value->'latitude')='number' AND (value->>'latitude')::numeric BETWEEN -90 AND 90 AND
      jsonb_typeof(value->'longitude')='number' AND (value->>'longitude')::numeric BETWEEN -180 AND 180))
   AND (value->'instructions'='null'::jsonb OR (jsonb_typeof(value->'instructions')='string' AND length(value->>'instructions')<=2000))
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_meeting_valid(jsonb) FROM PUBLIC,music_runtime;

ALTER TABLE public.trips ADD COLUMN meeting jsonb NOT NULL
 DEFAULT '{"generalArea":null,"detailAudience":"viewers","placeName":null,"latitude":null,"longitude":null,"instructions":null}'::jsonb
 CHECK(public.phase1_trip_meeting_valid(meeting));

CREATE OR REPLACE FUNCTION public.phase1_guard_ended_trip() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.ended_early_at IS NOT NULL AND
   (NEW.title,NEW.start_date,NEW.end_date,NEW.departure_zone,NEW.departure_time,NEW.departure_offset,NEW.starts_at,
    NEW.public_sections,NEW.overview,NEW.meeting,NEW.cancelled_at) IS DISTINCT FROM
   (OLD.title,OLD.start_date,OLD.end_date,OLD.departure_zone,OLD.departure_time,OLD.departure_offset,OLD.starts_at,
    OLD.public_sections,OLD.overview,OLD.meeting,OLD.cancelled_at) THEN
   RAISE EXCEPTION 'Trip already ended early' USING ERRCODE='P4090';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_update_trip(sid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_collection bigint,input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE principal record; trip public.trips%ROWTYPE; itinerary_version bigint; access_version bigint;
 schedule_changed boolean; active boolean; pool_revision bigint; recipient record; start_at timestamptz:=(input->>'startsAt')::timestamptz;
BEGIN
 SELECT * INTO principal FROM public.phase1_trip_principal(sid);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.user_id=principal.login_id
   AND r.scope_id=trip_id AND r.action_id=action AND r.operation='trip.edit' AND r.status='pending'
   AND r.xmin::text::bigint=(txid_current() % 4294967296) AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips t WHERE t.id=trip_id AND t.account_id=principal.account_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT revision INTO itinerary_version FROM public.collections WHERE id=trip.itinerary_id AND trip_copy=trip.id FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected_trip OR itinerary_version IS DISTINCT FROM expected_collection THEN RAISE EXCEPTION 'Trip changed' USING ERRCODE='P4090'; END IF;
 IF trip.cancelled_at IS NOT NULL OR trip.ended_early_at IS NOT NULL THEN RAISE EXCEPTION 'Trip is closed' USING ERRCODE='P4090'; END IF;
 SELECT revision INTO access_version FROM public.resource_access p WHERE p.target_id=trip.target_id FOR SHARE;
 PERFORM FROM public.participation_targets p WHERE p.target_id=trip.target_id FOR UPDATE;
 IF jsonb_exists(input,'publicSections') AND input->'publicSections'<>'null'::jsonb AND (jsonb_typeof(input->'publicSections') IS DISTINCT FROM 'object'
   OR NOT jsonb_exists_all(input->'publicSections',ARRAY['transport','stay','tips'])
   OR ((input->'publicSections') - ARRAY['transport','stay','tips']::text[])<>'{}'::jsonb
   OR input->'publicSections'->>'transport' NOT IN ('true','false') OR input->'publicSections'->>'stay' NOT IN ('true','false')
   OR input->'publicSections'->>'tips' NOT IN ('true','false')) THEN RAISE EXCEPTION 'Invalid public sections' USING ERRCODE='23514'; END IF;
 IF jsonb_exists(input,'overview') AND input->'overview'<>'null'::jsonb AND NOT public.phase1_trip_overview_valid(input->'overview') THEN RAISE EXCEPTION 'Invalid Trip overview' USING ERRCODE='23514'; END IF;
 IF jsonb_exists(input,'meeting') AND input->'meeting'<>'null'::jsonb AND NOT public.phase1_trip_meeting_valid(input->'meeting') THEN RAISE EXCEPTION 'Invalid Trip meeting' USING ERRCODE='23514'; END IF;
 schedule_changed:=(trip.start_date,trip.end_date,trip.departure_zone,trip.departure_time,trip.departure_offset,trip.starts_at)
   IS DISTINCT FROM ((input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone',(input->>'departureTime')::time,input->>'departureOffset',start_at);
 active:=(EXISTS(SELECT FROM public.participations WHERE target_id=trip.target_id AND state IN ('requested','confirmed')) OR
   EXISTS(SELECT FROM public.invitations WHERE participant_target_id=trip.target_id AND state='pending' AND expires_at>clock_timestamp()));
 IF schedule_changed AND active AND (start_at IS NULL OR start_at<=clock_timestamp() OR (input->>'expectedAccessRevision')::bigint IS DISTINCT FROM access_version
   OR coalesce((input->>'confirmScheduleChange')::boolean,false) IS NOT TRUE) THEN RAISE EXCEPTION 'Confirm the Trip schedule change' USING ERRCODE='P4090'; END IF;
 IF input->>'title' IS NULL THEN RAISE EXCEPTION 'Trip title required' USING ERRCODE='23514'; END IF;
 UPDATE public.trips AS t SET title=input->>'title',start_date=(input->>'startDate')::date,end_date=(input->>'endDate')::date,
   departure_zone=input->>'timeZone',departure_time=(input->>'departureTime')::time,departure_offset=input->>'departureOffset',starts_at=start_at,
   public_sections=CASE WHEN input->'publicSections' IS NULL OR input->'publicSections'='null'::jsonb THEN t.public_sections ELSE input->'publicSections' END,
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
REVOKE ALL ON FUNCTION public.phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,'startDate',tr.start_date,'endDate',tr.end_date,
   'timeZone',tr.departure_zone,'startsAt',tr.starts_at,'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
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
