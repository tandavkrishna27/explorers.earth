SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.participation_targets ADD COLUMN commitment_revision bigint NOT NULL DEFAULT 1
 CHECK(commitment_revision>0);
ALTER TABLE public.experience_runs ADD COLUMN cancelled_at timestamptz;
ALTER TABLE public.experience_sessions ADD COLUMN cancelled_at timestamptz;
CREATE TABLE public.phase1_commitment_write_fences (run_id uuid PRIMARY KEY);
REVOKE ALL ON public.phase1_commitment_write_fences FROM PUBLIC,music_runtime;

CREATE INDEX participant_invite_timeline_recipient ON public.invitations(address_digest,expires_at,id)
 WHERE role='participant' AND state='pending';

-- Resolve the selected date using its durable target, then prove the current owner and session.
CREATE FUNCTION public.phase1_commitment_context(t uuid,sid text)
RETURNS TABLE(run_id uuid, session_id uuid, account_id uuid, owner_login text, offering_id uuid,
              run_target uuid, schedule_revision bigint, cancelled boolean, disputed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r.id,s.id,r.account_id,b.user_id,r.offering_id,r.target_id,r.revision,
        (coalesce(s.cancelled_at,r.cancelled_at) IS NOT NULL),
        EXISTS(SELECT FROM public.profile_claims c WHERE c.account_id=r.account_id
               AND c.state IN ('pending','conflict'))
 FROM public.content_targets ct LEFT JOIN public.experience_sessions s ON s.id=ct.session_id
 JOIN public.experience_runs r ON r.id=coalesce(ct.run_id,s.run_id)
 JOIN public.experience_offerings o ON o.id=r.offering_id
 JOIN public.experience_entity_details d ON d.entity_id=o.entity_id AND d.archived_at IS NULL
 LEFT JOIN public.experience_assignments x ON x.id=o.assignment_id
 JOIN public.creator_accounts a ON a.id=r.account_id AND a.status='active'
 JOIN public.initial_account_bindings b ON b.account_id=a.id
 JOIN public.account_memberships m ON m.account_id=a.id AND m.user_id=b.user_id AND m.role='owner'
 JOIN public.user_security_state st ON st.user_id=b.user_id AND st.blocked_at IS NULL
 JOIN public.auth_session auth ON auth.user_id=b.user_id AND auth.session_version=st.session_version
 WHERE ct.id=t AND auth.id=sid AND auth.expires_at>(statement_timestamp() AT TIME ZONE 'UTC')
 AND EXISTS(SELECT FROM public.auth_account WHERE user_id=b.user_id AND provider_id='google')
 AND (o.assignment_id IS NULL OR (x.provider_id=a.id AND x.status='assigned'))
$$;

CREATE FUNCTION public.phase1_commitment_impact(t uuid,sid text,change jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ctx record; kind text:=change->>'action'; snapshot jsonb; running bigint; waiting bigint;
 invites bigint; selected_capacity int; conflicts jsonb:='[]';
BEGIN
 IF jsonb_typeof(change) IS DISTINCT FROM 'object' OR kind IS NULL OR kind NOT IN ('move','capacity','cancel')
   OR (kind='capacity' AND (NOT change ? 'capacity' OR jsonb_typeof(change->'capacity') NOT IN ('number','null')))
 THEN RAISE EXCEPTION 'Invalid change' USING ERRCODE='23514'; END IF;
 IF kind='capacity' THEN
   selected_capacity:=(change->>'capacity')::int;
   IF selected_capacity<=0 THEN RAISE EXCEPTION 'Invalid capacity' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO ctx FROM public.phase1_commitment_context(t,sid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF kind='move' AND ctx.session_id IS NOT NULL THEN
   RAISE EXCEPTION 'Move requires run scope' USING ERRCODE='23514';
 END IF;

 WITH dates AS (
   SELECT id,target_id,revision,starts_at,ends_at,cancelled_at,mode
   FROM public.experience_runs WHERE id=ctx.run_id
   UNION ALL
   SELECT id,target_id,revision,starts_at,ends_at,cancelled_at,mode
   FROM public.experience_sessions WHERE run_id=ctx.run_id
 ), affected AS (
   SELECT * FROM dates WHERE kind='move' OR (ctx.session_id IS NULL AND kind='cancel')
      OR target_id=t OR (ctx.session_id IS NOT NULL AND kind='cancel' AND target_id=ctx.run_target)
 ), counts AS (
   SELECT a.target_id,
     count(*) FILTER (WHERE a.state='confirmed') confirmed,
     count(*) FILTER (WHERE a.state='requested') requested,
     encode(sha256(convert_to(string_agg(a.roster_subject_id::text||':'||a.revision::text,',' ORDER BY a.roster_subject_id),'UTF8')),'hex') fence
   FROM public.participations a JOIN affected d USING(target_id)
   WHERE a.state IN ('confirmed','requested') GROUP BY a.target_id
 ), queue AS (
   SELECT i.target_id,count(*) n,
     encode(sha256(convert_to(string_agg(i.id::text||':'||i.generation::text||':'||i.expires_at::text,',' ORDER BY i.id),'UTF8')),'hex') fence
   FROM public.invitations i JOIN affected d ON i.participant_target_id=d.target_id
   WHERE i.state='pending' AND i.expires_at>statement_timestamp() GROUP BY i.target_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
         'targetId',d.target_id,'revision',d.revision,'start',d.starts_at,'end',d.ends_at,
         'cancelled',d.cancelled_at IS NOT NULL,'mode',d.mode,'capacity',p.capacity,'poolRevision',p.revision,
         'accessRevision',ra.revision,'audience',ra.audience,'confirmed',coalesce(c.confirmed,0),
         'requested',coalesce(c.requested,0),'invites',coalesce(q.n,0),'rosterFence',c.fence,'inviteFence',q.fence)
         ORDER BY d.target_id),'[]'),
        coalesce(sum(c.confirmed),0),coalesce(sum(c.requested),0),coalesce(sum(q.n),0)
 INTO snapshot,running,waiting,invites FROM affected d
 JOIN public.resource_access ra USING(target_id)
 LEFT JOIN public.participation_targets p USING(target_id)
 LEFT JOIN counts c USING(target_id) LEFT JOIN queue q USING(target_id);
 IF ctx.cancelled THEN conflicts:=conflicts||jsonb_build_array('CANCELLED'); END IF;
 IF kind='capacity' AND NOT EXISTS(SELECT FROM public.participation_targets WHERE target_id=t) THEN
   conflicts:=conflicts||jsonb_build_array('NO_SEAT_POOL');
 END IF;
 IF selected_capacity<running THEN conflicts:=conflicts||jsonb_build_array('BELOW_CONFIRMED_COUNT'); END IF;
 RETURN jsonb_build_object('targetId',t,'runId',ctx.run_id,'runRevision',ctx.schedule_revision,'accountId',ctx.account_id,
   'revision',CASE WHEN ctx.session_id IS NULL THEN ctx.schedule_revision ELSE
     (SELECT revision FROM public.experience_sessions WHERE id=ctx.session_id) END,
   'disputed',ctx.disputed,'dates',snapshot,'confirmed',running,'requested',waiting,
   'pendingInvitations',invites,'conflicts',conflicts);
END $$;

ALTER FUNCTION public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb) RENAME TO phase1_save_run_checked_legacy;
REVOKE ALL ON FUNCTION public.phase1_save_run_checked_legacy(text,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_save_run(p_user text,p_actor uuid,p_offering uuid,p_run uuid,p_expected bigint,p_data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 -- Keep the ordinary editor for uncommitted runs. The trigger fences races with a new join.
 IF p_expected IS NOT NULL AND EXISTS(SELECT FROM public.experience_runs WHERE id=p_run AND cancelled_at IS NOT NULL)
 THEN RAISE EXCEPTION 'Cancelled run' USING ERRCODE='P4090'; END IF;
 PERFORM public.phase1_save_run_checked_legacy(p_user,p_actor,p_offering,p_run,p_expected,p_data);
END $$;

CREATE OR REPLACE FUNCTION public.phase1_sync_pool() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE parent uuid; is_run boolean:=TG_TABLE_NAME='experience_runs'; checked boolean;
BEGIN
 IF is_run THEN parent:=NEW.id; ELSE parent:=NEW.run_id; END IF;
 IF TG_OP='UPDATE' OR NOT is_run THEN
   SELECT EXISTS(SELECT FROM public.phase1_commitment_write_fences f WHERE f.run_id=parent) INTO checked;
   IF NOT checked AND EXISTS(
     SELECT FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
     WHERE (p.run_id=parent OR s.run_id=parent) AND (
       EXISTS(SELECT FROM public.participations WHERE target_id=p.target_id AND state IN ('requested','confirmed'))
       OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=p.target_id
                 AND state='pending' AND expires_at>clock_timestamp())))
   THEN RAISE EXCEPTION 'Active commitments' USING ERRCODE='P4090'; END IF;
 END IF;
 IF NEW.cutoff_at IS NULL THEN
   DELETE FROM public.participation_targets WHERE target_id=NEW.target_id;
 ELSE
   INSERT INTO public.participation_targets(target_id,run_id,session_id,cutoff_at)
   VALUES(NEW.target_id,CASE WHEN is_run THEN NEW.id END,CASE WHEN NOT is_run THEN NEW.id END,NEW.cutoff_at)
   ON CONFLICT(target_id) DO UPDATE SET cutoff_at=excluded.cutoff_at
     WHERE participation_targets.cutoff_at<>excluded.cutoff_at;
 END IF;
 RETURN NULL;
END $$;


CREATE FUNCTION public.phase1_apply_commitments(t uuid,sid text,action_id uuid,change jsonb,expected jsonb,prepared jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ctx record; actual jsonb; kind text:=change->>'action'; pool uuid; affected_pools uuid[];
        recipients jsonb; recipient_item jsonb; event_revision bigint; out_revision bigint; event_kind text;
BEGIN
 SELECT * INTO ctx FROM public.phase1_commitment_context(t,sid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM public.command_receipts c WHERE c.action_id=$3 AND c.scope_id=t
    AND c.user_id=ctx.owner_login AND c.operation='commitments.apply' AND c.status='pending'
    AND c.xmin=pg_current_xact_id()::xid AND c.expires_at>clock_timestamp())
 THEN RAISE EXCEPTION 'Invalid commitment command' USING ERRCODE='42501'; END IF;

 -- Lock before measuring impact. A runtime receipt alone never authorizes
 -- bypassing the normal schedule guard.
 PERFORM FROM public.creator_accounts a WHERE a.id=ctx.account_id FOR UPDATE;
 PERFORM FROM public.experience_offerings o WHERE o.id=ctx.offering_id FOR UPDATE;
 PERFORM FROM public.experience_runs r WHERE r.id=ctx.run_id FOR UPDATE;
 PERFORM FROM public.experience_sessions s WHERE s.run_id=ctx.run_id ORDER BY s.id FOR UPDATE;
 PERFORM FROM public.resource_access ra WHERE ra.target_id=t OR ra.target_id=ctx.run_target
   OR ra.target_id IN (SELECT r.offering_target FROM public.experience_runs r WHERE r.id=ctx.run_id)
   OR ra.target_id IN (SELECT c.id FROM public.content_targets c WHERE c.profile_id=ctx.account_id)
   OR ra.target_id IN (SELECT s.target_id FROM public.experience_sessions s WHERE s.run_id=ctx.run_id)
   ORDER BY ra.target_id FOR SHARE;
 SELECT array_agg(p.target_id ORDER BY p.target_id) INTO affected_pools
 FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
 WHERE (p.run_id=ctx.run_id OR s.run_id=ctx.run_id)
   AND (kind='move' OR (kind='cancel' AND ctx.session_id IS NULL) OR p.target_id=t
        OR (kind='cancel' AND ctx.session_id IS NOT NULL AND p.target_id=ctx.run_target));
 PERFORM FROM public.invitations i WHERE i.participant_target_id=ANY(affected_pools) ORDER BY i.id FOR UPDATE;
 PERFORM FROM public.participation_targets p WHERE p.target_id=ANY(affected_pools) ORDER BY p.target_id FOR UPDATE;
 actual:=public.phase1_commitment_impact(t,sid,change);
 IF actual IS NULL THEN RETURN NULL; END IF;
 IF actual IS DISTINCT FROM expected OR jsonb_array_length(actual->'conflicts')>0 THEN
   RAISE EXCEPTION 'Commitment changed' USING ERRCODE='P4090';
 END IF;

 INSERT INTO public.phase1_commitment_write_fences VALUES(ctx.run_id);
 IF kind='move' THEN
   -- A confirmed cohort seat must remain in its original pool. Mode changes
   -- with retained participation or invites require another product flow.
   IF prepared->>'mode' IS DISTINCT FROM (SELECT mode FROM public.experience_runs WHERE id=ctx.run_id) THEN
     RAISE EXCEPTION 'Cannot change seat scope' USING ERRCODE='P4090';
   END IF;
   PERFORM public.phase1_save_run_checked_legacy(ctx.owner_login,ctx.account_id,ctx.offering_id,
     ctx.run_id,ctx.schedule_revision,prepared);
   UPDATE public.invitations i SET expires_at=least(i.expires_at,p.cutoff_at),
      state=CASE WHEN p.cutoff_at<=clock_timestamp() THEN 'expired' ELSE 'pending' END,
      token_digest=CASE WHEN p.cutoff_at>clock_timestamp() THEN i.token_digest END,
      address_ciphertext=CASE WHEN p.cutoff_at>clock_timestamp() THEN i.address_ciphertext END
    FROM public.participation_targets p
    WHERE p.target_id=i.participant_target_id AND p.target_id=ANY(affected_pools)
      AND i.state='pending' AND i.expires_at>clock_timestamp() AND p.cutoff_at<i.expires_at
      AND p.cutoff_at>i.issued_at;
   UPDATE public.invitations i SET state='expired',token_digest=NULL,address_ciphertext=NULL
    FROM public.participation_targets p WHERE p.target_id=i.participant_target_id
     AND p.target_id=ANY(affected_pools) AND i.state='pending'
     AND (i.expires_at<=clock_timestamp() OR p.cutoff_at<=i.issued_at);
 ELSIF kind='capacity' THEN
   UPDATE public.participation_targets SET capacity=(change->>'capacity')::int WHERE target_id=t;
   IF ctx.session_id IS NULL THEN
     UPDATE public.experience_runs SET revision=revision+1 WHERE id=ctx.run_id;
   ELSE
     UPDATE public.experience_sessions SET revision=revision+1 WHERE id=ctx.session_id;
   END IF;
 ELSE
   IF ctx.session_id IS NULL THEN
     UPDATE public.experience_runs SET cancelled_at=clock_timestamp() WHERE id=ctx.run_id;
     UPDATE public.experience_sessions SET cancelled_at=clock_timestamp()
       WHERE run_id=ctx.run_id AND cancelled_at IS NULL;
   ELSE
     UPDATE public.experience_sessions SET cancelled_at=clock_timestamp() WHERE id=ctx.session_id;
   END IF;
   UPDATE public.participation_targets SET status='cancelled',admissions_paused=true,
      commitment_revision=commitment_revision+1
      WHERE target_id=ANY(affected_pools) AND (ctx.session_id IS NULL OR target_id=t);
   UPDATE public.invitations SET state='expired',token_digest=NULL,address_ciphertext=NULL
      WHERE participant_target_id=ANY(affected_pools) AND (ctx.session_id IS NULL OR participant_target_id=t)
        AND state='pending';
   UPDATE public.participations SET state='cancelled',revision=revision+1,last_action_id=$3,updated_at=clock_timestamp()
      WHERE target_id=ANY(affected_pools) AND (ctx.session_id IS NULL OR target_id=t)
        AND state IN ('requested','confirmed');
 END IF;
 DELETE FROM public.phase1_commitment_write_fences WHERE run_id=ctx.run_id;

 IF kind<>'capacity' THEN
   FOREACH pool IN ARRAY coalesce(affected_pools,'{}') LOOP
     IF kind='move' OR (kind='cancel' AND ctx.session_id IS NOT NULL AND pool=ctx.run_target) THEN
       UPDATE public.participation_targets SET commitment_revision=commitment_revision+1
         WHERE target_id=pool AND status='active' RETURNING commitment_revision INTO event_revision;
       IF NOT FOUND THEN CONTINUE; END IF;
       event_kind:='schedule';
     ELSE
       SELECT commitment_revision INTO event_revision FROM public.participation_targets WHERE target_id=pool;
       event_kind:='cancellation';
     END IF;
     SELECT jsonb_agg(jsonb_build_object('loginId',att.user_id,'channel',channel.name))
       INTO recipients FROM public.participations att CROSS JOIN (VALUES ('bell'),('email')) channel(name)
       WHERE att.target_id=pool AND
         ((event_kind='schedule' AND att.state IN ('confirmed','requested')) OR
          (event_kind='cancellation' AND att.state='cancelled' AND att.last_action_id=$3));
     FOR recipient_item IN SELECT jsonb_agg(item) FROM jsonb_array_elements(recipients) WITH ORDINALITY AS x(item,n)
       GROUP BY (n-1)/500 LOOP
       PERFORM public.phase1_enqueue($3,gen_random_uuid(),pool,event_revision,event_kind,recipient_item);
     END LOOP;
   END LOOP;
 END IF;
 SELECT revision INTO out_revision FROM public.experience_runs WHERE id=ctx.run_id AND ctx.session_id IS NULL
 UNION ALL SELECT revision FROM public.experience_sessions WHERE id=ctx.session_id;
 RETURN jsonb_build_object('targetId',t,'runId',ctx.run_id,'revision',out_revision);
END $$;

REVOKE ALL ON FUNCTION public.phase1_commitment_context(uuid,text),
 public.phase1_commitment_impact(uuid,text,jsonb),public.phase1_apply_commitments(uuid,text,uuid,jsonb,jsonb,jsonb),
 public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_commitment_impact(uuid,text,jsonb),
 public.phase1_apply_commitments(uuid,text,uuid,jsonb,jsonb,jsonb),
 public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb) TO music_runtime;

-- An existing commitment must be resolved explicitly before an ancestor is hidden.
CREATE FUNCTION public.phase1_protect_commitment_visibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.audience IN ('invited','public') AND OLD.published_at IS NOT NULL
    AND (NEW.audience IN ('private','link') OR NEW.published_at IS NULL)
    AND EXISTS(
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
    )
 THEN RAISE EXCEPTION 'Resolve participation before hiding dates' USING ERRCODE='P4090'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_protect_commitment_visibility BEFORE UPDATE OF audience,published_at ON public.resource_access
 FOR EACH ROW EXECUTE FUNCTION public.phase1_protect_commitment_visibility();
REVOKE ALL ON FUNCTION public.phase1_protect_commitment_visibility() FROM PUBLIC,music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_write_participation(t uuid,uid text,next_state text,sid text,inv uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result bigint; receipt uuid; actor text; facts record; pool public.participation_targets%ROWTYPE;
 prior public.participations%ROWTYPE; permitted boolean;
BEGIN
 PERFORM public.phase1_lock_seat_context(t);
 PERFORM public.phase1_lock_pool(t);
 PERFORM public.phase1_lock_participation(t,uid);
 SELECT s.user_id INTO actor FROM public.auth_session s
   JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
   WHERE s.id=sid AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC') AND u.blocked_at IS NULL
   AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=s.user_id AND g.provider_id='google')
   AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
     WHERE b.user_id=s.user_id AND a.status<>'active')
   AND EXISTS(SELECT FROM public.command_receipts c WHERE c.user_id=s.user_id AND c.status='pending'
     AND c.xmin=pg_current_xact_id()::xid AND c.expires_at>clock_timestamp()
     AND c.scope_id=coalesce(inv,t) AND c.operation=CASE WHEN inv IS NULL
       THEN 'participation.decision' ELSE 'sharing.accept.invitation' END);
 IF actor IS NULL THEN RAISE EXCEPTION 'Invalid seat command' USING ERRCODE='42501'; END IF;
 SELECT action_id INTO STRICT receipt FROM public.command_receipts WHERE user_id=actor AND status='pending'
   AND xmin=pg_current_xact_id()::xid AND scope_id=coalesce(inv,t);
 SELECT * INTO STRICT facts FROM public.phase1_seat_facts(t);
 SELECT * INTO STRICT pool FROM public.participation_targets WHERE target_id=t;
 SELECT * INTO prior FROM public.participations WHERE target_id=t AND user_id=uid;
 IF uid=facts.owner_login THEN RAISE EXCEPTION 'Host may not attend' USING ERRCODE='42501'; END IF;

 IF next_state IN ('confirmed','requested') THEN
   IF (facts.eligible AND facts.published AND NOT pool.admissions_paused AND pool.status='active' AND pool.cutoff_at>clock_timestamp()
     AND prior.state IS DISTINCT FROM 'cancelled'
     AND NOT EXISTS(SELECT FROM public.profile_claims c
       WHERE c.account_id=facts.account_id AND c.state IN ('pending','conflict'))
     AND EXISTS(SELECT FROM public.user_security_state WHERE user_id=uid AND blocked_at IS NULL)
     AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
       WHERE b.user_id=uid AND a.status<>'active')) IS NOT TRUE
   THEN RAISE EXCEPTION 'Closed for attendance' USING ERRCODE='42501'; END IF;
   IF pool.capacity<=(SELECT count(*) FROM public.participations WHERE target_id=t AND state='confirmed')
   THEN RAISE EXCEPTION 'Capacity exceeded' USING ERRCODE='P4090'; END IF;
   IF inv IS NOT NULL THEN
     -- Only the token and verified address check in the invitation callback
     -- can mark this invitation for the actor in the current transaction.
     permitted:=actor=uid AND next_state='confirmed' AND pool.invites_enabled AND EXISTS(
       SELECT FROM public.invitations i WHERE i.id=inv AND i.participant_target_id=t
       AND i.pending_actor=uid AND i.xmin=pg_current_xact_id()::xid AND i.state='pending'
       AND i.issued_at<=clock_timestamp() AND i.expires_at>clock_timestamp()
       AND (prior.state IS NULL OR prior.state NOT IN ('declined','removed') OR prior.updated_at<i.issued_at));
   ELSIF actor=facts.owner_login THEN
     permitted:=prior.state='requested' AND next_state='confirmed';
   ELSE
     permitted:=actor=uid AND facts.audience='public' AND (prior.state IS NULL OR prior.state='withdrawn')
       AND ((next_state='confirmed' AND pool.mode='instant') OR (next_state='requested' AND pool.mode='request'));
   END IF;
 ELSE
   permitted:=inv IS NULL AND (
     (actor=uid AND prior.state IN ('requested','confirmed') AND next_state='withdrawn')
     OR (actor=facts.owner_login AND ((prior.state='requested' AND next_state='declined')
       OR (prior.state='confirmed' AND next_state='removed'))));
 END IF;
 IF permitted IS NOT TRUE THEN RAISE EXCEPTION 'Invalid attendance transition' USING ERRCODE='42501'; END IF;

 INSERT INTO public.participations(target_id,user_id,state,last_action_id) VALUES(t,uid,next_state,receipt)
 ON CONFLICT(target_id,user_id) DO UPDATE
 SET state=excluded.state,last_action_id=excluded.last_action_id,revision=participations.revision+1,updated_at=clock_timestamp()
 RETURNING revision INTO result;
 RETURN result;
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
          WHERE att.target_id=e.target_id AND f.eligible AND f.published
            AND ((att.last_action_id=e.action_id AND att.revision=e.revision AND uid IN (f.owner_login,att.user_id))
              OR (att.user_id=uid AND EXISTS(
                SELECT FROM public.participation_targets p WHERE p.target_id=e.target_id AND p.commitment_revision=e.revision
                AND ((e.event_type='schedule' AND p.status='active' AND att.state IN ('confirmed','requested'))
                  OR (e.event_type='cancellation' AND p.status='cancelled' AND att.state='cancelled'
                      AND att.last_action_id=e.action_id)))))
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




