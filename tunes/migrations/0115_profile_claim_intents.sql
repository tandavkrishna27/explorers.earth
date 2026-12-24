CREATE TABLE public.profile_claim_intents (
  intent_digest bytea PRIMARY KEY CHECK (octet_length(intent_digest) = 32),
  publication_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  publication_revision bigint NOT NULL CHECK (publication_revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  user_id text REFERENCES public.auth_user(id) ON DELETE CASCADE,
  session_id text REFERENCES public.auth_session(id) ON DELETE CASCADE,
  closed_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK ((user_id IS NULL) = (session_id IS NULL))
);
CREATE INDEX profile_claim_intents_expiry ON public.profile_claim_intents(expires_at);
CREATE INDEX profile_claim_intents_account ON public.profile_claim_intents(account_id);
CREATE INDEX profile_claim_intents_user ON public.profile_claim_intents(user_id,expires_at)
  WHERE closed_at IS NULL AND user_id IS NOT NULL;

REVOKE ALL ON public.profile_claim_intents FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profile_claim_intents TO music_runtime;
