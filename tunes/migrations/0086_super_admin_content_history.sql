-- Private encrypted undo history. This migration grants no application writer.
CREATE TABLE ops.content_revisions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  action_id uuid NOT NULL UNIQUE REFERENCES ops.actions(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('recommendation','list','guide')),
  target_id uuid NOT NULL,
  target_version text NOT NULL CHECK (target_version ~ '^[1-9][0-9]{0,18}$'),
  before_ciphertext bytea NOT NULL CHECK (octet_length(before_ciphertext) > 32),
  captured_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at - captured_at = interval '720 hours'),
  UNIQUE (id, account_id)
);

CREATE INDEX content_revisions_expiry_idx ON ops.content_revisions(expires_at,id);
CREATE INDEX content_revisions_account_idx ON ops.content_revisions(account_id,id);

CREATE TABLE ops.content_revision_media (
  revision_id uuid NOT NULL,
  account_id uuid NOT NULL,
  media_id uuid NOT NULL,
  PRIMARY KEY (revision_id,media_id),
  FOREIGN KEY (revision_id,account_id) REFERENCES ops.content_revisions(id,account_id) ON DELETE CASCADE,
  FOREIGN KEY (media_id,account_id) REFERENCES public.media_assets(id,account_id) ON DELETE CASCADE
);

CREATE INDEX content_revision_media_asset_idx ON ops.content_revision_media(account_id,media_id);

-- Serialize hold creation with media deletion. Pending assets may already have
-- a storage deletion in flight and cannot become a new undo dependency.
CREATE FUNCTION ops.guard_content_revision_media()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM id FROM public.media_assets
  WHERE id=NEW.media_id AND account_id=NEW.account_id AND status='ready'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revision media must be ready' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_content_revision_media BEFORE INSERT OR UPDATE ON ops.content_revision_media
FOR EACH ROW EXECUTE FUNCTION ops.guard_content_revision_media();
REVOKE ALL ON FUNCTION ops.guard_content_revision_media() FROM PUBLIC;

CREATE FUNCTION ops.expire_content_revisions(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'Invalid expiration batch' USING ERRCODE='22023';
  END IF;
  WITH due AS (
    SELECT id FROM ops.content_revisions
    WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM ops.content_revisions r USING due WHERE r.id=due.id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

-- Account lifecycle retains a tombstone, so an ON DELETE FK alone cannot erase undo material.
CREATE FUNCTION ops.erase_deleted_content_revisions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM ops.content_revisions WHERE account_id=NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER erase_deleted_content_revisions AFTER UPDATE OF status ON public.creator_accounts
FOR EACH ROW WHEN (NEW.status='deleted' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION ops.erase_deleted_content_revisions();

REVOKE ALL ON ops.content_revisions,ops.content_revision_media FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.expire_content_revisions(integer),ops.erase_deleted_content_revisions() FROM PUBLIC;

-- Runtime media cleanup gets a boolean for an exact account and media ID.
CREATE FUNCTION public.explorers_media_has_revision_hold(p_account uuid,p_media uuid)
RETURNS boolean LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM ops.content_revision_media m JOIN ops.content_revisions r ON r.id=m.revision_id
    WHERE m.account_id=p_account AND m.media_id=p_media AND r.expires_at>statement_timestamp()
  );
$$;
REVOKE ALL ON FUNCTION public.explorers_media_has_revision_hold(uuid,uuid) FROM PUBLIC;
