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
GRANT SELECT, INSERT, DELETE ON instagram_oauth_states, instagram_connections TO music_runtime;
GRANT UPDATE (state_digest, issued_at, expires_at, consumed_at) ON instagram_oauth_states TO music_runtime;
GRANT UPDATE (provider_account_id, username, verified_at) ON instagram_connections TO music_runtime;
