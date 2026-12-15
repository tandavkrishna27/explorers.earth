-- Separate from application_command_receipts, which remains the legacy account protocol.
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.command_receipts (
  user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (length(operation) BETWEEN 1 AND 100 AND operation = btrim(operation)),
  scope_id uuid NOT NULL,
  request_id uuid NOT NULL,
  action_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
  result_ref uuid,
  revision bigint,
  expires_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '720 hours'),
  status text NOT NULL DEFAULT 'pending',
  PRIMARY KEY (user_id,operation,scope_id,request_id),
  CHECK ((status = 'complete' AND result_ref IS NOT NULL AND revision IS NOT NULL AND revision >= 0)
      OR (status IN ('pending','retired') AND result_ref IS NULL AND revision IS NULL))
);
CREATE INDEX command_receipts_expiry ON public.command_receipts(expires_at,action_id)
  WHERE status <> 'retired';

-- Only the server can reserve pending commands. The expiry window is server controlled.
CREATE FUNCTION public.guard_phase1_command_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'pending'
      OR NEW.expires_at IS DISTINCT FROM statement_timestamp() + interval '720 hours' THEN
    RAISE EXCEPTION 'Invalid command reservation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER command_receipts_pending BEFORE INSERT ON public.command_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_phase1_command_insert();

-- No direct UPDATE grant. Only the transaction which reserved the action can complete it.
CREATE FUNCTION public.complete_phase1_command(p_action uuid,p_result uuid,p_revision bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.command_receipts SET status='complete',result_ref=p_result,revision=p_revision
    WHERE action_id=p_action AND status='pending' AND expires_at>clock_timestamp()
      AND xmin=pg_current_xact_id()::xid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid command transition' USING ERRCODE='23514';
  END IF;
END $$;

-- Owner-operated maintenance only. Keep a fixed-size replay marker until the login
-- is erased. The expiry of a response alone can never authorize another mutation.
CREATE FUNCTION public.retire_phase1_commands(p_limit integer) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE total integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid retirement batch' USING ERRCODE='22023';
  END IF;
  WITH due AS (
    SELECT action_id FROM public.command_receipts
      WHERE status <> 'retired' AND expires_at <= statement_timestamp()
      ORDER BY expires_at,action_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.command_receipts AS receipt SET status='retired',result_ref=NULL,revision=NULL
    FROM due WHERE receipt.action_id=due.action_id;
  GET DIAGNOSTICS total = ROW_COUNT;
  RETURN total;
END $$;

REVOKE ALL ON public.command_receipts FROM PUBLIC, music_runtime;
GRANT SELECT, INSERT ON public.command_receipts TO music_runtime;
REVOKE ALL ON FUNCTION public.guard_phase1_command_insert(), public.retire_phase1_commands(integer),
  public.complete_phase1_command(uuid,uuid,bigint) FROM PUBLIC, music_runtime;
GRANT EXECUTE ON FUNCTION public.complete_phase1_command(uuid,uuid,bigint) TO music_runtime;
