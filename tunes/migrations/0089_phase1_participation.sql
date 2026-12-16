SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.participation_targets (
 target_id uuid PRIMARY KEY,
 run_id uuid UNIQUE,
 session_id uuid UNIQUE,
 CHECK(num_nonnulls(run_id,session_id)=1),
 FOREIGN KEY(target_id,run_id) REFERENCES public.content_targets(id,run_id) ON DELETE RESTRICT,
 FOREIGN KEY(target_id,session_id) REFERENCES public.content_targets(id,session_id) ON DELETE RESTRICT,
 capacity integer CHECK(capacity>0),
 mode text NOT NULL DEFAULT 'view' CHECK(mode IN ('view','instant','request')),
 admissions_paused boolean NOT NULL DEFAULT false,
 invites_enabled boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled')),
 cutoff_at timestamptz NOT NULL CHECK(isfinite(cutoff_at)),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0)
);
CREATE TABLE public.participations (
 target_id uuid NOT NULL REFERENCES public.participation_targets(target_id) ON DELETE RESTRICT,
 user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE RESTRICT,
 state text NOT NULL CHECK(state IN ('requested','confirmed','withdrawn','declined','removed','cancelled')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 last_action_id uuid NOT NULL,
 roster_subject_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(target_id,user_id)
);
CREATE INDEX roster_by_state ON public.participations(target_id,state,user_id);
CREATE INDEX attendance_by_login ON public.participations(user_id,state,target_id);

ALTER TABLE public.invitations DROP CONSTRAINT invitations_role_check,
 ADD CHECK(role IN ('viewer','editor','participant')),
 ADD COLUMN pending_actor text,
 ADD COLUMN participant_target_id uuid GENERATED ALWAYS AS
   (CASE WHEN role='participant' THEN target_id END) STORED
   REFERENCES public.participation_targets(target_id) ON DELETE RESTRICT;
CREATE INDEX participant_invites ON public.invitations(participant_target_id) WHERE participant_target_id IS NOT NULL;

CREATE FUNCTION public.phase1_guard_pool() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (OLD.target_id,OLD.run_id,OLD.session_id) IS DISTINCT FROM (NEW.target_id,NEW.run_id,NEW.session_id)
   THEN RAISE EXCEPTION 'Immutable pool scope' USING ERRCODE='23514'; END IF;
   NEW.revision:=OLD.revision+1;
 END IF;
 IF NOT EXISTS(SELECT FROM public.experience_runs WHERE id=NEW.run_id AND target_id=NEW.target_id AND cutoff_at=NEW.cutoff_at)
    AND NOT EXISTS(SELECT FROM public.experience_sessions WHERE id=NEW.session_id AND target_id=NEW.target_id AND cutoff_at=NEW.cutoff_at)
 THEN RAISE EXCEPTION 'Incorrect attendance scope' USING ERRCODE='23514'; END IF;
 IF NEW.capacity < (SELECT count(*) FROM public.participations WHERE target_id=NEW.target_id AND state='confirmed')
 THEN RAISE EXCEPTION 'Capacity exceeded' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_guard_pool BEFORE INSERT OR UPDATE ON public.participation_targets
 FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_pool();

-- A change in occupancy advances the pool revision only. The schedule revision
-- stays valid for contenders waiting on the same seat.
CREATE FUNCTION public.phase1_count_seat() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF coalesce(NEW.state='confirmed',false)<>coalesce(OLD.state='confirmed',false) THEN
   UPDATE public.participation_targets SET revision=revision+1 WHERE target_id=coalesce(NEW.target_id,OLD.target_id);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER phase1_count_seat AFTER INSERT OR UPDATE OR DELETE ON public.participations
 FOR EACH ROW EXECUTE FUNCTION public.phase1_count_seat();

-- Until commitment changes are supported, refuse edits to any part of a
-- booked run. Retained terminal history also prevents deleting its pool.
CREATE FUNCTION public.phase1_sync_pool() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE parent uuid; is_run boolean:=TG_TABLE_NAME='experience_runs';
BEGIN
 IF is_run THEN parent:=NEW.id; ELSE parent:=NEW.run_id; END IF;
 IF TG_OP='UPDATE' OR NOT is_run THEN
   IF EXISTS(
     SELECT FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
     WHERE (p.run_id=parent OR s.run_id=parent) AND (
       EXISTS(SELECT FROM public.participations WHERE target_id=p.target_id AND state IN ('requested','confirmed'))
       OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=p.target_id AND state='pending' AND expires_at>clock_timestamp())))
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
CREATE TRIGGER phase1_sync_pool AFTER INSERT OR UPDATE ON public.experience_runs
 FOR EACH ROW EXECUTE FUNCTION public.phase1_sync_pool();