-- Project Timeline rows for one active Google login. Invitation matching uses
-- the current verified address and the caller's keyed digest. Keep staged
-- invitation and policy storage inaccessible to the runtime role.
CREATE FUNCTION public.phase1_timeline(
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
), attendee AS (
  SELECT p.target_id, p.state, p.updated_at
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
    r.cancelled_at IS NOT NULL AS cancelled
  FROM candidates c JOIN public.experience_runs r ON r.target_id = c.target_id
  JOIN public.experience_offerings o ON o.id = r.offering_id
  UNION ALL
  SELECT c.target_id, r.id, s.offering_id, s.starts_at, s.ends_at, s.details->'start'->>'zone',
    coalesce(s.details->>'title', o.overrides->>'title'),
    s.cancelled_at IS NOT NULL OR r.cancelled_at IS NOT NULL
  FROM candidates c JOIN public.experience_sessions s ON s.target_id = c.target_id
  JOIN public.experience_runs r ON r.id = s.run_id
  JOIN public.experience_offerings o ON o.id = s.offering_id
), scoped AS (
  SELECT d.*, owner.target_id IS NOT NULL AS organizer, coalesce(ed.editor,false) AS editor,
    coalesce(ed.viewer AND f.published,false) AS viewer,
    att.state, att.updated_at, inv.id AS invite_id, inv.expires_at,
    coalesce(f.eligible AND f.published, false) AS visible
  FROM dated d
  LEFT JOIN organizer owner USING (target_id)
  LEFT JOIN attendee att USING (target_id)
  LEFT JOIN public.participation_targets p USING (target_id)
  LEFT JOIN LATERAL public.phase1_seat_facts(d.target_id) f ON true
  LEFT JOIN granted ed ON ed.target_id = d.target_id AND f.eligible
  LEFT JOIN invitee inv ON inv.target_id = d.target_id AND f.eligible AND f.published
    AND p.status = 'active' AND p.invites_enabled AND NOT p.admissions_paused
    AND p.cutoff_at > statement_timestamp()
  WHERE ($5::uuid IS NULL OR d.target_id = $5)
), authorized AS (
  SELECT *,
    CASE WHEN NOT show_details THEN 2 WHEN ends_at < $6::timestamptz THEN 1 ELSE 0 END AS bucket,
    CASE WHEN NOT show_details THEN date_trunc('milliseconds',updated_at) WHEN ends_at < $6::timestamptz THEN to_timestamp(-extract(epoch FROM starts_at)) ELSE starts_at END AS sort_at
  FROM (SELECT *, organizer OR editor OR viewer OR (visible AND (coalesce(state IN ('requested','confirmed'),false) OR invite_id IS NOT NULL)) AS show_details FROM scoped) visible_rows
  WHERE organizer OR editor OR viewer OR state IS NOT NULL OR invite_id IS NOT NULL
)
SELECT target_id, CASE WHEN organizer THEN run_id END, CASE WHEN organizer THEN offering_id END,
  CASE WHEN show_details THEN starts_at END, CASE WHEN show_details THEN ends_at END,
  CASE WHEN show_details THEN zone END, CASE WHEN show_details THEN title END,
  cancelled, organizer, editor, viewer, state, invite_id, expires_at, show_details, bucket, sort_at
FROM authorized
WHERE $7::int IS NULL OR (bucket,sort_at,target_id) > ($7,$8::timestamptz,$9::uuid)
ORDER BY bucket,sort_at,target_id LIMIT $10
$$;
REVOKE ALL ON FUNCTION public.phase1_timeline(text,text,text,bytea,uuid,timestamptz,integer,timestamptz,uuid,integer)
  FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_timeline(text,text,text,bytea,uuid,timestamptz,integer,timestamptz,uuid,integer)
  TO music_runtime;
