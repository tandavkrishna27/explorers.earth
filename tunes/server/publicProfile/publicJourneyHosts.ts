import {publicProfileGate} from "./publicProfilePolicy";

/** Arguments are fixed SQL expressions from an authorized Guide or Trip read. */
export function publicJourneyHostsSql(ownerId:string,subjectId:string){
  return `(
    SELECT coalesce(jsonb_agg(jsonb_build_object('handle',a.handle,
      'displayName',coalesce(nullif(btrim(a.display_name),''),a.handle),
      'avatarMediaId',m.id) ORDER BY (a.id=${ownerId}) DESC NULLS LAST,a.handle_key,a.id),'[]'::jsonb)
    FROM (
      SELECT ${ownerId} AS id
      UNION
      SELECT credit.profile_id FROM public.public_credits credit
      WHERE credit.subject_id=${subjectId} AND credit.role='host'
        AND credit.accepted_at<=statement_timestamp() AND credit.revoked_at IS NULL
    ) credited JOIN public.creator_accounts a ON a.id=credited.id
    LEFT JOIN public.profile_media pm ON pm.account_id=a.id AND pm.slot='profile'
    LEFT JOIN public.media_assets m ON m.id=pm.media_id AND m.account_id=a.id AND m.purpose='profile' AND m.status='ready'
    WHERE a.handle IS NOT NULL AND ${publicProfileGate}
  )`;
}
