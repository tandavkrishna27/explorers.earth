CREATE FUNCTION public.phase1_public_trip_plan(target uuid,after_order integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'estimatedBudgetText',(SELECT d.estimated_budget::text FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.trips t
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks,
        'referenceBindings',coalesce((SELECT jsonb_object_agg(r.local_id,jsonb_build_object(
          'targetId',r.target_id,'sourceRequired',r.source_required,'collectionId',r.source_list_id,
          'recommendationId',r.source_recommendation_id,'category',linked.category))
          FROM public.guide_entry_refs r LEFT JOIN public.recommendations linked ON linked.id=r.source_recommendation_id
          WHERE r.section_id=s.id),'{}'::jsonb)) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      AND (after_order IS NULL OR s.display_order>after_order)
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.target_id=target AND (public.phase1_policy('target',target,NULL,NULL,NULL)->>'publiclyVisible')::boolean
$$;

CREATE FUNCTION public.phase1_edit_trip_blocks(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,new_blocks jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.edit.blocks' AND r.scope_id=trip_id AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access ra WHERE ra.target_id=tr.target_id FOR SHARE;
 facts:=public.phase1_policy('target',tr.target_id,uid,sid,NULL);
 IF NOT (coalesce((facts->>'owner')::boolean,false) OR coalesce((facts->>'editor')::boolean,false)) THEN RETURN NULL; END IF;
 IF (facts->>'owner')::boolean IS NOT TRUE AND EXISTS(SELECT FROM public.participations
   WHERE target_id=tr.target_id AND state IN ('confirmed','requested'))
 THEN RAISE EXCEPTION 'Only the owner can edit a Trip with participants' USING ERRCODE='P4090'; END IF;
 SELECT revision INTO plan_version FROM public.collections WHERE id=tr.itinerary_id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.revision IS DISTINCT FROM expected OR plan_version IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip itinerary conflict' USING ERRCODE='P4090'; END IF;
 IF EXISTS(SELECT FROM jsonb_path_query(new_blocks,'$.**.photos[*]'))
  OR EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e->>'kind'='listItem')
 THEN RAISE EXCEPTION 'Invalid Trip items' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT FROM public.guide_sections s WHERE s.id=day AND s.collection_id=tr.itinerary_id AND s.archived_at IS NULL
   AND EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e ? 'targetId'
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(s.blocks->'items') old WHERE old ? 'targetId'
       AND (old->>'localId',old->>'targetId',old->>'kind')=(e->>'localId',e->>'targetId',e->>'kind'))))
 THEN RAISE EXCEPTION 'Trip linked items changed' USING ERRCODE='P4090'; END IF;
 SELECT jsonb_set(new_blocks,'{items}',coalesce(jsonb_agg(CASE WHEN e ? 'targetId'
    THEN jsonb_set(prior.entry,'{timeLabel}',coalesce(e->'timeLabel','null'::jsonb),true) ELSE e END ORDER BY position),'[]'))
   INTO new_blocks FROM public.guide_sections s
   CROSS JOIN LATERAL jsonb_array_elements(new_blocks->'items') WITH ORDINALITY AS items(e,position)
   LEFT JOIN LATERAL (SELECT old AS entry FROM jsonb_array_elements(s.blocks->'items') old WHERE old->>'localId'=e->>'localId') prior ON e ? 'targetId'
   WHERE s.id=day AND s.collection_id=tr.itinerary_id;
 DELETE FROM public.guide_entry_refs WHERE section_id=day
   AND EXISTS(SELECT FROM public.guide_sections s WHERE s.id=day AND s.collection_id=tr.itinerary_id)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e->>'localId'=local_id AND e ? 'targetId');
 UPDATE public.guide_sections SET blocks=new_blocks,block_version=new_blocks->>'version',updated_at=clock_timestamp()
   WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_public_trip_plan(uuid,integer),
 public.phase1_edit_trip_blocks(text,text,uuid,uuid,uuid,bigint,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_public_trip_plan(uuid,integer),
 public.phase1_edit_trip_blocks(text,text,uuid,uuid,uuid,bigint,bigint,jsonb) TO music_runtime;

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
  IF job.invite_id IS NOT NULL AND EXISTS(
    SELECT FROM public.invitations i WHERE i.id=job.invite_id AND i.role='participant'
  ) THEN
    publisher:=NULL;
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


CREATE FUNCTION public.phase1_change_trip_days(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,change text,new_blocks jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.days.change' AND r.scope_id=trip_id AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access ra WHERE ra.target_id=tr.target_id FOR SHARE;
 facts:=public.phase1_policy('target',tr.target_id,uid,sid,NULL);
 IF NOT (coalesce((facts->>'owner')::boolean,false) OR coalesce((facts->>'editor')::boolean,false)) THEN RETURN NULL; END IF;
 IF (facts->>'owner')::boolean IS NOT TRUE AND EXISTS(SELECT FROM public.participations
   WHERE target_id=tr.target_id AND state IN ('confirmed','requested'))
 THEN RAISE EXCEPTION 'Only the owner can edit a Trip with participants' USING ERRCODE='P4090'; END IF;
 SELECT revision INTO plan_version FROM public.collections WHERE id=tr.itinerary_id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.revision IS DISTINCT FROM expected OR plan_version IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip itinerary conflict' USING ERRCODE='P4090'; END IF;
 IF change='add' THEN
   IF (SELECT count(*) FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL)>=60
   THEN RAISE EXCEPTION 'Trip day limit' USING ERRCODE='P4090'; END IF;
   INSERT INTO public.guide_sections(id,collection_id,account_id,display_order,block_version,title,blocks)
   SELECT day,tr.itinerary_id,tr.account_id,coalesce(max(display_order)+1,0),new_blocks->>'version','',new_blocks
     FROM public.guide_sections WHERE collection_id=tr.itinerary_id;
 ELSIF change='up' THEN
   DECLARE source_order integer; previous_order integer;
   BEGIN
    SELECT display_order INTO source_order FROM public.guide_sections WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
    SELECT max(display_order) INTO previous_order FROM public.guide_sections WHERE collection_id=tr.itinerary_id
      AND display_order<source_order AND archived_at IS NULL;
    IF previous_order IS NULL THEN RAISE EXCEPTION 'Trip day position changed' USING ERRCODE='P4090'; END IF;
    UPDATE public.guide_sections SET display_order=CASE WHEN id=day THEN previous_order ELSE source_order END,
      updated_at=clock_timestamp() WHERE collection_id=tr.itinerary_id AND display_order IN (source_order,previous_order);
   END;
 ELSIF change='remove' THEN
   IF (SELECT count(*) FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL)<=1
    THEN RAISE EXCEPTION 'Keep at least one Trip day' USING ERRCODE='P4090'; END IF;
   DELETE FROM public.guide_sections WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
   IF NOT FOUND THEN RETURN NULL; END IF;
   WITH ordered AS (SELECT id,row_number() OVER (ORDER BY display_order)::int-1 AS position
      FROM public.guide_sections WHERE collection_id=tr.itinerary_id)
   UPDATE public.guide_sections s SET display_order=ordered.position FROM ordered
    WHERE s.id=ordered.id AND s.display_order<>ordered.position;
 ELSE RETURN NULL;
 END IF;
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_change_trip_days(text,text,uuid,uuid,uuid,bigint,bigint,text,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_change_trip_days(text,text,uuid,uuid,uuid,bigint,bigint,text,jsonb) TO music_runtime;
