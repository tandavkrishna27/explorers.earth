-- Only observed public identities are staged. No ownership or sign-in authority.
CREATE TABLE ops.seed_identities (
  client_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  revision integer NOT NULL,
  platform text NOT NULL CHECK(platform IN ('instagram','tiktok')),
  handle text NOT NULL CHECK(handle=lower(handle) AND length(handle) BETWEEN 1 AND 64),
  profile_url text NOT NULL CHECK(profile_url=CASE platform
    WHEN 'instagram' THEN 'https://www.instagram.com/'||handle||'/'
    ELSE 'https://www.tiktok.com/@'||handle END),
  provider_id text CHECK(length(provider_id) BETWEEN 1 AND 256),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  input_digest bytea NOT NULL CHECK(octet_length(input_digest)=32),
  PRIMARY KEY (client_id,draft_id,revision),
  FOREIGN KEY (client_id,draft_id,revision) REFERENCES ops.seed_editions
);
CREATE INDEX seed_identity_handle ON ops.seed_identities(platform,handle);
CREATE INDEX seed_identity_provider ON ops.seed_identities(platform,provider_id) WHERE provider_id IS NOT NULL;
CREATE TRIGGER seed_identity_immutable BEFORE UPDATE OR DELETE ON ops.seed_identities
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
REVOKE ALL ON ops.seed_identities FROM PUBLIC;

-- A declined submission creates no draft or account. Keep a private decision
-- receipt for retries without copying names, raw URLs or suppressed profiles.
CREATE TABLE ops.seed_match_conflicts (
  client_id uuid NOT NULL REFERENCES ops.seed_clients,
  request_key uuid NOT NULL,
  run_id uuid NOT NULL,
  input_digest bytea NOT NULL CHECK(octet_length(input_digest)=32),
  outcome text NOT NULL CHECK(outcome IN ('existing','review','blocked')),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(client_id,request_key)
);
CREATE TRIGGER seed_match_immutable BEFORE UPDATE OR DELETE ON ops.seed_match_conflicts
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
REVOKE ALL ON ops.seed_match_conflicts FROM PUBLIC;
