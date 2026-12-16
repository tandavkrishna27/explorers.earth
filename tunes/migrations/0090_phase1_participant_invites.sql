SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- A later rejoin must not make an old acceptance receipt valid again.
ALTER TABLE public.invitations ADD COLUMN attendance_revision bigint
  CHECK(attendance_revision>0),
  ADD CHECK ((role='participant' AND state='accepted')=(attendance_revision IS NOT NULL));

-- Caller holds the invitation and pool locks. Check the clock again after waiting.
CREATE FUNCTION public.phase1_participant_invite_valid(t uuid,uid text,ref uuid,gen integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS(SELECT FROM public.invitations i
    WHERE i.id=ref AND i.participant_target_id=t AND i.generation=gen AND i.state='pending'
      AND i.pending_actor=uid AND i.xmin=pg_current_xact_id()::xid
      AND i.issued_at<=clock_timestamp() AND i.expires_at>clock_timestamp()
      AND NOT EXISTS(SELECT FROM public.participations p WHERE p.target_id=t AND p.user_id=uid
        AND p.state IN ('declined','removed') AND p.updated_at>=i.issued_at))
$$;

CREATE FUNCTION public.phase1_participant_share(op text,uid text,sid text,ref uuid,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  t uuid;
  title_text text;
  actor_email text;
  facts record;
  pool public.participation_targets%ROWTYPE;
  inv public.invitations%ROWTYPE;
  stamp timestamptz;
  actor_owns boolean;
  result jsonb;
BEGIN
  IF op IS NULL OR ref IS NULL OR jsonb_typeof(data) IS DISTINCT FROM 'object'
     OR op NOT IN ('owner','lookup','invite','list','resend','verify','accept','decline','cancel','preview','status')
  THEN RETURN NULL; END IF;
  IF op IN ('owner','invite','list') THEN t:=ref;
  ELSE
    SELECT participant_target_id INTO t FROM public.invitations WHERE id=ref;
  END IF;
  IF NOT EXISTS(SELECT FROM public.participation_targets WHERE target_id=t) THEN
    RETURN public.phase1_share(op,uid,sid,ref,data);
  END IF;

  SELECT lower(btrim(u.email)) INTO actor_email FROM public.auth_user u
    JOIN public.auth_session s ON s.user_id=u.id AND s.id=sid
    JOIN public.user_security_state st ON st.user_id=u.id AND st.session_version=s.session_version
    WHERE u.id=uid AND st.blocked_at IS NULL AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND (u.email_verified OR op NOT IN ('preview','verify','accept','decline'))
      AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=u.id AND g.provider_id='google')
      AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.id AND a.status<>'active');
  IF NOT FOUND THEN RETURN NULL; END IF;


  IF op NOT IN ('owner','lookup','list','preview','status') THEN
    IF NOT EXISTS(SELECT FROM public.command_receipts WHERE action_id=(data->>'actionId')::uuid
       AND user_id=uid AND status='pending' AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp())
      THEN RETURN NULL; END IF;
    PERFORM public.phase1_lock_seat_context(t);
    IF op<>'invite' THEN
      PERFORM FROM public.invitations WHERE id=ref AND participant_target_id=t FOR UPDATE;
    END IF;
  END IF;

  SELECT * INTO facts FROM public.phase1_seat_facts(t);
  IF NOT FOUND THEN RETURN NULL; END IF;
  actor_owns:=coalesce(facts.owner_login=uid,false);
  IF op='lookup' THEN
    RETURN jsonb_build_object('targetId',t,'ownerId',facts.account_id,'ownerLogin',facts.owner_login);
  END IF;
  IF op IN ('preview','verify','accept','decline') THEN
    IF actor_owns OR actor_email IS NULL OR actor_email IS DISTINCT FROM data->>'email' THEN RETURN NULL; END IF;
  ELSIF NOT actor_owns AND op<>'status' THEN RETURN NULL;
  END IF;
  IF op='owner' THEN RETURN jsonb_build_object('ownerId',facts.account_id); END IF;

  SELECT * INTO STRICT pool FROM public.participation_targets WHERE target_id=t;
  stamp:=clock_timestamp();
  IF op IN ('invite','resend','preview','verify','accept','decline') AND
    (facts.eligible AND facts.published AND facts.audience IN ('public','invited')
      AND NOT pool.admissions_paused AND pool.invites_enabled AND pool.status='active' AND pool.cutoff_at>stamp) IS NOT TRUE
  THEN RETURN NULL; END IF;
  IF op IN ('invite','resend') AND facts.access_revision IS DISTINCT FROM (data->>'expectedRevision')::bigint THEN
    RAISE EXCEPTION 'Stale sharing settings' USING ERRCODE='P4090';
  END IF;

  IF op='list' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'role',q.role,'state',q.status,
        'expiresAt',q.expires_at,'generation',q.generation,'version',q.key_version,
        'ciphertext',CASE WHEN q.status IN ('accepted','pending') THEN encode(q.address_ciphertext,'hex') END)
        ORDER BY q.id),'[]'::jsonb) INTO result
      FROM (SELECT i.*, CASE WHEN i.state='pending' AND i.expires_at<=stamp THEN 'expired'
              WHEN i.state='accepted' AND p.user_id IS NULL THEN 'revoked'
              ELSE i.state END AS status
            FROM public.invitations i LEFT JOIN public.participations p ON p.target_id=t AND p.user_id=i.accepted_by
              AND p.state='confirmed' AND p.revision=i.attendance_revision
            WHERE i.participant_target_id=t AND (data->>'after' IS NULL OR i.id>(data->>'after')::uuid)
            ORDER BY i.id LIMIT 50) q;
    RETURN result;
  END IF;

  IF op<>'invite' THEN
    SELECT * INTO inv FROM public.invitations WHERE id=ref AND participant_target_id=t;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF op IN ('invite','resend') THEN
    IF (data->>'targetId')::uuid IS DISTINCT FROM t OR data->>'role' IS NULL
       OR data->>'role'<>'participant'
       OR octet_length(decode(data->>'ciphertext','hex')) NOT BETWEEN 1 AND 4096 THEN RETURN NULL; END IF;
    IF op='invite' THEN
      IF (data->>'generation')::integer IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
      UPDATE public.invitations SET state='expired',address_ciphertext=NULL,token_digest=NULL
        WHERE target_id=t AND role=data->>'role' AND state='pending' AND expires_at<=stamp
          AND address_digest=decode(data->>'addressDigest','hex');
      IF EXISTS(SELECT FROM public.invitations i LEFT JOIN public.participations p ON p.target_id=t AND p.user_id=i.accepted_by
           AND p.state='confirmed' AND p.revision=i.attendance_revision
         WHERE i.target_id=t AND i.role=data->>'role' AND i.address_digest=decode(data->>'addressDigest','hex')
         AND (i.state='pending' OR p.user_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Existing invitation' USING ERRCODE='P4090';
      END IF;
      INSERT INTO public.invitations(id,target_id,role,address_digest,address_ciphertext,key_version,
          token_digest,issued_at,expires_at)
        VALUES((data->>'id')::uuid,t,data->>'role',decode(data->>'addressDigest','hex'),
          decode(data->>'ciphertext','hex'),(data->>'version')::integer,decode(data->>'tokenDigest','hex'),
          stamp,least(pool.cutoff_at,stamp+interval '336 hours')) RETURNING * INTO inv;
    ELSE
      IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
         OR ref IS DISTINCT FROM (data->>'id')::uuid OR inv.role IS DISTINCT FROM data->>'role'
         OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex')
         OR inv.token_digest IS NOT DISTINCT FROM decode(data->>'tokenDigest','hex')
         OR inv.generation+1 IS DISTINCT FROM (data->>'generation')::integer THEN RETURN NULL; END IF;
      UPDATE public.invitations SET generation=generation+1,issued_at=stamp,expires_at=least(pool.cutoff_at,stamp+interval '336 hours'),
         key_version=(data->>'version')::integer,address_ciphertext=decode(data->>'ciphertext','hex'),
         token_digest=decode(data->>'tokenDigest','hex') WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op IN ('preview','verify','accept','decline') THEN
    IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
       OR inv.token_digest IS DISTINCT FROM decode(data->>'tokenDigest','hex')
       OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex') THEN RETURN NULL; END IF;

    IF op='verify' THEN
      -- Only a matching verified login can authorize the write in this transaction.
      UPDATE public.invitations SET pending_actor=uid WHERE id=ref;
    ELSIF op='accept' THEN
      IF inv.pending_actor IS DISTINCT FROM uid OR NOT EXISTS(
        SELECT FROM public.invitations WHERE id=ref AND xmin=pg_current_xact_id()::xid)
      THEN RETURN NULL; END IF;
      SELECT p.revision INTO inv.attendance_revision FROM public.participations p
        WHERE p.target_id=t AND p.user_id=uid AND p.state='confirmed';
      IF NOT FOUND OR inv.generation IS DISTINCT FROM (data->>'generation')::integer THEN RETURN NULL; END IF;
      UPDATE public.invitations SET state='accepted',accepted_by=uid,token_digest=NULL,
        attendance_revision=inv.attendance_revision,pending_actor=NULL WHERE id=ref RETURNING * INTO inv;
    ELSIF op='decline' THEN
      UPDATE public.invitations SET state='declined',address_ciphertext=NULL,token_digest=NULL
        WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op='status' THEN
    IF NOT actor_owns AND (inv.accepted_by IS DISTINCT FROM uid OR inv.state<>'accepted'
        OR (facts.eligible AND facts.published AND pool.status='active') IS NOT TRUE) THEN RETURN NULL; END IF;
    IF inv.state='pending' AND inv.expires_at<=stamp THEN inv.state:='expired'; END IF;
    IF inv.state='accepted' AND NOT EXISTS(SELECT FROM public.participations p
        WHERE p.target_id=t AND p.user_id=inv.accepted_by AND p.state='confirmed' AND p.revision=inv.attendance_revision)
      THEN inv.state:='revoked'; END IF;
  ELSIF op='cancel' THEN
    IF inv.state<>'pending' THEN RAISE EXCEPTION 'Changed invitation state' USING ERRCODE='P4090'; END IF;
    UPDATE public.invitations SET state='revoked',address_ciphertext=NULL,token_digest=NULL
      WHERE id=ref RETURNING * INTO inv;
  ELSE RETURN NULL;
  END IF;
  result:=jsonb_build_object('id',inv.id,'targetId',t,'generation',inv.generation,
      'role',inv.role,'state',inv.state,'expiresAt',inv.expires_at);
  IF op='preview' THEN
    SELECT coalesce(s.details->>'title',o.overrides->>'title') INTO title_text
      FROM public.experience_offerings o
      LEFT JOIN public.experience_sessions s ON s.id=pool.session_id
      LEFT JOIN public.experience_runs r ON r.id=pool.run_id
      WHERE o.id=coalesce(s.offering_id,r.offering_id);
    result:=result||jsonb_build_object('title',title_text,'scheduleRevision',facts.schedule_revision,
      'accessRevision',facts.access_revision);
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.phase1_participant_share(text,text,text,uuid,jsonb),
  public.phase1_participant_invite_valid(uuid,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase1_participant_share(text,text,text,uuid,jsonb),
  public.phase1_participant_invite_valid(uuid,text,uuid,integer) TO music_runtime;

-- Keep the leased worker's digest, generation, suppression and expiry checks.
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
    JOIN public.creator_accounts a ON a.id=coalesce(t.profile_id,c.account_id,r.account_id) AND a.status='active'
    JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.id=ev.target_id AND (job.invite_id IS NULL OR p.audience='invited')
      AND CASE t.kind WHEN 'profile' THEN a.public_profile AND a.onboarding_status='complete'
          WHEN 'collection' THEN c.visibility='public' AND c.publication_state='published'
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

CREATE OR REPLACE FUNCTION public.phase1_bell(uid text,sid text,cursor_id uuid,n integer,mark uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cutoff timestamptz; entry record; seen timestamptz;
BEGIN
  IF n IS NULL OR n NOT BETWEEN 1 AND 51 THEN RETURN; END IF;
  IF cursor_id IS NOT NULL THEN
    SELECT queued_at INTO cutoff FROM public.deliveries WHERE id=cursor_id AND channel='bell' AND user_id=uid;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  FOR entry IN
    SELECT d.id,d.read_at,d.event_id,e.event_type,e.target_id,e.created_at FROM public.deliveries d
    JOIN public.change_events e ON e.id=d.event_id
    WHERE d.channel='bell' AND d.state='delivered' AND d.user_id=uid
      AND (mark IS NULL OR d.id=mark) AND (cursor_id IS NULL OR (d.queued_at,d.id)<(cutoff,cursor_id))
      AND e.target_id IS NOT NULL AND CASE
        WHEN EXISTS(SELECT FROM public.participation_targets WHERE target_id=e.target_id) THEN EXISTS(
          SELECT FROM public.participations att
          CROSS JOIN public.phase1_seat_facts(e.target_id) f
          JOIN public.auth_session sess ON sess.id=sid AND sess.user_id=uid
          JOIN public.user_security_state st ON st.user_id=uid AND st.session_version=sess.session_version
          WHERE att.target_id=e.target_id AND att.last_action_id=e.action_id AND att.revision=e.revision
            AND uid IN (f.owner_login,att.user_id) AND f.eligible AND f.published
            AND sess.expires_at>(clock_timestamp() AT TIME ZONE 'UTC') AND st.blocked_at IS NULL
            AND EXISTS(SELECT FROM public.auth_account WHERE user_id=uid AND provider_id='google')
            AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
              WHERE b.user_id=uid AND a.status<>'active'))
        ELSE public.phase1_policy('target',e.target_id,uid,sid,NULL) IS NOT NULL END
    ORDER BY d.queued_at DESC,d.id DESC LIMIT n
  LOOP
    seen:=entry.read_at;
    IF mark IS NOT NULL THEN
      UPDATE public.deliveries SET read_at=coalesce(read_at,clock_timestamp())
        WHERE id=entry.id AND user_id=uid AND channel='bell' RETURNING read_at INTO seen;
      IF NOT FOUND THEN CONTINUE; END IF;
    END IF;
    RETURN NEXT jsonb_build_object('id',entry.id,'eventId',entry.event_id,'type',entry.event_type,
      'targetId',entry.target_id,'createdAt',entry.created_at,'readAt',seen);
  END LOOP;
END $$;
