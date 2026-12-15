-- The private snapshot belongs to exactly one draft revision. No entity,
-- account or published collection is created when content is prepared.
CREATE TABLE ops.seed_content (
  client_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  revision integer NOT NULL,
  document jsonb NOT NULL CHECK (
    jsonb_typeof(document)='object' AND document ?& ARRAY['lists','guides']
    AND document - ARRAY['lists','guides']='{}'::jsonb
    AND jsonb_typeof(document->'lists')='array'
    AND jsonb_typeof(document->'guides')='array'
    AND octet_length(document::text)<=2097152),
  PRIMARY KEY(client_id,draft_id,revision),
  FOREIGN KEY(client_id,draft_id,revision) REFERENCES ops.seed_editions
);
CREATE TRIGGER seed_content_immutable BEFORE UPDATE OR DELETE ON ops.seed_content
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
REVOKE ALL ON ops.seed_content FROM PUBLIC;
