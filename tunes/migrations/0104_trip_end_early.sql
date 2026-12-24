SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.trips ADD COLUMN ended_early_at timestamptz;

CREATE FUNCTION public.phase1_guard_ended_trip() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.ended_early_at IS NOT NULL AND
   (NEW.title,NEW.start_date,NEW.end_date,NEW.departure_zone,NEW.departure_time,NEW.departure_offset,NEW.starts_at,
    NEW.public_sections,NEW.cancelled_at) IS DISTINCT FROM
   (OLD.title,OLD.start_date,OLD.end_date,OLD.departure_zone,OLD.departure_time,OLD.departure_offset,OLD.starts_at,
    OLD.public_sections,OLD.cancelled_at) THEN
   RAISE EXCEPTION 'Trip already ended early' USING ERRCODE='P4090';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_guard_ended_trip BEFORE UPDATE ON public.trips
 FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_ended_trip();

CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,
   'startDate',tr.start_date,'endDate',tr.end_date,'timeZone',tr.departure_zone,'startsAt',tr.starts_at,
   'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
   'cancelled',tr.cancelled_at IS NOT NULL,'endedEarly',tr.ended_early_at IS NOT NULL,'endedEarlyAt',tr.ended_early_at,
   'audience',p.scope->>'audience','published',(p.scope->>'published')::boolean,
   'accessRevision',(p.scope->>'revision')::bigint,'owner',coalesce((p.scope->>'owner')::boolean,false),
   'mode',coalesce(pool.mode,'view'),'capacity',pool.capacity,
   'openForParticipation',coalesce(pool.status='active' AND NOT pool.admissions_paused
      AND tr.ended_early_at IS NULL AND pool.cutoff_at>statement_timestamp() AND pool.mode<>'view'
      AND (pool.capacity IS NULL OR pool.capacity>(SELECT count(*) FROM public.participations q
        WHERE q.target_id=tr.target_id AND q.state='confirmed')),false),
   'grants',CASE WHEN uid IS NULL OR public_only THEN '[]'::jsonb
     ELSE public.phase1_share('mine',uid,sid,target,'{}'::jsonb) END,
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',gs.id,'title',
      coalesce(nullif(gs.title,''),'Day '||(gs.display_order+1))) ORDER BY gs.display_order)
     FROM public.guide_sections gs WHERE gs.collection_id=tr.itinerary_id AND gs.archived_at IS NULL),'[]'::jsonb))
 FROM public.trips tr JOIN public.creator_accounts acct ON acct.id=tr.account_id
 LEFT JOIN public.participation_targets pool ON pool.trip_id=tr.id
 CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,proof) scope OFFSET 0) p
 WHERE tr.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean
  WHEN proof IS NOT NULL THEN (p.scope->>'linked')::boolean ELSE
  (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
  ((p.scope->>'viewer')::boolean AND (p.scope->>'published')::boolean) END
$$;

CREATE FUNCTION public.phase1_end_trip_early(target uuid,uid text,sid text,action uuid,expected bigint,expected_access bigint)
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
   OR tr.cancelled_at IS NOT NULL OR tr.ended_early_at IS NOT NULL OR tr.starts_at IS NULL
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
REVOKE ALL ON FUNCTION public.phase1_end_trip_early(uuid,text,text,uuid,bigint,bigint) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_end_trip_early(uuid,text,text,uuid,bigint,bigint) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_list_trips(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'tripId',q.id,'title',q.title,'startDate',q.start_date,'endDate',q.end_date,
   'timeZone',q.departure_zone,'sourceGuideId',q.source_guide_id,'cancelled',q.cancelled_at IS NOT NULL,
   'endedEarly',q.ended_early_at IS NOT NULL
 ) ORDER BY q.created_at DESC,q.id),'[]'))
 FROM public.phase1_trip_principal(sid) p
 CROSS JOIN LATERAL (SELECT t.id,t.title,t.start_date,t.end_date,t.departure_zone,
   t.source_guide_id,t.cancelled_at,t.ended_early_at,t.created_at
   FROM public.trips t WHERE t.account_id=p.account_id
   ORDER BY t.created_at DESC,t.id LIMIT 50) q
