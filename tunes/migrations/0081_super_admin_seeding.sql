-- Private staging only. No HTTP or MCP role receives access in SEED1.
CREATE TABLE ops.seed_clients (
  id uuid PRIMARY KEY,
  environment text NOT NULL CHECK (environment='test'),
  write_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz
);

CREATE TABLE ops.seed_runs (
  client_id uuid NOT NULL REFERENCES ops.seed_clients,
  run_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (client_id,run_id)
);

CREATE TABLE ops.seed_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES ops.seed_clients,
  external_key text NOT NULL CHECK (external_key ~ '^[a-zA-Z0-9._:-]{1,160}$'),
  revision integer NOT NULL CHECK (revision>0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','submitted','changes_requested','approved','published','withdrawn','frozen')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (client_id,external_key),
  UNIQUE (client_id,id)
);

CREATE TABLE ops.seed_editions (
  client_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (client_id,draft_id,revision),
  FOREIGN KEY (client_id,draft_id) REFERENCES ops.seed_drafts(client_id,id)
);

ALTER TABLE ops.seed_drafts ADD CONSTRAINT seed_current_edition
  FOREIGN KEY (client_id,id,revision) REFERENCES ops.seed_editions(client_id,draft_id,revision)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE ops.seed_sources (
  client_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  revision integer NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 32),
  field_path text NOT NULL,
  source_url text NOT NULL,
  PRIMARY KEY (client_id,draft_id,revision,ordinal),
  FOREIGN KEY (client_id,draft_id,revision) REFERENCES ops.seed_editions
);

CREATE TABLE ops.seed_receipts (
  client_id uuid NOT NULL,
  request_key uuid NOT NULL,
  run_id uuid NOT NULL,
  request_digest bytea NOT NULL CHECK (octet_length(request_digest)=32),
  draft_id uuid NOT NULL,
  revision integer NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (client_id,request_key),
  UNIQUE (client_id,draft_id,revision),
  FOREIGN KEY (client_id,run_id) REFERENCES ops.seed_runs,
  FOREIGN KEY (client_id,draft_id,revision) REFERENCES ops.seed_editions
);
CREATE INDEX seed_run_items ON ops.seed_receipts(client_id,run_id,saved_at);

CREATE TABLE ops.seed_review_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  revision integer NOT NULL,
  event_type text NOT NULL CHECK (event_type IN
    ('submitted','changes_requested','approved','published','withdrawn','frozen')),
  founder_grant_id uuid REFERENCES ops.admin_grants,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (event_type NOT IN ('approved','published','changes_requested') OR founder_grant_id IS NOT NULL),
  FOREIGN KEY (client_id,draft_id,revision) REFERENCES ops.seed_editions
);

CREATE FUNCTION ops.seed_history_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Seed history is immutable';
END;
$$;
REVOKE ALL ON FUNCTION ops.seed_history_guard() FROM PUBLIC;
CREATE TRIGGER seed_editions_immutable BEFORE UPDATE OR DELETE ON ops.seed_editions
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
CREATE TRIGGER seed_sources_immutable BEFORE UPDATE OR DELETE ON ops.seed_sources
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
CREATE TRIGGER seed_receipts_immutable BEFORE UPDATE OR DELETE ON ops.seed_receipts
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
CREATE TRIGGER seed_reviews_immutable BEFORE UPDATE OR DELETE ON ops.seed_review_events
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();

