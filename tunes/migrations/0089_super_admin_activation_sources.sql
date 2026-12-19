-- The private triggers see the underlying row transitions and share their transaction.
-- The public application login has no callable reporting routine.
CREATE FUNCTION ops.capture_creator_activation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target_account uuid;
  milestone_name text;
  captured_at timestamptz;
  coverage_start timestamptz;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_roles
    WHERE rolname=session_user AND rolcanlogin AND NOT rolsuper
      AND pg_has_role(oid,'music_runtime','USAGE')
  ) THEN RETURN NULL; END IF;

  IF TG_TABLE_NAME='creator_accounts' THEN
    target_account:=NEW.id;
    milestone_name:='onboarding_complete';
    IF NOT EXISTS (SELECT FROM public.creator_accounts a
      WHERE a.id=target_account AND a.onboarding_status='complete') THEN RETURN NULL; END IF;
  ELSE
    target_account:=NEW.account_id;
    milestone_name:='first_original_save';
    IF NOT EXISTS (
      SELECT FROM public.recommendations r
      JOIN public.collection_items i
        ON (i.recommendation_id,i.account_id,i.category)=(r.id,r.account_id,r.category)
      JOIN public.collections c
        ON (c.id,c.account_id,c.category)=(i.collection_id,i.account_id,i.category)
      WHERE r.id=NEW.id AND r.account_id=target_account AND NOT r.is_sample AND r.archived_at IS NULL
        AND NOT c.is_sample AND c.archived_at IS NULL
    ) THEN RETURN NULL; END IF;
  END IF;

  IF NOT EXISTS (
    SELECT FROM public.creator_accounts a WHERE a.id=target_account AND a.status='active'
      AND EXISTS (SELECT FROM public.account_memberships m WHERE m.account_id=a.id)
  ) THEN RETURN NULL; END IF;

  captured_at:=clock_timestamp();
  SELECT applied_at INTO coverage_start FROM public.music_schema_migrations
    WHERE id='0089_super_admin_activation_sources';
  IF coverage_start IS NULL OR captured_at<coverage_start THEN RETURN NULL; END IF;
  INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
  VALUES (target_account,milestone_name,captured_at,coverage_start,captured_at)
  ON CONFLICT (account_id,milestone) DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION ops.capture_creator_activation() FROM PUBLIC,music_runtime;

CREATE CONSTRAINT TRIGGER record_creator_onboarding
AFTER UPDATE ON public.creator_accounts DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.onboarding_status='incomplete' AND NEW.onboarding_status='complete')
EXECUTE FUNCTION ops.capture_creator_activation();

-- Defer until the recommendation's containing list has been written.
CREATE CONSTRAINT TRIGGER record_original_recommendation
AFTER INSERT ON public.recommendations DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NOT NEW.is_sample)
EXECUTE FUNCTION ops.capture_creator_activation();
