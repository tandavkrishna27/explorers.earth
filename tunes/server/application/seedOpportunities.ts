import type { PoolClient } from "pg";
import type { SeedOpportunity } from "../../shared/admin/seedWorkspace";

export type Signal = {
  account: string; handle: string; category: string; entity: string;
  placeId?: string; appUrl?: string; person?: string; match?: string; seeded?: boolean;
  title?: string; branchLabel?: string; matchHandle?: string;
};
type Prior = {
  category: string; subject: string;
  status: "research" | "manual_review" | "account_review" | "paused" | "dismissed";
};
type Suggestion = Prior & {count: number; evidence: string[]};
type SuggestionDetails = Pick<SeedOpportunity, "displayName" | "threshold" | "existingMatches" | "privateMatchCount">;
type Group = {
  item: Prior; accounts: Map<string,string>; matches: Map<string,string|undefined>;
  titles: Set<string>; branches: Set<string>;
};
const defaults: Record<string,number> = {people:2, places:3, apps:3, products:3};

function appIdentity(raw?: string) {
  if (!raw || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  if (url.hostname === "play.google.com") {
    const id = url.searchParams.get("id");
    if (url.pathname === "/store/apps/details" && id && /^[\w.]+$/.test(id)) return "play:" + id;
    return;
  }
  if (url.hostname === "apps.apple.com") {
    const id = url.pathname.match(/\/app\/(?:[^/]+\/)?id(\d+)\/?$/);
    return id && "apple:" + id[1];
  }
  // Preserve meaningful query parameters. Never group by developer or store domain.
  url.hash = "";
  return url.href.length <= 2048 ? url.href : undefined;
}

function subjectOf(s: Signal) {
  switch (s.category) {
    case "places": return s.placeId;
    case "apps": return appIdentity(s.appUrl);
    case "people": return s.person;
    // Products share catalog identity only, never reseller URL or brand.
    case "products": return s.entity;
  }
}

export function aggregateOpportunities(rows: Signal[], thresholds: Record<string,number>, prior: Prior[]) {
  const groups = new Map<string, Group>();
  const groupFor = (item: Prior): Group => ({item,accounts:new Map(),matches:new Map(),titles:new Set(),branches:new Set()});
  for (const item of prior) groups.set(item.category + ":" + item.subject,groupFor(item));
  for (const row of rows) {
    if (row.seeded || !Object.hasOwn(defaults,row.category)) continue;
    const subject = subjectOf(row) || "manual:" + row.entity;
    const key = row.category + ":" + subject;
    const group = groups.get(key) ?? groupFor({category:row.category,subject,status:"research"});
    groups.set(key,group);
    if (row.title) group.titles.add(row.title);
    if (row.branchLabel) group.branches.add(row.branchLabel);
    if (row.match) {
      group.matches.set(row.match,row.matchHandle ?? group.matches.get(row.match));
      group.accounts.delete(row.match);
    }
    if (!group.matches.has(row.account)) group.accounts.set(row.account,"/" + row.handle);
  }
  const result: (Suggestion & SuggestionDetails)[] = [];
  const existing = new Set(prior.map(p => p.category + ":" + p.subject));
  for (const [key,{item,accounts,matches,titles,branches}] of groups) {
    const threshold = thresholds[item.category] ?? defaults[item.category];
    const eligible = Number.isSafeInteger(threshold) && threshold > 0 && accounts.size >= threshold;
    if (!eligible && !existing.has(key)) continue;
    const status = item.status === "dismissed" ? "dismissed" : !eligible ? "paused"
      : item.subject.startsWith("manual:") ? "manual_review" : matches.size ? "account_review" : "research";
    const existingMatches = [...matches.values()].filter((handle): handle is string => !!handle).sort();
    result.push({...item,status,count:accounts.size,evidence:[...accounts.values()].sort(),threshold,
      displayName:[...branches].sort()[0] ?? [...titles].sort()[0] ?? null,
      existingMatches,privateMatchCount:matches.size-existingMatches.length});
  }
  return result;
}

// guest_recommendations already requires a visible collection placement. Guide
// references never multiply the source recommendation. Provenance survives claims.
const signals = `
  WITH people AS (
    SELECT entity_id, 'instagram:' || lower(ltrim(btrim(username_handle),'@')) AS identity
    FROM public.person_entity_details WHERE primary_platform='instagram'
      AND ltrim(btrim(username_handle),'@') ~ '^[a-zA-Z0-9_.]{1,30}$'
  ), social AS (
    SELECT p.account_id, 'instagram:' || regexp_replace(
      split_part(split_part(lower(btrim(link->>'url')),'?',1),'#',1),
      '^https?://(www[.])?instagram[.]com/|^@|/+$','','g') AS identity
    FROM public.account_presentation p CROSS JOIN LATERAL jsonb_array_elements(p.social_links) link
    WHERE lower(link->>'platform')='instagram' OR lower(link->>'url') ~ '^https?://(www[.])?instagram[.]com/'
  )
  SELECT DISTINCT r.account_id AS account,a.handle,r.category,r.entity_id AS entity,e.title,
    i.external_id AS "placeId", app.app_url AS "appUrl", p.identity AS person,
    l.branch_label AS "branchLabel",coalesce(l.account_id,s.account_id) AS match,m.handle AS "matchHandle"
  FROM public.guest_recommendations r JOIN public.guest_creator_accounts a ON a.id=r.account_id
  JOIN public.entities e ON e.id=r.entity_id
  LEFT JOIN public.entity_identifiers i ON i.entity_id=r.entity_id AND i.provider='google_places' AND i.external_kind='place'
  LEFT JOIN ops.seed_location_links l ON l.place_id=i.external_id
  LEFT JOIN public.app_entity_details app ON app.entity_id=r.entity_id
  LEFT JOIN people p ON p.entity_id=r.entity_id
  LEFT JOIN social s ON s.identity=p.identity
  LEFT JOIN public.guest_creator_accounts m ON m.id=coalesce(l.account_id,s.account_id)
  WHERE r.category IN ('people','places','apps','products')
    AND NOT EXISTS (SELECT FROM ops.profile_provenance x WHERE x.account_id=a.id)
`;

// Call inside the harness transaction. Serialize refreshes and disposition changes.
async function recompute(db: PoolClient, thresholds: Record<string,number>) {
  await db.query("LOCK TABLE ops.seed_opportunities IN SHARE ROW EXCLUSIVE MODE");
  const prior = await db.query<Prior>("SELECT category,subject,status FROM ops.seed_opportunities");
  const current = await db.query<Signal>(signals);
  const items = aggregateOpportunities(current.rows,thresholds,prior.rows);
  const previous = new Map(prior.rows.map(p => [p.category + ":" + p.subject,p.status]));
  const totals = {created:0,updated:0,paused:0};
  for (const item of items) {
    const old = previous.get(item.category + ":" + item.subject);
    if (!old) totals.created++;
    else if (old !== "paused" && item.status === "paused") totals.paused++;
    else totals.updated++;
  }
  const {rows} = await db.query<Suggestion & {updatedAt:string}>(`
    INSERT INTO ops.seed_opportunities(category,subject,account_count,status,evidence)
    SELECT category,subject,count,status,evidence FROM jsonb_to_recordset($1::jsonb)
      AS t(category text,subject text,count integer,status text,evidence jsonb)
    ON CONFLICT (category,subject) DO UPDATE SET account_count=excluded.account_count,
      status=excluded.status,evidence=excluded.evidence,updated_at=clock_timestamp()
    RETURNING category,subject,account_count AS count,status,evidence,
      to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt"`,
    [JSON.stringify(items)]);
  return {totals,rows,items};
}

export async function refreshOpportunities(db: PoolClient, thresholds: Record<string,number>) {
  return (await recompute(db,thresholds)).totals;
}

export async function listSeedOpportunities(db: PoolClient, thresholds: Record<string,number>) {
  return (await recompute(db,thresholds)).rows.filter(r => r.status !== "paused" && r.status !== "dismissed");
}

// Founder-only display metadata stays outside the existing agent response.
export async function listSeedSuggestions(db: PoolClient, thresholds: Record<string,number>): Promise<SeedOpportunity[]> {
  const { rows,items } = await recompute(db,thresholds);
  const details = new Map(items.map(item => [item.category + ":" + item.subject,item]));
  return rows.flatMap(row => {
    if (row.status === "paused" || row.status === "dismissed") return [];
    const item = details.get(row.category + ":" + row.subject);
    if (!item) return [];
    const { displayName, threshold, existingMatches, privateMatchCount } = item;
    return [{...row,status:row.status,displayName,threshold,existingMatches,privateMatchCount}];
  });
}

export async function dismissSeedOpportunity(db: PoolClient, category:string, subject:string) {
  const result = await db.query(`UPDATE ops.seed_opportunities SET status='dismissed',updated_at=clock_timestamp()
    WHERE category=$1 AND subject=$2`,[category,subject]);
  return result.rowCount === 1;
}

type Location = {
  placeId:string; accountId:string; label:string; address:string; mapsUrl:string;
  primary:boolean; operatorReviewed:boolean;
};

export async function linkSeedLocation(db: PoolClient, input: Location) {
  if (input.operatorReviewed !== true) throw new Error("Operator review required");
  const url = new URL(input.mapsUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !["maps.google.com","maps.app.goo.gl","www.google.com","google.com"].includes(url.hostname) ||
    (["google.com","www.google.com"].includes(url.hostname) && !/^\/maps(\/|$)/.test(url.pathname))) {
    throw new Error("Expected Google Maps destination");
  }
  const result = await db.query(`
    INSERT INTO ops.seed_location_links(place_id,account_id,branch_label,address,maps_url,is_primary,operator_reviewed)
    SELECT $1,id,$3,$4,$5,$6,true FROM public.creator_accounts
    WHERE id=$2 AND account_type='Business' AND status='active' FOR SHARE
    ON CONFLICT(place_id) DO UPDATE SET branch_label=excluded.branch_label,address=excluded.address,
      maps_url=excluded.maps_url,is_primary=excluded.is_primary,reviewed_at=clock_timestamp()
    WHERE ops.seed_location_links.account_id=excluded.account_id`,
    [input.placeId,input.accountId,input.label,input.address,url.href,input.primary]);
  if (result.rowCount !== 1) throw new Error("Business or operator conflict");
}

export async function unlinkSeedLocation(db: PoolClient, placeId:string, accountId:string) {
  const result = await db.query("DELETE FROM ops.seed_location_links WHERE place_id=$1 AND account_id=$2",[placeId,accountId]);
  return result.rowCount === 1;
}