CREATE FUNCTION ops.save_seed_draft(p_client uuid,p_input jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  invalid constant jsonb := '{"error":"invalid_input"}';
  body jsonb := p_input->'payload';
  k uuid;
  run_key uuid;
  expected integer;
  signature bytea;
  previous ops.seed_receipts%ROWTYPE;
  draft ops.seed_drafts%ROWTYPE;
BEGIN
  -- A client lock serializes creation of absent keys, retries and revocation.
  -- No network I/O happens under the lock. Clients do not block each other.
  PERFORM 1 FROM ops.seed_clients WHERE id=p_client AND environment='test'
    AND write_enabled AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"forbidden"}'; END IF;
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR pg_column_size(p_input)>350000
    OR jsonb_typeof(body) IS DISTINCT FROM 'object' THEN RETURN invalid; END IF;
  IF p_input - ARRAY['requestKey','runId','externalKey','expectedRevision','payload'] <> '{}'
    OR jsonb_typeof(p_input->'externalKey') IS DISTINCT FROM 'string'
    OR p_input->>'externalKey' !~ '^[a-zA-Z0-9._:-]{1,160}$'
    OR jsonb_typeof(p_input->'expectedRevision') IS DISTINCT FROM 'number'
    OR p_input->>'expectedRevision' !~ '^[0-9]{1,10}$'
    OR body - ARRAY['accountType','name','username','bio','sources'] <> '{}'
    OR coalesce(body->>'accountType','') NOT IN ('personal','creator','business')
    OR jsonb_typeof(body->'name') IS DISTINCT FROM 'string'
    OR length(btrim(body->>'name')) NOT BETWEEN 1 AND 120
    OR (body?'username' AND (jsonb_typeof(body->'username') <> 'string' OR length(btrim(body->>'username')) NOT BETWEEN 1 AND 64))
    OR (body?'bio' AND (jsonb_typeof(body->'bio') <> 'string' OR length(btrim(body->>'bio')) NOT BETWEEN 1 AND 2000))
    OR jsonb_typeof(body->'sources') IS DISTINCT FROM 'array' THEN RETURN invalid; END IF;
  IF (p_input->>'expectedRevision')::bigint>2147483646 OR jsonb_array_length(body->'sources') NOT BETWEEN 1 AND 32
    OR EXISTS (SELECT FROM jsonb_array_elements(body->'sources') s WHERE jsonb_typeof(s)<>'object')
    THEN RETURN invalid; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(body->'sources') s WHERE
    s - ARRAY['field','url'] <> '{}' OR jsonb_typeof(s->'field') IS DISTINCT FROM 'string'
    OR jsonb_typeof(s->'url') IS DISTINCT FROM 'string' OR length(s->>'field')>100
    OR s->>'field' !~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$'
    OR length(s->>'url')>2048 OR s->>'url' !~* '^https://[^/?#@[:space:]\\]+([/?#][^[:space:]\\]*)?$')
    THEN RETURN invalid; END IF;
  BEGIN
    k:=(p_input->>'requestKey')::uuid;
    run_key:=(p_input->>'runId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RETURN invalid;
  END;
  IF k IS NULL OR run_key IS NULL THEN RETURN invalid; END IF;
  expected:=(p_input->>'expectedRevision')::integer;
  signature:=sha256(convert_to(p_input::text,'UTF8'));
  SELECT * INTO previous FROM ops.seed_receipts WHERE client_id=p_client AND request_key=k;
  IF FOUND THEN
    IF previous.request_digest<>signature THEN RETURN '{"error":"conflict"}'; END IF;
    RETURN jsonb_build_object('draftId',previous.draft_id,'revision',previous.revision);
  END IF;

  SELECT * INTO draft FROM ops.seed_drafts WHERE client_id=p_client
    AND external_key=p_input->>'externalKey' FOR UPDATE;
  IF draft.status NOT IN ('draft','changes_requested') THEN RETURN '{"error":"conflict"}'; END IF;
  IF coalesce(draft.revision,0)<>expected THEN RETURN '{"error":"stale_record"}'; END IF;
  INSERT INTO ops.seed_runs(client_id,run_id) VALUES(p_client,run_key) ON CONFLICT DO NOTHING;
  IF draft.id IS NULL THEN
    INSERT INTO ops.seed_drafts(client_id,external_key,revision)
      VALUES(p_client,p_input->>'externalKey',1) RETURNING * INTO STRICT draft;
  ELSE
    UPDATE ops.seed_drafts SET revision=expected+1,status='draft',updated_at=clock_timestamp()
      WHERE id=draft.id RETURNING * INTO STRICT draft;
  END IF;
  INSERT INTO ops.seed_editions(client_id,draft_id,revision,payload)
    VALUES(p_client,draft.id,draft.revision,body-'sources');
  INSERT INTO ops.seed_sources(client_id,draft_id,revision,ordinal,field_path,source_url)
    SELECT p_client,draft.id,draft.revision,n,s->>'field',s->>'url'
    FROM jsonb_array_elements(body->'sources') WITH ORDINALITY AS entries(s,n);
  INSERT INTO ops.seed_receipts(client_id,request_key,run_id,request_digest,draft_id,revision)
    VALUES(p_client,k,run_key,signature,draft.id,draft.revision);
  RETURN jsonb_build_object('draftId',draft.id,'revision',draft.revision);
END;
$$;
REVOKE ALL ON FUNCTION ops.save_seed_draft(uuid,jsonb) FROM PUBLIC;
REVOKE ALL ON ops.seed_clients,ops.seed_runs,ops.seed_drafts,ops.seed_editions,
  ops.seed_sources,ops.seed_receipts,ops.seed_review_events FROM PUBLIC;
