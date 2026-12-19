-- Creator publication source facts are captured with the owning write.
CREATE TABLE ops.creator_publication_origins (
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('collection','recommendation')),
  target_id uuid NOT NULL,
  collection_id uuid GENERATED ALWAYS AS (CASE WHEN kind='collection' THEN target_id END) STORED,
  recommendation_id uuid GENERATED ALWAYS AS (CASE WHEN kind='recommendation' THEN target_id END) STORED,
  PRIMARY KEY (account_id,kind,target_id),
  FOREIGN KEY (collection_id,account_id) REFERENCES public.collections(id,account_id) ON DELETE CASCADE,
  FOREIGN KEY (recommendation_id,account_id) REFERENCES public.recommendations(id,account_id) ON DELETE CASCADE
);

CREATE INDEX creator_publication_origins_collection ON ops.creator_publication_origins(collection_id,account_id)
  WHERE collection_id IS NOT NULL;
CREATE INDEX creator_publication_origins_recommendation ON ops.creator_publication_origins(recommendation_id,account_id)
  WHERE recommendation_id IS NOT NULL;

-- One row per affected account and transaction. The deferred trigger consumes
-- it before commit. These witnesses never grant access to publication facts.
CREATE TABLE ops.creator_publication_checks (
  source_xid xid8 NOT NULL,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  captured_at timestamptz NOT NULL,
  collections_before uuid[] NOT NULL,
  recommendations_before uuid[] NOT NULL,
  new_recommendations uuid[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (account_id,source_xid)
);

REVOKE ALL ON ops.creator_publication_origins,ops.creator_publication_checks FROM PUBLIC,music_runtime;

CREATE FUNCTION ops.creator_publication_runtime() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM pg_catalog.pg_roles
    WHERE rolname=session_user AND rolcanlogin AND NOT rolsuper
      AND pg_has_role(oid,'music_runtime','USAGE')
  );
$$;

CREATE FUNCTION ops.creator_publication_visible(p_account uuid) RETURNS TABLE(kind text,target_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.kind,o.target_id
  FROM ops.creator_publication_origins o JOIN public.guest_collections c
    ON (c.account_id,c.id)=(o.account_id,o.collection_id)
  WHERE o.account_id=p_account AND o.kind='collection'
  UNION ALL
  SELECT o.kind,o.target_id
  FROM ops.creator_publication_origins o JOIN public.guest_recommendations r
    ON (r.account_id,r.id)=(o.account_id,o.recommendation_id)
  WHERE o.account_id=p_account AND o.kind='recommendation';
$$;

CREATE FUNCTION ops.snapshot_creator_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target_account uuid;
  source_transaction xid8;
BEGIN
  IF NOT ops.creator_publication_runtime() THEN RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_TABLE_NAME='creator_accounts' THEN
    target_account:=OLD.id;
  ELSIF TG_OP='DELETE' THEN
    target_account:=OLD.account_id;
  ELSE
    target_account:=NEW.account_id;
  END IF;
  source_transaction:=pg_current_xact_id();

  IF EXISTS (SELECT FROM ops.creator_publication_checks
    WHERE account_id=target_account AND source_xid=source_transaction) THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- Owner services already take this lock before changing their targets.
  -- Serialize the snapshot with visibility holds and other account writes.
  PERFORM 1 FROM public.creator_accounts WHERE id=target_account FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM ops.creator_milestones
    WHERE account_id=target_account AND milestone='first_publication') THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  INSERT INTO ops.creator_publication_checks(account_id,source_xid,captured_at,collections_before,recommendations_before)
  SELECT target_account,source_transaction,clock_timestamp(),
    coalesce(array_agg(v.target_id) FILTER (WHERE v.kind='collection'),'{}'),
    coalesce(array_agg(v.target_id) FILTER (WHERE v.kind='recommendation'),'{}')
  FROM ops.creator_publication_visible(target_account) v;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE FUNCTION ops.record_creator_publication_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT ops.creator_publication_runtime() THEN RETURN NULL; END IF;

  IF TG_TABLE_NAME='collections' THEN
    INSERT INTO ops.creator_publication_origins(account_id,kind,target_id)
    SELECT NEW.account_id,'collection',NEW.id
    WHERE EXISTS (SELECT FROM ops.creator_publication_checks
      WHERE account_id=NEW.account_id AND source_xid=pg_current_xact_id());
  ELSIF TG_TABLE_NAME='recommendations' THEN
    UPDATE ops.creator_publication_checks SET new_recommendations=array_append(new_recommendations,NEW.id)
    WHERE account_id=NEW.account_id AND source_xid=pg_current_xact_id();
  ELSE
    -- Consume the insertion witness at the first attachment, even if its list
    -- is a sample. Claiming a sample updates existing rows and creates no origin.
    UPDATE ops.creator_publication_checks SET new_recommendations=array_remove(new_recommendations,NEW.recommendation_id)
    WHERE account_id=NEW.account_id AND source_xid=pg_current_xact_id()
      AND NEW.recommendation_id=ANY(new_recommendations);
    IF FOUND AND EXISTS (SELECT FROM public.collections c
      WHERE (c.id,c.account_id)=(NEW.collection_id,NEW.account_id) AND NOT c.is_sample AND c.archived_at IS NULL) THEN
      INSERT INTO ops.creator_publication_origins(account_id,kind,target_id)
      VALUES (NEW.account_id,'recommendation',NEW.recommendation_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION ops.finalize_creator_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  coverage_start timestamptz;
BEGIN
  DELETE FROM ops.creator_publication_checks WHERE account_id=NEW.account_id AND source_xid=NEW.source_xid;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM public.account_memberships m WHERE m.account_id=NEW.account_id
  ) THEN RETURN NULL; END IF;
  SELECT applied_at INTO coverage_start FROM public.music_schema_migrations
    WHERE id='0090_super_admin_first_guest_publication';
  IF coverage_start IS NULL OR NEW.captured_at<coverage_start THEN RETURN NULL; END IF;
  IF EXISTS (
    SELECT FROM ops.creator_publication_visible(NEW.account_id) v
    WHERE (v.kind='collection' AND v.target_id<>ALL(NEW.collections_before))
       OR (v.kind='recommendation' AND v.target_id<>ALL(NEW.recommendations_before))
  ) THEN
    INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
    VALUES (NEW.account_id,'first_publication',NEW.captured_at,coverage_start,NEW.captured_at)
    ON CONFLICT (account_id,milestone) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION ops.erase_creator_publication_origins() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM ops.creator_publication_origins WHERE account_id=NEW.id;
  DELETE FROM ops.creator_publication_checks WHERE account_id=NEW.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION ops.creator_publication_runtime(),ops.creator_publication_visible(uuid),
  ops.snapshot_creator_publication(),ops.record_creator_publication_origin(),ops.finalize_creator_publication(),
  ops.erase_creator_publication_origins() FROM PUBLIC,music_runtime;

