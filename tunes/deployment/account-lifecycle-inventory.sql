-- H5/H6 diagnostic only. Run on a restored snapshot inside BEGIN READ ONLY.
-- Counts may overlap. No count authorizes recovery, purge or unblocking.
WITH open_deletes AS (
  SELECT o.id, o.account_id, o.state, a.deletion_requested_at, a.status,
    o.failure_code IS NOT NULL AS prior_error,
    (r.account_id=o.account_id AND r.operation='delete' AND
      o.requested_by_user_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.account_memberships m WHERE m.account_id=o.account_id
          AND m.role='owner' AND m.user_id=o.requested_by_user_id
      )) AS owner_proof,
    EXISTS (SELECT 1 FROM public.account_memberships m
      WHERE m.account_id=o.account_id AND m.role='owner') AS has_login,
    sibling_risk.shared_login,sibling_risk.shared_active_login,sibling_risk.blocked_shared_active_login,
    EXISTS (SELECT 1 FROM public.account_music_identity i WHERE i.account_id=o.account_id) AS music_linked,
    EXISTS (SELECT 1 FROM public.canonical_music_numeric_retirements t
      WHERE t.lifecycle_operation_id=o.id AND t.account_id=o.account_id) AS released,
    EXISTS (SELECT 1 FROM public.media_assets ma WHERE ma.account_id=o.account_id
      AND (ma.deleted_at IS NOT NULL OR ma.status='deleted' OR EXISTS (
        SELECT 1 FROM public.media_objects mo WHERE mo.media_id=ma.id AND mo.deleted_at IS NOT NULL
      ))) AS media_loss_signal
  FROM public.account_lifecycle_operations o
  JOIN public.creator_accounts a ON a.id=o.account_id
  LEFT JOIN public.application_command_receipts r ON r.id=o.receipt_id
  CROSS JOIN LATERAL (
    SELECT count(*)>0 AS shared_login,
      coalesce(bool_or(sibling.status='active'),false) AS shared_active_login,
      coalesce(bool_or(sibling.status='active' AND security.blocked_at IS NOT NULL),false) AS blocked_shared_active_login
    FROM public.account_memberships m
    JOIN public.account_memberships other ON other.user_id=m.user_id AND other.account_id<>m.account_id
    JOIN public.creator_accounts sibling ON sibling.id=other.account_id
    LEFT JOIN public.user_security_state security ON security.user_id=m.user_id
    WHERE m.account_id=o.account_id AND m.role='owner'
  ) sibling_risk
  WHERE o.kind='delete' AND o.state IN ('pending','running','failed')
)
SELECT
  count(*) FILTER (WHERE state='pending')::int AS pending,
  count(*) FILTER (WHERE state='running')::int AS running,
  count(*) FILTER (WHERE state='failed' OR prior_error)::int AS flagged_operations,
  count(*) FILTER (WHERE status<>'pending_deletion' OR deletion_requested_at IS NULL)::int AS inconsistent_state,
  count(*) FILTER (WHERE status='pending_deletion' AND deletion_requested_at > now()-interval '720 hours')::int AS within_grace,
  count(*) FILTER (WHERE status='pending_deletion' AND deletion_requested_at <= now()-interval '720 hours')::int AS due,
  count(*) FILTER (WHERE owner_proof IS NOT TRUE)::int AS missing_owner_proof,
  count(*) FILTER (WHERE has_login)::int AS owner_login_exposed,
  count(*) FILTER (WHERE shared_login)::int AS shared_login,
  count(*) FILTER (WHERE shared_active_login)::int AS shared_active_login,
  count(*) FILTER (WHERE blocked_shared_active_login)::int AS blocked_shared_active_login,
  count(*) FILTER (WHERE music_linked)::int AS music_linked,
  count(*) FILTER (WHERE released)::int AS prior_music_release,
  count(*) FILTER (WHERE media_loss_signal)::int AS deleted_media,
  (SELECT count(*)::int FROM public.creator_accounts a WHERE a.status='pending_deletion'
    AND NOT EXISTS (SELECT 1 FROM open_deletes d WHERE d.account_id=a.id AND d.state IN ('pending','running'))) AS orphaned_pending,
  (SELECT count(*)::int FROM public.creator_accounts WHERE status='suspended') AS suspended_accounts,
  (SELECT count(*)::int FROM public.user_security_state WHERE blocked_at IS NOT NULL) AS blocked_logins
FROM open_deletes;
