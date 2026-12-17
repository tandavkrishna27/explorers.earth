export {exploreOccurrenceCategories as occurrenceCategories} from "../../shared/phase1/explore";

// Explore approval is recorded in the existing source reference by a trusted
// reviewer. Editor saves replace hosted stops with unapproved rows.
export const occurrencePoints = `
  SELECT place.latitude AS latitude, place.longitude AS longitude
  FROM public.place_entity_details place
  WHERE p.category = 'places' AND place.entity_id = p.entity_id
  UNION ALL
  SELECT location.lat, location.lng
  FROM public.experience_entity_details experience
  CROSS JOIN LATERAL (
    SELECT experience.target_id
    WHERE experience.delivery IS DISTINCT FROM 'online'
    UNION ALL
    SELECT offering.target_id
    FROM public.experience_offerings offering
    WHERE offering.entity_id = experience.entity_id
      AND coalesce(offering.overrides->>'delivery', experience.delivery) IS DISTINCT FROM 'online'
      AND EXISTS (
        SELECT FROM public.experience_runs scheduled
        LEFT JOIN public.experience_sessions scheduled_session ON scheduled_session.run_id = scheduled.id
        JOIN public.participation_targets participation
          ON participation.run_id = scheduled.id OR participation.session_id = scheduled_session.id
        JOIN LATERAL public.phase1_seat_facts(participation.target_id) scope
          ON scope.eligible AND scope.published AND scope.audience = 'public'
        WHERE scheduled.offering_id = offering.id AND participation.status = 'active'
      )
  ) parent
  JOIN public.experience_locations location ON location.parent_id = parent.target_id
  WHERE p.category = 'experiences' AND experience.entity_id = p.entity_id AND experience.target_id = p.target_id
    AND experience.approved_at <= statement_timestamp() AND experience.archived_at IS NULL
    AND location.role IN ('venue', 'stop')
    AND location.source_ref ~ '^explore-approved:[^[:space:]]'
    AND location.expires_at > statement_timestamp() AND isfinite(location.expires_at)
    AND location.lat BETWEEN -90 AND 90 AND location.lng BETWEEN -180 AND 180
`;

export function occurrenceInBounds(west: number, south: number, east: number, north: number) {
  return `point.latitude BETWEEN $${south} AND $${north}
    AND (
      CASE WHEN $${west}::numeric <= $${east}::numeric
        THEN point.longitude BETWEEN $${west} AND $${east}
        ELSE point.longitude >= $${west} OR point.longitude <= $${east}
      END
      OR (abs(point.longitude) = 180 AND ($${west} = 180 OR $${east} = -180))
    )`;
}