CREATE CONSTRAINT TRIGGER finalize_creator_publication
AFTER INSERT ON ops.creator_publication_checks DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION ops.finalize_creator_publication();

CREATE TRIGGER snapshot_creator_account_publication
BEFORE UPDATE ON public.creator_accounts FOR EACH ROW
WHEN (
  (OLD.handle IS NULL) IS DISTINCT FROM (NEW.handle IS NULL)
  OR OLD.onboarding_status IS DISTINCT FROM NEW.onboarding_status
  OR OLD.public_profile IS DISTINCT FROM NEW.public_profile
  OR OLD.status IS DISTINCT FROM NEW.status
)
EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER snapshot_creator_category_publication
BEFORE INSERT OR DELETE OR UPDATE OF is_public ON public.account_category_settings
FOR EACH ROW EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER snapshot_creator_presentation_publication
BEFORE INSERT OR DELETE ON public.account_presentation
FOR EACH ROW EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER snapshot_creator_list_publication
BEFORE INSERT OR DELETE OR UPDATE OF slug,category,visibility,publication_state,archived_at,is_sample ON public.collections
FOR EACH ROW EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER snapshot_creator_recommendation_publication
BEFORE INSERT OR DELETE OR UPDATE OF entity_id,category,publication_state,archived_at,is_sample ON public.recommendations
FOR EACH ROW EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER snapshot_creator_membership_publication
BEFORE INSERT OR DELETE OR UPDATE OF collection_id,recommendation_id,category ON public.collection_items
FOR EACH ROW EXECUTE FUNCTION ops.snapshot_creator_publication();

CREATE TRIGGER record_creator_list_origin AFTER INSERT ON public.collections
FOR EACH ROW WHEN (NOT NEW.is_sample) EXECUTE FUNCTION ops.record_creator_publication_origin();
CREATE TRIGGER record_creator_recommendation_origin AFTER INSERT ON public.recommendations
FOR EACH ROW WHEN (NOT NEW.is_sample) EXECUTE FUNCTION ops.record_creator_publication_origin();
CREATE TRIGGER record_creator_recommendation_parent_origin AFTER INSERT ON public.collection_items
FOR EACH ROW EXECUTE FUNCTION ops.record_creator_publication_origin();

CREATE TRIGGER erase_deleted_creator_publication_origins AFTER UPDATE OF status ON public.creator_accounts
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='deleted')
EXECUTE FUNCTION ops.erase_creator_publication_origins();

-- The source and publication deferred checks may run in either order. Reuse
-- the account-lock timestamp so setup/save and publication can share a time.
-- xmin only identifies our own append-only fact in this transaction.
CREATE OR REPLACE FUNCTION ops.capture_creator_activation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target_account uuid;
  milestone_name text;
  captured_at timestamptz;
  coverage_start timestamptz;
  source_transaction xid8;
BEGIN
  IF NOT ops.creator_publication_runtime() THEN RETURN NULL; END IF;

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

  source_transaction:=pg_current_xact_id();
  SELECT coalesce(
    (SELECT c.captured_at FROM ops.creator_publication_checks c
      WHERE c.account_id=target_account AND c.source_xid=source_transaction),
    (SELECT m.occurred_at FROM ops.creator_milestones m
      WHERE m.account_id=target_account AND m.milestone='first_publication' AND m.xmin=source_transaction::xid),
    clock_timestamp()
  ) INTO captured_at;
  SELECT applied_at INTO coverage_start FROM public.music_schema_migrations
    WHERE id='0089_super_admin_activation_sources';
  IF coverage_start IS NULL OR captured_at<coverage_start THEN RETURN NULL; END IF;
  INSERT INTO ops.creator_milestones(account_id,milestone,occurred_at,coverage_start,observed_at)
  VALUES (target_account,milestone_name,captured_at,coverage_start,captured_at)
  ON CONFLICT (account_id,milestone) DO NOTHING;
  RETURN NULL;
END;
$$;