$$;
REVOKE ALL ON FUNCTION public.phase1_list_trips(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_list_trips(text) TO music_runtime;

CREATE FUNCTION public.phase1_ended_early_targets(uid text,sid text,targets uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.target_id FROM public.trips t WHERE t.target_id=ANY(targets) AND t.ended_early_at IS NOT NULL
   AND EXISTS(SELECT FROM (SELECT public.phase1_policy('target',t.target_id,uid,sid,NULL) facts) scoped
     WHERE scoped.facts IS NOT NULL AND (coalesce((scoped.facts->>'owner')::boolean,false)
     OR EXISTS(SELECT FROM public.participations att WHERE att.target_id=t.target_id AND att.user_id=uid
       AND att.state IN ('confirmed','requested'))))
$$;
REVOKE ALL ON FUNCTION public.phase1_ended_early_targets(text,text,uuid[]) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_ended_early_targets(text,text,uuid[]) TO music_runtime;

-- Allow a distinct lifecycle event while retaining normal queue validation and recipient authorization.
CREATE OR REPLACE FUNCTION public.phase1_enqueue(a uuid,e uuid,t uuid,r bigint,k text,recipients jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE item jsonb; canonical uuid;
BEGIN
  IF NOT EXISTS(SELECT FROM public.command_receipts WHERE action_id=a AND status='pending'
       AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp())
    OR NOT EXISTS(SELECT FROM public.resource_access WHERE target_id=t)
    OR k NOT IN ('invitation','approval','cancellation','schedule','request','access','ended_early')
    OR jsonb_typeof(recipients) IS DISTINCT FROM 'array' OR jsonb_array_length(recipients)>500 THEN
    RAISE EXCEPTION 'Invalid delivery command' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.change_events(id,target_id,subject_key,action_id,event_type,revision)
    VALUES(e,t,t,a,k,r) ON CONFLICT(action_id,event_type,subject_key) DO NOTHING;
  SELECT id INTO STRICT canonical FROM public.change_events WHERE action_id=a AND subject_key=t AND event_type=k
    AND target_id=t AND revision=r;
  FOR item IN SELECT value FROM jsonb_array_elements(recipients) LOOP
    IF item->>'channel' NOT IN ('email','bell') OR
       NOT ((item ? 'loginId' AND NOT item ? 'invitationId' AND NOT item ? 'generation')
         OR (item ? 'invitationId' AND NOT item ? 'loginId' AND item->>'channel'='email' AND k='invitation'
           AND EXISTS(SELECT FROM public.invitations WHERE id=(item->>'invitationId')::uuid
              AND target_id=t AND generation=(item->>'generation')::integer AND state='pending'))) THEN
      RAISE EXCEPTION 'Invalid delivery recipient' USING ERRCODE='23514';
    END IF;
    INSERT INTO public.deliveries(event_id,user_id,invite_id,invite_generation,channel,state)
      VALUES(canonical,item->>'loginId',(item->>'invitationId')::uuid,(item->>'generation')::integer,item->>'channel',
        CASE WHEN item->>'channel'='bell' THEN 'delivered' ELSE 'pending' END)
      ON CONFLICT(event_id,user_id,invite_id,invite_generation,channel) DO NOTHING;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.phase1_dispatch(op text,arg jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  job public.deliveries; ev public.change_events; inv public.invitations;
  address text; publisher uuid; batch jsonb; current_epoch uuid;
  failure text; result text; stamp timestamptz:=clock_timestamp();
BEGIN
  IF op='metrics' THEN
    RETURN (SELECT jsonb_build_object(
      'oldestSeconds',coalesce(floor(extract(epoch FROM stamp-min(queued_at) FILTER(WHERE state IN ('pending','leased')))),0),
      'retries',coalesce(sum(greatest(attempts-1,0)),0),'suppressed',count(*) FILTER(WHERE outcome='suppressed'),
      'uncertain',count(*) FILTER(WHERE outcome='uncertain'),'failed',count(*) FILTER(WHERE state='failed'))
      FROM public.deliveries WHERE channel='email');
  END IF;
  IF op='pause' THEN
    UPDATE public.phase1_delivery_state SET paused=true,epoch=gen_random_uuid() WHERE NOT paused;
    RETURN 'true';
  END IF;
  SELECT epoch INTO current_epoch FROM public.phase1_delivery_state WHERE NOT paused FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce') THEN RETURN NULL; END IF;
  IF op='claim' THEN
    IF (arg->>'limit')::integer IS NULL OR (arg->>'limit')::integer NOT BETWEEN 1 AND 25 THEN RETURN NULL; END IF;
    WITH due AS MATERIALIZED (
      SELECT id FROM public.deliveries WHERE channel='email'
        AND ((state='pending' AND next_at<=stamp) OR (state='leased' AND lease_until<=stamp))
      ORDER BY next_at,id LIMIT (arg->>'limit')::integer FOR UPDATE SKIP LOCKED
    ), recovered AS (
      UPDATE public.deliveries d SET
        state=CASE WHEN d.attempts>=5 OR (d.sending AND NOT d.deduplicated) THEN 'failed' ELSE 'pending' END,
        outcome=CASE WHEN d.sending AND (NOT d.deduplicated OR d.attempts>=5) THEN 'uncertain'
                     WHEN d.attempts>=5 THEN 'exhausted' END,
        sending=false,lease_id=NULL,lease_until=NULL
      FROM due WHERE d.id=due.id AND d.state='leased' RETURNING d.id
    ), leased AS (
      UPDATE public.deliveries d SET state='leased',lease_id=gen_random_uuid(),lease_until=stamp+interval '60 seconds',
        attempts=attempts+1
      FROM due WHERE d.id=due.id AND d.state='pending' RETURNING d.id,d.lease_id
    ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease_id,'epoch',current_epoch)),'[]') INTO batch FROM leased;
    RETURN batch;
  END IF;

  IF (arg->>'epoch')::uuid IS DISTINCT FROM current_epoch THEN RETURN NULL; END IF;
  SELECT * INTO job FROM public.deliveries WHERE id=(arg->>'id')::uuid AND channel='email'
    AND state='leased' AND lease_id=(arg->>'lease')::uuid FOR UPDATE;
  IF NOT FOUND OR job.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;

  IF op='finish' THEN
    result:=arg->>'result';
    IF result IS NULL OR result NOT IN ('sent','retry','permanent','unknown')
      OR (NOT job.sending AND result IN ('sent','unknown')) THEN RETURN NULL; END IF;
    IF result='unknown' AND (NOT job.deduplicated OR job.attempts>=5) THEN failure:='uncertain';
    ELSIF result='permanent' THEN failure:='permanent';
    ELSIF result<>'sent' AND job.attempts>=5 THEN failure:='exhausted'; END IF;
    UPDATE public.deliveries SET state=CASE WHEN result='sent' THEN 'delivered'
        WHEN failure IS NOT NULL THEN 'failed' ELSE 'pending' END,
      lease_id=NULL,lease_until=NULL,sending=false,outcome=failure,
      next_at=stamp+make_interval(secs=>least(900,15*(1<<(job.attempts-1))))
      WHERE id=job.id;
    RETURN 'true';
  END IF;

  IF op IS NULL OR op NOT IN ('prepare','authorize') OR job.sending THEN RETURN NULL; END IF;
  SELECT * INTO ev FROM public.change_events WHERE id=job.event_id;
  SELECT a.id INTO publisher FROM public.content_targets t
    LEFT JOIN public.collections c ON c.id=t.collection_id AND c.archived_at IS NULL AND NOT c.is_sample
    LEFT JOIN public.recommendations r ON r.id=t.recommendation_id AND r.archived_at IS NULL AND NOT r.is_sample
    LEFT JOIN public.trips tr ON tr.id=t.trip_id AND job.invite_id IS NOT NULL
    JOIN public.creator_accounts a ON a.id=coalesce(t.profile_id,c.account_id,r.account_id,tr.account_id) AND a.status='active'
    JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.id=ev.target_id AND (job.invite_id IS NULL OR p.audience='invited')
      AND CASE t.kind WHEN 'profile' THEN a.public_profile AND a.onboarding_status='complete'
          WHEN 'collection' THEN c.visibility='public' AND c.publication_state='published'
          WHEN 'trip' THEN (p.audience='public')
          ELSE r.publication_state='published' END = (p.audience='public')
      AND (r.id IS NULL OR public.phase1_public('entity',r.entity_id))
      AND EXISTS(SELECT FROM public.content_targets x JOIN public.resource_access ap ON ap.target_id=x.id
        WHERE x.profile_id=a.id AND (ap.audience='public')=(a.public_profile AND a.onboarding_status='complete'))
      AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id)
        OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id AND status='published'));
  IF publisher IS NULL AND job.invite_id IS NOT NULL THEN
    SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participation_targets p ON p.target_id=ev.target_id
      JOIN public.invitations i ON i.participant_target_id=p.target_id AND i.id=job.invite_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND NOT p.admissions_paused AND p.invites_enabled AND p.status='active' AND p.cutoff_at>clock_timestamp();
  END IF;
  -- A newer decision supersedes this notification. Attendance never needs a content grant.
  IF publisher IS NULL AND job.invite_id IS NULL AND job.user_id IS NOT NULL THEN
    SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participations att ON att.target_id=ev.target_id AND att.last_action_id=ev.action_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND att.revision=ev.revision AND job.user_id IN (att.user_id,f.owner_login)
        AND ev.event_type=CASE att.state WHEN 'requested' THEN 'request' WHEN 'confirmed' THEN 'approval' ELSE 'cancellation' END;
    IF publisher IS NULL THEN
      SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participation_targets p ON p.target_id=ev.target_id AND p.commitment_revision=ev.revision
      JOIN public.participations att ON att.target_id=p.target_id AND att.user_id=job.user_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND ((ev.event_type='schedule' AND p.status='active' AND att.state IN ('confirmed','requested'))
          OR (ev.event_type='ended_early' AND p.status='active' AND p.admissions_paused AND att.state IN ('confirmed','requested'))
          OR (ev.event_type='cancellation' AND p.status='cancelled' AND att.state='cancelled'
              AND att.last_action_id=ev.action_id));
    END IF;
  END IF;
  IF publisher IS NULL THEN failure:='obsolete';
  ELSIF job.invite_id IS NOT NULL THEN
    SELECT * INTO inv FROM public.invitations WHERE id=job.invite_id AND target_id=ev.target_id
      AND generation=job.invite_generation AND state='pending' AND issued_at<=clock_timestamp() AND expires_at>clock_timestamp();
    IF NOT FOUND THEN failure:='obsolete';
    ELSIF op='prepare' THEN
      RETURN jsonb_build_object('envelope',encode(inv.address_ciphertext,'hex'),'version',inv.key_version,
        'invitationId',inv.id,'generation',inv.generation,'tokenDigest',encode(inv.token_digest,'hex'),
        'addressDigest',encode(inv.address_digest,'hex'));
    ELSE
      address:=lower(btrim(arg->>'address'));
      IF arg->>'tokenDigest' IS DISTINCT FROM encode(inv.token_digest,'hex')
        OR arg->>'addressDigest' IS DISTINCT FROM encode(inv.address_digest,'hex') THEN failure:='obsolete'; END IF;
    END IF;
  ELSE
    SELECT lower(btrim(u.email)) INTO address FROM public.auth_user u
      JOIN public.user_security_state s ON s.user_id=u.id AND s.blocked_at IS NULL
      WHERE u.id=job.user_id AND u.email_verified
        AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=u.id AND g.provider_id='google') AND NOT EXISTS(
        SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.id AND a.status<>'active') AND (
          EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.account_memberships m
            ON m.account_id=b.account_id AND m.user_id=b.user_id AND m.role='owner'
            WHERE b.user_id=u.id AND b.account_id=publisher)
          OR EXISTS(SELECT FROM public.participations att WHERE att.target_id=ev.target_id
            AND att.last_action_id=ev.action_id AND att.user_id=u.id AND att.revision=ev.revision)
          OR EXISTS(SELECT FROM public.participations att JOIN public.participation_targets p USING(target_id)
            WHERE att.target_id=ev.target_id AND att.user_id=u.id AND p.commitment_revision=ev.revision
              AND ((ev.event_type='schedule' AND p.status='active' AND att.state IN ('confirmed','requested'))
          OR (ev.event_type='ended_early' AND p.status='active' AND p.admissions_paused AND att.state IN ('confirmed','requested'))
                OR (ev.event_type='cancellation' AND p.status='cancelled' AND att.state='cancelled'
                    AND att.last_action_id=ev.action_id)))
          OR EXISTS(SELECT FROM public.access_grants g JOIN public.invitations i ON i.id=g.invitation_id
            JOIN public.resource_access p ON p.target_id=g.target_id
            WHERE g.user_id=u.id AND g.target_id=ev.target_id AND g.revoked_at IS NULL AND i.state='accepted'
            AND p.audience='invited' AND (p.published_at IS NOT NULL OR g.role='editor')));
    IF address IS NULL THEN failure:='obsolete'; END IF;
  END IF;
  IF failure IS NULL AND EXISTS(SELECT FROM public.email_suppressions WHERE email=address) THEN failure:='suppressed'; END IF;
  IF failure IS NOT NULL THEN
    UPDATE public.deliveries SET state='skipped',outcome=failure,lease_id=NULL,lease_until=NULL WHERE id=job.id;
    RETURN NULL;
  END IF;
  IF op='prepare' THEN RETURN '{"login":true}'; END IF;
  IF address IS NULL OR job.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
  UPDATE public.deliveries SET sending=true,deduplicated=coalesce((arg->>'dedup')::boolean,false) WHERE id=job.id;
  RETURN jsonb_build_object('address',address,'type',ev.event_type);
END $$;
