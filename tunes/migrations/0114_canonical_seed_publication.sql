-- Durable seed-to-account mapping. Existing rehearsal-only rows remain unmapped.
ALTER TABLE ops.seed_publications
  ADD COLUMN account_id uuid UNIQUE REFERENCES public.creator_accounts(id),
  ADD COLUMN published_account_version bigint,
  ADD COLUMN canonical_materialized boolean NOT NULL DEFAULT false,
  ADD COLUMN canonical_content_state jsonb,
  ADD CONSTRAINT seed_publication_account_version_pair
    CHECK ((account_id IS NULL AND published_account_version IS NULL) OR
           (account_id IS NOT NULL AND published_account_version IS NOT NULL
            AND published_account_version BETWEEN 1 AND 9007199254740991)),
  ADD CONSTRAINT seed_publication_canonical_content_state
    CHECK ((NOT canonical_materialized AND canonical_content_state IS NULL) OR
           (canonical_materialized AND account_id IS NOT NULL AND canonical_content_state IS NOT NULL
            AND jsonb_typeof(canonical_content_state)='array'));

-- No runtime grant. The mapping and baseline are operational data, not guest data.
REVOKE ALL ON ops.seed_publications FROM PUBLIC,music_runtime;