CREATE TRIGGER phase1_sync_pool AFTER INSERT OR UPDATE ON public.experience_sessions
 FOR EACH ROW EXECUTE FUNCTION public.phase1_sync_pool();
INSERT INTO public.participation_targets(target_id,run_id,cutoff_at)
 SELECT target_id,id,cutoff_at FROM public.experience_runs WHERE cutoff_at IS NOT NULL;
INSERT INTO public.participation_targets(target_id,session_id,cutoff_at)
 SELECT target_id,id,cutoff_at FROM public.experience_sessions WHERE cutoff_at IS NOT NULL;

-- Full login deletion anonymizes auth_user in place. Publisher retirement
-- must keep the login's independent commitments on unrelated offerings.
CREATE FUNCTION public.phase1_purge_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE pool uuid;
BEGIN
 IF TG_TABLE_NAME='account_lifecycle_operations' THEN
   DELETE FROM public.participations p USING public.initial_account_bindings b
    WHERE b.account_id=NEW.account_id AND p.user_id=b.user_id;
   RETURN NULL;
 END IF;
 FOR pool IN SELECT target_id FROM public.experience_runs WHERE offering_id=OLD.id
   UNION ALL SELECT target_id FROM public.experience_sessions WHERE offering_id=OLD.id ORDER BY 1
 LOOP
   DELETE FROM public.invitations WHERE participant_target_id=pool;
   DELETE FROM public.participations WHERE target_id=pool;
   DELETE FROM public.participation_targets WHERE target_id=pool;
 END LOOP;
 RETURN OLD;
END $$;
CREATE TRIGGER phase1_purge_attendance BEFORE DELETE ON public.experience_offerings
 FOR EACH ROW EXECUTE FUNCTION public.phase1_purge_attendance();
CREATE TRIGGER phase1_purge_attendance AFTER UPDATE ON public.account_lifecycle_operations
 FOR EACH ROW WHEN (NEW.kind='delete' AND NEW.state='running' AND OLD.purge_prepared_at IS NULL AND NEW.purge_prepared_at IS NOT NULL)
 EXECUTE FUNCTION public.phase1_purge_attendance();

CREATE FUNCTION public.phase1_lock_seat_context(t uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ctx record; profile uuid;
BEGIN
 SELECT r.id,r.account_id,r.offering_id,r.offering_target,r.target_id,p.session_id INTO ctx
 FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
 JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id) WHERE p.target_id=t;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM public.initial_account_bindings b JOIN public.account_memberships m USING(account_id,user_id)
   JOIN public.user_security_state u ON u.user_id=b.user_id JOIN public.creator_accounts a ON a.id=b.account_id
   WHERE b.account_id=ctx.account_id FOR SHARE OF b,m,u,a;
 PERFORM FROM public.account_category_settings WHERE account_id=ctx.account_id AND category='experiences' FOR SHARE;
 PERFORM FROM public.experience_offerings o JOIN public.experience_entity_details d ON d.entity_id=o.entity_id
   WHERE o.id=ctx.offering_id FOR SHARE OF o,d;
 PERFORM FROM public.experience_offerings o JOIN public.experience_assignments x ON x.id=o.assignment_id
   WHERE o.id=ctx.offering_id FOR SHARE OF x;
 PERFORM FROM public.experience_runs WHERE id=ctx.id FOR SHARE;
 PERFORM FROM public.experience_sessions WHERE id=ctx.session_id FOR SHARE;
 SELECT id INTO profile FROM public.content_targets WHERE profile_id=ctx.account_id;
 PERFORM FROM public.resource_access WHERE target_id IN (profile,ctx.offering_target,ctx.target_id,t)
   ORDER BY target_id FOR SHARE;
