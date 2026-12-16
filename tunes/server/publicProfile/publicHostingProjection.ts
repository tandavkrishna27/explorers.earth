import type {Pool} from "pg";

/** Only date-level facts and public copy belong in the anonymous projection. */
const hostedDate = [
    "SELECT p.target_id AS \"targetId\",coalesce(s.details->>'title',o.overrides->>'title') title,",
    "o.overrides->>'summary' summary,jsonb_build_object('handle',a.handle,'displayName',a.display_name) host,",
    "((coalesce(s.details,r.details)->'start') - 'date' - 'time') start,",
    "CASE WHEN p.status='active' AND NOT p.admissions_paused AND p.cutoff_at>clock_timestamp()",
    "AND (p.capacity IS NULL OR p.capacity>(SELECT count(*) FROM participations x WHERE x.target_id=p.target_id AND x.state='confirmed'))",
    "THEN CASE p.mode WHEN 'instant' THEN 'join' WHEN 'request' THEN 'request' END END AS \"publicAction\",",
    "p.status='cancelled' cancelled,f.schedule_revision::int AS \"scheduleRevision\"",
    "FROM public.participation_targets p",
    "LEFT JOIN public.experience_sessions s ON s.id=p.session_id",
    "JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id)",
    "JOIN public.experience_offerings o ON o.id=r.offering_id",
    "JOIN public.creator_accounts a ON a.id=o.account_id",
    "CROSS JOIN LATERAL public.phase1_seat_facts(p.target_id) f",
    "WHERE f.eligible AND f.published AND f.audience='public'",
].join(" ");

export async function readHosted(db:Pick<Pool,"query">,targetId:string){
  const {rows:[row]}=await db.query(hostedDate+" AND p.target_id=$1",[targetId]);
  return row??null;
}

export async function readExploreHostedDates(db:Pick<Pool,"query">,targetId:string){
  const {rows}=await db.query(
    'SELECT dates."targetId",dates.title,dates.host,dates.start FROM ('+hostedDate+
    " AND (o.target_id=$1 OR EXISTS(SELECT FROM public.subject_entities ct WHERE ct.target_id=$1 AND ct.offering_id IS NULL AND ct.entity_id=o.entity_id))"+
    " AND p.status='active' AND coalesce(s.starts_at,r.starts_at)>clock_timestamp()"+
    " ORDER BY coalesce(s.starts_at,r.starts_at),p.target_id LIMIT 24) dates",
    [targetId],
  );
  return rows;
}

type TripHostedDateRow=Omit<import("../../shared/phase1/trips").TripHostedDate,"startsAt"|"endsAt"> &
  {startsAt:Date;endsAt:Date};

export async function readTripHostedDates(db:Pick<Pool,"query">,targetIds:string[]){
  if(!targetIds.length)return [];
  const {rows}=await db.query<TripHostedDateRow>([
    'SELECT p.target_id AS "targetId",',
    "coalesce(s.details->>'title',o.overrides->>'title') AS title,a.handle,",
    'coalesce(s.starts_at,r.starts_at) AS "startsAt",coalesce(s.ends_at,r.ends_at) AS "endsAt"',
    "FROM public.participation_targets p",
    "LEFT JOIN public.experience_sessions s ON s.id=p.session_id",
    "JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id)",
    "JOIN public.experience_offerings o ON o.id=r.offering_id",
    "JOIN public.creator_accounts a ON a.id=o.account_id",
    "CROSS JOIN LATERAL public.phase1_seat_facts(p.target_id) f",
    "WHERE p.target_id=ANY($1::uuid[])",
    "AND p.status='active' AND f.eligible AND f.published AND f.audience='public'",
    "ORDER BY p.target_id",
  ].join(" "),[targetIds]);
  return rows.map(row=>({...row,startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString()}));
}
