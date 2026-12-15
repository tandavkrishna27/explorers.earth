SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='phase1_delivery') THEN
    CREATE ROLE phase1_delivery NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='phase1_delivery' AND
    (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
      OR EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid OR roleid=pg_roles.oid))) THEN
    RAISE EXCEPTION 'Unsafe delivery capability';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO phase1_delivery',current_database());
END $$;
GRANT USAGE ON SCHEMA public TO phase1_delivery;
CREATE TABLE public.phase1_delivery_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  paused boolean NOT NULL DEFAULT true,
  epoch uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO public.phase1_delivery_state DEFAULT VALUES;
REVOKE ALL ON public.phase1_delivery_state FROM PUBLIC,music_runtime,phase1_delivery;

ALTER TABLE public.deliveries
  ADD COLUMN outcome text CHECK(outcome IN ('uncertain','suppressed','obsolete','exhausted','permanent')),
  ADD COLUMN sending boolean NOT NULL DEFAULT false CHECK(NOT sending OR (channel='email' AND state='leased')),
  ADD COLUMN deduplicated boolean NOT NULL DEFAULT false,
  ADD COLUMN queued_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX phase1_bell_page ON public.deliveries(user_id,queued_at DESC,id DESC) WHERE channel='bell';
CREATE INDEX phase1_mail_due ON public.deliveries(next_at,id) WHERE channel='email' AND state='pending';

CREATE FUNCTION public.phase1_enqueue(a uuid,e uuid,t uuid,r bigint,k text,recipients jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE item jsonb; canonical uuid;
BEGIN
  IF NOT EXISTS(SELECT FROM public.command_receipts WHERE action_id=a AND status='pending'
       AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp())
    OR NOT EXISTS(SELECT FROM public.resource_access WHERE target_id=t)
    OR k NOT IN ('invitation','approval','cancellation','schedule','request','access')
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

CREATE FUNCTION public.phase1_bell(uid text,sid text,cursor_id uuid,n integer,mark uuid)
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
      AND e.target_id IS NOT NULL AND public.phase1_policy('target',e.target_id,uid,sid,NULL) IS NOT NULL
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
-- A worker has EXECUTE only. Address material is available solely for its live lease.
CREATE FUNCTION public.phase1_dispatch(op text,arg jsonb) RETURNS jsonb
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

REVOKE ALL ON FUNCTION public.phase1_enqueue(uuid,uuid,uuid,bigint,text,jsonb),
  public.phase1_bell(text,text,uuid,integer,uuid),public.phase1_dispatch(text,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_enqueue(uuid,uuid,uuid,bigint,text,jsonb),
  public.phase1_bell(text,text,uuid,integer,uuid) TO music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_dispatch(text,jsonb) TO phase1_delivery;
