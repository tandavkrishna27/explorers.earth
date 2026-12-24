CREATE TABLE instagram_oauth_states (
  session_id text PRIMARY KEY REFERENCES auth_session(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_user(id) ON DELETE CASCADE,
  state_digest bytea NOT NULL UNIQUE CHECK (octet_length(state_digest) = 32),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '5 minutes'),
  CHECK (consumed_at IS NULL OR (consumed_at >= issued_at AND consumed_at < expires_at))
);
CREATE INDEX instagram_oauth_states_expiry_idx ON instagram_oauth_states(expires_at);
CREATE INDEX instagram_oauth_states_user_idx ON instagram_oauth_states(user_id);

CREATE TABLE instagram_connections (
  user_id text PRIMARY KEY REFERENCES auth_user(id) ON DELETE CASCADE,
  provider_account_id text NOT NULL CHECK (provider_account_id ~ '^[1-9][0-9]{0,30}$'),
  username text NOT NULL CHECK (username ~ '^[a-z0-9_.]{1,30}$'),
  verified_at timestamptz NOT NULL,
  CONSTRAINT instagram_connections_provider_account_unique UNIQUE (provider_account_id)
);

REVOKE ALL ON instagram_oauth_states, instagram_connections FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON instagram_oauth_states, instagram_connections TO music_runtime;

CREATE FUNCTION reject_instagram_owner_key_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Instagram ownership keys are immutable' USING ERRCODE = 'check_violation';
END;
$$;
REVOKE ALL ON FUNCTION reject_instagram_owner_key_change() FROM PUBLIC, music_runtime;

CREATE TRIGGER instagram_oauth_state_owner_key_immutable
  BEFORE UPDATE OF user_id, session_id ON instagram_oauth_states
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.session_id IS DISTINCT FROM OLD.session_id)
  EXECUTE FUNCTION reject_instagram_owner_key_change();

CREATE TRIGGER instagram_connection_owner_key_immutable
  BEFORE UPDATE OF user_id ON instagram_connections
  FOR EACH ROW WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id)
  EXECUTE FUNCTION reject_instagram_owner_key_change();