END $$;

CREATE FUNCTION public.phase1_seat_facts(t uuid) RETURNS TABLE(
 access_revision bigint,audience text,published boolean,eligible boolean,owner_login text,schedule_revision bigint,account_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT policy.revision,policy.audience,
   coalesce(policy.published_at<=statement_timestamp() AND rp.published_at<=statement_timestamp()
     AND op.published_at<=statement_timestamp(),false),
   coalesce(a.status='active' AND u.blocked_at IS NULL AND d.archived_at IS NULL
     AND (o.assignment_id IS NULL OR (x.provider_id=o.account_id AND x.status='assigned'))
     AND (s.venue_id IS NOT NULL OR r.venue_id IS NOT NULL
       OR EXISTS(SELECT FROM public.restricted_logistics WHERE target_id IN (t,r.target_id))
       OR EXISTS(SELECT FROM public.experience_locations WHERE parent_id=o.target_id AND role='venue'))
     AND CASE policy.audience
       WHEN 'public' THEN rp.audience='public' AND op.audience='public' AND a.public_profile AND a.onboarding_status='complete'
         AND EXISTS(SELECT FROM public.account_category_settings WHERE account_id=a.id AND category='experiences' AND is_public)
         AND EXISTS(SELECT FROM public.content_targets c JOIN public.resource_access v ON v.target_id=c.id
           WHERE c.profile_id=a.id AND v.audience='public' AND v.published_at<=statement_timestamp())
       WHEN 'invited' THEN rp.audience IN ('invited','public') AND op.audience IN ('invited','public')
       ELSE false END,false),
   b.user_id,r.revision,a.id
 FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
 JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id)
 JOIN public.experience_offerings o ON o.id=r.offering_id
 JOIN public.experience_entity_details d ON d.entity_id=o.entity_id
 LEFT JOIN public.experience_assignments x ON x.id=o.assignment_id
 JOIN public.creator_accounts a ON a.id=o.account_id
 JOIN public.initial_account_bindings b ON b.account_id=a.id
 JOIN public.account_memberships m ON m.account_id=a.id AND m.user_id=b.user_id AND m.role='owner'
 JOIN public.user_security_state u ON u.user_id=b.user_id
 JOIN public.resource_access policy ON policy.target_id=p.target_id
 JOIN public.resource_access rp ON rp.target_id=r.target_id
 JOIN public.resource_access op ON op.target_id=o.target_id
 WHERE p.target_id=t AND ((p.run_id=r.id AND r.mode='cohort') OR (p.session_id=s.id AND s.mode='drop_in'))
$$;

CREATE FUNCTION public.phase1_lock_pool(t uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT target_id FROM public.participation_targets WHERE target_id=t FOR UPDATE
$$;
CREATE FUNCTION public.phase1_lock_participation(t uuid,uid text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT target_id FROM public.participations WHERE target_id=t AND user_id=uid FOR UPDATE
$$;
CREATE FUNCTION public.phase1_write_participation(t uuid,uid text,next_state text,sid text,inv uuid) RETURNS bigint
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

REVOKE ALL ON public.participation_targets,public.participations FROM PUBLIC,music_runtime;
GRANT SELECT ON public.participation_targets,public.participations TO music_runtime;
REVOKE ALL ON FUNCTION
 public.phase1_purge_attendance(),
 public.phase1_sync_pool(),
 public.phase1_guard_pool(),
 public.phase1_count_seat(),
 public.phase1_lock_pool(uuid),
 public.phase1_lock_participation(uuid,text),
 public.phase1_lock_seat_context(uuid),
 public.phase1_seat_facts(uuid),
 public.phase1_write_participation(uuid,text,text,text,uuid)
 FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION
 public.phase1_lock_pool(uuid),
 public.phase1_lock_participation(uuid,text),
 public.phase1_lock_seat_context(uuid),
 public.phase1_seat_facts(uuid),
 public.phase1_write_participation(uuid,text,text,text,uuid)
 TO music_runtime;
