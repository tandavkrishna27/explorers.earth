-- Test-only review and publication rehearsal. No new login, grants or guest tables.
ALTER TABLE ops.seed_clients
  ADD COLUMN scopes text[] NOT NULL DEFAULT '{}' CHECK(scopes <@ ARRAY['seed:read','seed:write','seed:submit']),
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN credential_digest text UNIQUE CHECK(credential_digest ~ '^[0-9a-f]{64}$');
CREATE TABLE ops.seed_settings(
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  paused boolean NOT NULL DEFAULT true,
  thresholds jsonb NOT NULL DEFAULT '{"people":2,"places":3,"apps":3,"products":3}'
);
INSERT INTO ops.seed_settings DEFAULT VALUES;
CREATE TABLE ops.seed_commands(
  principal uuid NOT NULL, request_key uuid NOT NULL, operation text NOT NULL,
  digest text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(principal,request_key)
);
CREATE TRIGGER seed_commands_immutable BEFORE UPDATE OR DELETE ON ops.seed_commands
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
CREATE TABLE ops.seed_audit(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), principal uuid, operation text NOT NULL,
  outcome text NOT NULL, draft_id uuid, revision integer, reason text, run_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX seed_audit_client ON ops.seed_audit(principal,occurred_at DESC);
CREATE TRIGGER seed_audit_immutable BEFORE UPDATE OR DELETE ON ops.seed_audit
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
CREATE TABLE ops.seed_publications(
  draft_id uuid PRIMARY KEY, client_id uuid NOT NULL, revision integer NOT NULL,
  username text NOT NULL UNIQUE, publication_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  claimed_at timestamptz, withdrawn_at timestamptz,
  FOREIGN KEY(client_id,draft_id,revision) REFERENCES ops.seed_editions
);
REVOKE ALL ON ops.seed_settings,ops.seed_commands,ops.seed_audit,ops.seed_publications FROM PUBLIC;
-- Derived, private suggestions. Dismissal survives changes to public visibility.
CREATE TABLE ops.seed_opportunities (
  category text NOT NULL CHECK (category IN ('people','places','apps','products')),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 2200),
  account_count integer NOT NULL CHECK (account_count >= 0),
  status text NOT NULL CHECK (status IN ('research','manual_review','account_review','paused','dismissed')),
  evidence jsonb NOT NULL CHECK (jsonb_array_length(evidence) = account_count),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (category,subject)
);

CREATE TABLE ops.seed_location_links (
  provider text GENERATED ALWAYS AS ('google_places'::text) STORED,
  external_kind text GENERATED ALWAYS AS ('place'::text) STORED,
  place_id text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
  branch_label text NOT NULL CHECK (length(btrim(branch_label)) BETWEEN 1 AND 200),
  address text NOT NULL CHECK (length(btrim(address)) BETWEEN 1 AND 500),
  maps_url text NOT NULL CHECK (maps_url ~ '^https://' AND length(maps_url)<=2048),
  is_primary boolean NOT NULL,
  operator_reviewed boolean NOT NULL CHECK (operator_reviewed),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(provider,external_kind,place_id) REFERENCES public.entity_identifiers(provider,external_kind,external_id)
);
CREATE UNIQUE INDEX seed_one_primary_location ON ops.seed_location_links(account_id) WHERE is_primary;
REVOKE ALL ON ops.seed_opportunities,ops.seed_location_links FROM PUBLIC;
