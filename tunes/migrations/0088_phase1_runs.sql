SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.content_targets
 DROP CONSTRAINT target_single_parent, DROP CONSTRAINT target_kind_matches,
 ADD COLUMN run_id uuid UNIQUE, ADD COLUMN session_id uuid UNIQUE,
 ADD UNIQUE(id,run_id), ADD UNIQUE(id,session_id),
 ADD CONSTRAINT target_single_parent CHECK(num_nonnulls(profile_id,collection_id,entity_id,recommendation_id,offering_id,run_id,session_id)=1),
 ADD CONSTRAINT target_kind_matches CHECK(
   (kind='profile' AND profile_id IS NOT NULL) OR (kind='collection' AND collection_id IS NOT NULL)
   OR (kind='entity' AND entity_id IS NOT NULL) OR (kind='recommendation' AND recommendation_id IS NOT NULL)
   OR (kind='offering' AND offering_id IS NOT NULL) OR (kind='run' AND run_id IS NOT NULL)
   OR (kind='session' AND session_id IS NOT NULL));

ALTER TABLE public.experience_offerings ADD UNIQUE(id,target_id,account_id);
CREATE TABLE public.experience_runs (
 id uuid PRIMARY KEY,
 target_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 offering_id uuid NOT NULL,
 offering_target uuid NOT NULL,
 account_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN ('cohort','drop_in')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 start_date date NOT NULL, end_date date NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>starts_at),
 venue_id uuid GENERATED ALWAYS AS ((details->>'venueId')::uuid) STORED,
 instructor_id uuid GENERATED ALWAYS AS ((details->>'instructorId')::uuid) STORED,
 FOREIGN KEY(venue_id,offering_target) REFERENCES public.experience_locations(id,parent_id)
   DEFERRABLE INITIALLY DEFERRED,
 cutoff_at timestamptz GENERATED ALWAYS AS (CASE WHEN mode='cohort' THEN starts_at END) STORED,
 CHECK(jsonb_typeof(details->'recurrence') IN ('string','null')),
 CHECK(end_date>=start_date AND (details->>'mode') IS NOT DISTINCT FROM mode),
 CHECK(details - ARRAY['mode','start','end','venueId','instructorId','recurrence']='{}'),
 FOREIGN KEY(offering_id,offering_target,account_id) REFERENCES public.experience_offerings(id,target_id,account_id) ON DELETE CASCADE,
 UNIQUE(id,offering_id,offering_target,account_id,mode),
 FOREIGN KEY(target_id,id) REFERENCES public.content_targets(id,run_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX offering_runs ON public.experience_runs(offering_id,starts_at);
CREATE TABLE public.experience_sessions (
 id uuid PRIMARY KEY,
 target_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 offering_id uuid NOT NULL,
 offering_target uuid NOT NULL,
 account_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN ('cohort','drop_in')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 start_date date NOT NULL, end_date date NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>starts_at),
 venue_id uuid GENERATED ALWAYS AS ((details->>'venueId')::uuid) STORED,
 instructor_id uuid GENERATED ALWAYS AS ((details->>'instructorId')::uuid) STORED,
 FOREIGN KEY(venue_id,offering_target) REFERENCES public.experience_locations(id,parent_id)
   DEFERRABLE INITIALLY DEFERRED,
 cutoff_at timestamptz GENERATED ALWAYS AS (CASE WHEN mode='drop_in' THEN starts_at END) STORED,
 run_id uuid NOT NULL,
 CHECK(details ? 'title' AND jsonb_typeof(details->'title')='string' AND btrim(details->>'title')<>''),
 CHECK(details - ARRAY['title','start','end','venueId','instructorId']='{}'),
 FOREIGN KEY(run_id,offering_id,offering_target,account_id,mode)
   REFERENCES public.experience_runs(id,offering_id,offering_target,account_id,mode)
   ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(target_id,id) REFERENCES public.content_targets(id,session_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX run_sessions ON public.experience_sessions(run_id,starts_at);
ALTER TABLE public.content_targets
 ADD FOREIGN KEY(run_id) REFERENCES public.experience_runs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 ADD FOREIGN KEY(session_id) REFERENCES public.experience_sessions(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.restricted_logistics (
 target_id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('run','session')),
 FOREIGN KEY(target_id,kind) REFERENCES public.content_targets(id,kind) ON DELETE CASCADE,
 key_version integer NOT NULL CHECK(key_version>0),
 ciphertext text NOT NULL CHECK(btrim(ciphertext)<>'')
);

CREATE FUNCTION public.phase1_date_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE point jsonb; instant timestamptz; local_time timestamp; instructor uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (OLD.id,OLD.target_id,OLD.offering_id,OLD.account_id) IS DISTINCT FROM
      (NEW.id,NEW.target_id,NEW.offering_id,NEW.account_id)
   THEN RAISE EXCEPTION 'Immutable schedule identity' USING ERRCODE='23514'; END IF;
   NEW.revision:=OLD.revision+1;
 ELSE
   IF TG_TABLE_NAME='experience_runs' THEN
     INSERT INTO public.content_targets(id,kind,run_id) VALUES(NEW.target_id,'run',NEW.id);
   ELSE
     INSERT INTO public.content_targets(id,kind,session_id) VALUES(NEW.target_id,'session',NEW.id);
   END IF;
 END IF;
 -- Preserve the API's exact wall clock, zone and chosen offset in details.
 FOREACH point IN ARRAY ARRAY[NEW.details->'start',NEW.details->'end'] LOOP
   instant:=(point->>'instant')::timestamptz;
   local_time:=(point->>'date')::date+(point->>'time')::time;
   IF (jsonb_typeof(point)='object' AND point - ARRAY['date','time','zone','offset','instant']='{}'
       AND point->>'offset' ~ '^[+-][0-9]{2}:[0-9]{2}$'
       AND instant AT TIME ZONE (point->>'zone')=local_time
       AND instant AT TIME ZONE 'UTC'=local_time-(point->>'offset')::interval) IS NOT TRUE
   THEN RAISE EXCEPTION 'Invalid local schedule' USING ERRCODE='23514'; END IF;
 END LOOP;
 NEW.starts_at:=(NEW.details#>>'{start,instant}')::timestamptz;
 NEW.ends_at:=(NEW.details#>>'{end,instant}')::timestamptz;
 NEW.start_date:=(NEW.details#>>'{start,date}')::date;
 NEW.end_date:=(NEW.details#>>'{end,date}')::date;
 instructor:=(NEW.details->>'instructorId')::uuid;
 IF instructor<>NEW.account_id THEN
   PERFORM FROM public.public_credits c WHERE c.subject_id=NEW.offering_target AND c.profile_id=instructor
     AND c.role='instructor' AND c.accepted_at<=now() AND c.revoked_at IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable instructor' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='experience_runs' THEN
   IF EXISTS(SELECT FROM public.experience_steps WHERE parent_id=NEW.offering_target AND day>NEW.end_date-NEW.start_date+1)
   THEN RAISE EXCEPTION 'Outline exceeds schedule' USING ERRCODE='23514'; END IF;
 ELSE
   IF TG_OP='UPDATE' AND NEW.run_id<>OLD.run_id THEN
     RAISE EXCEPTION 'Immutable session parent' USING ERRCODE='23514';
   END IF;
   PERFORM FROM public.experience_runs WHERE id=NEW.run_id AND starts_at<=NEW.starts_at AND ends_at>=NEW.ends_at FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Session outside run' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_date_identity BEFORE INSERT OR UPDATE ON public.experience_runs
 FOR EACH ROW EXECUTE FUNCTION public.phase1_date_identity();
CREATE TRIGGER phase1_date_identity BEFORE INSERT OR UPDATE ON public.experience_sessions
 FOR EACH ROW EXECUTE FUNCTION public.phase1_date_identity();

-- The offering editor replaces the outline and locations in one transaction.
CREATE FUNCTION public.phase1_outline_day() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM public.experience_runs WHERE offering_target=NEW.parent_id AND NEW.day>end_date-start_date+1)
 THEN RAISE EXCEPTION 'Outline exceeds schedule' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_outline_day BEFORE INSERT OR UPDATE ON public.experience_steps
 FOR EACH ROW WHEN (NEW.hosted AND NEW.day IS NOT NULL) EXECUTE FUNCTION public.phase1_outline_day();

-- Validate retained sessions after a parent and its children move together.
CREATE FUNCTION public.phase1_run_bounds() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM public.experience_runs r JOIN public.experience_sessions s ON s.run_id=r.id
   WHERE r.id=NEW.id AND (s.starts_at<r.starts_at OR s.ends_at>r.ends_at))
 THEN RAISE EXCEPTION 'Session outside run' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER phase1_run_bounds AFTER UPDATE ON public.experience_runs
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_run_bounds();

CREATE FUNCTION public.phase1_save_run(p_user text,p_actor uuid,p_offering uuid,p_run uuid,p_expected bigint,p_data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE parent_target uuid; current_revision bigint; date_target uuid; item jsonb; data jsonb;
 session_key uuid; date_kind text; seat_mode text:=p_data->>'mode';
BEGIN
 PERFORM FROM public.initial_account_bindings b JOIN public.account_memberships m USING(account_id,user_id)
   JOIN public.creator_accounts a ON a.id=b.account_id
   WHERE b.user_id=p_user AND b.account_id=p_actor AND m.role='owner' AND a.status='active'
   FOR SHARE OF b,m,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing organizer' USING ERRCODE='42501'; END IF;

 SELECT o.target_id INTO parent_target FROM public.experience_offerings o
   JOIN public.experience_entity_details d ON d.entity_id=o.entity_id
   WHERE o.id=p_offering AND o.account_id=p_actor AND (d.form='shared' OR d.archived_at IS NULL) FOR UPDATE OF o FOR SHARE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable offering' USING ERRCODE='42501'; END IF;
 PERFORM FROM public.experience_offerings o JOIN public.experience_assignments a ON a.id=o.assignment_id
   WHERE o.id=p_offering AND a.provider_id=p_actor AND a.status='assigned' FOR SHARE OF a;
 IF NOT FOUND AND EXISTS(SELECT FROM public.experience_offerings WHERE id=p_offering AND assignment_id IS NOT NULL)
 THEN RAISE EXCEPTION 'Unavailable assignment' USING ERRCODE='42501'; END IF;

 IF p_expected IS NOT NULL THEN
   SELECT revision INTO current_revision FROM public.experience_runs WHERE id=p_run AND offering_id=p_offering FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable run' USING ERRCODE='42501'; END IF;
   IF current_revision<>p_expected THEN RAISE EXCEPTION 'Run changed' USING ERRCODE='P4090'; END IF;
 END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_data->'sessions') v GROUP BY (v->>'id')::uuid HAVING count(*)>1)
 THEN RAISE EXCEPTION 'Duplicate session' USING ERRCODE='23514'; END IF;

 -- Always save the run first. Omitted sessions and omitted ciphertext survive.
 FOR date_kind,item IN
   SELECT 'run',p_data UNION ALL SELECT 'session',v FROM jsonb_array_elements(p_data->'sessions') v
   ORDER BY 1
 LOOP
   data:=item-'logistics';
   IF date_kind='run' THEN
     IF p_expected IS NULL THEN
       INSERT INTO public.experience_runs(id,offering_id,offering_target,account_id,mode,details)
         VALUES(p_run,p_offering,parent_target,p_actor,seat_mode,data-'sessions') RETURNING target_id INTO date_target;
     ELSE
       UPDATE public.experience_runs SET mode=seat_mode,details=data-'sessions'
         WHERE id=p_run RETURNING target_id INTO date_target;
     END IF;
   ELSE
     session_key:=(item->>'id')::uuid;
     IF NOT (item ? 'logistics') AND EXISTS(SELECT FROM public.experience_sessions
         WHERE id=session_key AND run_id=p_run AND mode=seat_mode AND details=data-'id')
     THEN CONTINUE; END IF;
     UPDATE public.experience_sessions SET mode=seat_mode,details=data-'id'
       WHERE id=session_key AND run_id=p_run RETURNING target_id INTO date_target;
     IF NOT FOUND THEN
       INSERT INTO public.experience_sessions(id,run_id,offering_id,offering_target,account_id,mode,details)
         VALUES(session_key,p_run,p_offering,parent_target,p_actor,seat_mode,data-'id') RETURNING target_id INTO date_target;
     END IF;
   END IF;
   IF item->'logistics'='null'::jsonb THEN
     DELETE FROM public.restricted_logistics WHERE target_id=date_target;
   ELSIF item ? 'logistics' THEN
     INSERT INTO public.restricted_logistics(target_id,kind,key_version,ciphertext)
       VALUES(date_target,date_kind,(item#>>'{logistics,keyVersion}')::int,item#>>'{logistics,ciphertext}')
       ON CONFLICT(target_id) DO UPDATE SET key_version=excluded.key_version,ciphertext=excluded.ciphertext;
   END IF;
 END LOOP;
 UPDATE public.experience_sessions SET mode=seat_mode WHERE run_id=p_run AND mode<>seat_mode;
 IF seat_mode='drop_in' AND NOT EXISTS(SELECT FROM public.experience_sessions WHERE run_id=p_run)
 THEN RAISE EXCEPTION 'Drop-in requires a session' USING ERRCODE='23514'; END IF;
END $$;

REVOKE ALL ON public.experience_runs,public.experience_sessions,public.restricted_logistics FROM PUBLIC,music_runtime;
GRANT SELECT ON public.experience_runs,public.experience_sessions,public.restricted_logistics TO music_runtime;
REVOKE ALL ON FUNCTION public.phase1_date_identity(),public.phase1_outline_day(),public.phase1_run_bounds(),
 public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb) TO music_runtime;
