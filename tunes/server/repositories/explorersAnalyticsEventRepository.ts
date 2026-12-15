import type { Pool, PoolClient } from 'pg';
import { z } from 'zod/v3';
import type { AnalyticsQuery } from '../../shared/explorersContract';
import type { AnalyticsAggregateRow } from '../application/analytics';
import { listSlugPredicate } from '../application/collectionSlug';
import { AuthorizationError } from '../application/authorization';
import { IdempotencyConflictError, type ExplorersAnalyticsInput } from '../services/explorers-analytics-service';
export interface AnalyticsRequestContext {
    requestId: string;
    resolveCountry?: () => string | null;
}
const unavailable = () => new AuthorizationError(404, 'NOT_FOUND', 'Analytics target is unavailable');
const categoryByPage: Record<string, string> = { 'public-home': 'places', 'recommendation-detail': 'places', 'public-movies': 'movies', 'public-books': 'books', 'public-games': 'games', 'public-apps': 'apps', 'public-products': 'products', 'public-people': 'people', 'public-guides': 'guides' };
const uuid = z.string().uuid();
export interface OwnerAnalyticsRecord {
    Account_Id: string;
    Location_Id: string | null;
    Recommendation_Id: string | null;
    Stats: Array<{ type: string; timestamp: string; page: string; element?: string; canonicalPath: string; country: string | null;
        referrerOrigin?: string; utmParams?: Record<string, string>; metadata?: Record<string, unknown> }>;
}
export class ExplorersAnalyticsEventRepository {
    constructor(private readonly pool: Pool) { }
    private async target(db: PoolClient, input: ExplorersAnalyticsInput, context: AnalyticsRequestContext): Promise<string | null> {
        if (!uuid.safeParse(input.accountId).success)
            throw unavailable();
        // The public Music page was removed (P3-4/P3-5); its page value is still in the
        // contract until the music category is retired, so refuse it explicitly rather
        // than record an event with no category.
        if (input.event.page === 'public-music')
            throw unavailable();
        // A guide is a Guides collection, so guide events target it by locationId like
        // any other list; the shared category and collection checks below apply.
        const category = categoryByPage[input.event.page] ?? null;
        const account = (await db.query(`SELECT id,handle_key,public_profile,onboarding_status,status FROM creator_accounts WHERE id=$1 FOR SHARE`, [input.accountId])).rows[0];
        if (!account || account.status !== 'active' || account.onboarding_status !== 'complete')
            throw unavailable();
        const path = input.event.canonicalPath.split('/').filter(Boolean).map(decodeURIComponent);
        const segments = path.map(v => v.toLowerCase());
        if (!account.public_profile || segments[0] !== account.handle_key)
            throw unavailable();
        if (category) {
            const settings = (await db.query('SELECT is_public FROM account_category_settings WHERE account_id=$1 AND category=$2 FOR SHARE', [input.accountId, category])).rows[0];
            if (!settings?.is_public)
                throw unavailable();
        }
        if (!category && (input.locationId || input.recommendationId))
            throw unavailable();
        // A page view may arrive before the client has loaded the list UUID.
        // Resolve the URL (including an old printed slug) independently of the
        // clicked target. Facets and the global Places map are category reads.
        // PlaceMapView also accepts the original, case-sensitive list title.
        const legacyMap = segments.length === 4 && category === 'places' && segments[3] === 'placesmap';
        const listPath = legacyMap || (segments.length === 3 && !(category === 'places' && segments[2] === 'map'))
            || (segments.length === 4 && category === 'places' && segments[3] === 'map');
        let pathCollection: string | null = null;
        if (listPath) {
            const match = await db.query<{id:string}>(`SELECT c.id FROM collections c
                WHERE c.account_id=$1 AND c.category=$2 AND c.archived_at IS NULL
                  AND (${listSlugPredicate('c','$3')} OR c.title=$4)
                ORDER BY c.id LIMIT 2 FOR SHARE OF c`, [input.accountId, category, segments[2], legacyMap ? path[2] : null]);
            if (match.rows.length !== 1) throw unavailable();
            pathCollection = match.rows[0].id;
        }
        if (input.locationId) {
            if (!uuid.safeParse(input.locationId).success)
                throw unavailable();
            const rows = await db.query(`SELECT id FROM collections WHERE id=$1 AND account_id=$2 AND category=$3 AND visibility='public' AND publication_state='published' AND archived_at IS NULL FOR SHARE`, [input.locationId, input.accountId, category]);
            if (!rows.rows.length)
                throw unavailable();
        }
        if (input.recommendationId) {
            if (!uuid.safeParse(input.recommendationId).success)
                throw unavailable();
            if (!(await db.query(`SELECT id FROM recommendations WHERE id=$1 AND account_id=$2 AND category=$3 AND publication_state='published' AND archived_at IS NULL FOR SHARE`, [input.recommendationId, input.accountId, category])).rows.length)
                throw unavailable();
            const eligible = await db.query(`SELECT ci.collection_id FROM collection_items ci JOIN collections c ON c.id=ci.collection_id AND c.account_id=ci.account_id AND c.category=ci.category WHERE ci.recommendation_id=$1 AND ci.account_id=$2 AND ci.category=$3 AND ($4::uuid IS NULL OR ci.collection_id=$4) AND c.visibility='public' AND c.publication_state='published' AND c.archived_at IS NULL ORDER BY c.id FOR SHARE OF c,ci`, [input.recommendationId, input.accountId, category, input.locationId ?? pathCollection]);
            if (!eligible.rows.length)
                throw unavailable();
        }
        // Keep locks on canonical rows. The read-only views supply visibility
        // after lock acquisition, including a hold that committed while waiting
        // on the account. A hidden retry must not disclose or change its receipt.
        const visible = await db.query(`SELECT 1 FROM public.guest_creator_accounts a
            WHERE a.id=$1
              AND ($2::uuid IS NULL OR EXISTS (
                SELECT 1 FROM public.guest_collections c
                WHERE c.id=$2 AND c.account_id=a.id AND c.category=$4))
              AND ($5::uuid IS NULL OR EXISTS (
                SELECT 1 FROM public.guest_collections c
                WHERE c.id=$5 AND c.account_id=a.id AND c.category=$4))
              AND ($3::uuid IS NULL OR EXISTS (
                SELECT 1 FROM public.guest_recommendations r
                WHERE r.id=$3 AND r.account_id=a.id AND r.category=$4))`,
            [input.accountId, input.locationId ?? null, input.recommendationId ?? null, category, pathCollection]);
        if (!visible.rows.length)
            throw unavailable();
        return category;
    }
    async record(input: ExplorersAnalyticsInput, hash: Buffer, context: AnalyticsRequestContext) {
        const db = await this.pool.connect();
        try {
            await db.query('BEGIN');
            await db.query("SET LOCAL statement_timeout='2000ms'");
            // Public pages never see the account UUID (SEC-03), so an anonymous event names its
            // creator by public handle; resolve it here and record against the internal id.
            if (!uuid.safeParse(input.accountId).success) {
                const owner = (await db.query('SELECT id FROM creator_accounts WHERE handle_key=lower($1)', [input.accountId])).rows[0];
                if (!owner)
                    throw unavailable();
                input = { ...input, accountId: owner.id };
            }
            // Serialize before any target row locks, matching retention/purge account-first order.
            await db.query('SELECT id FROM creator_accounts WHERE id=$1 FOR SHARE', [input.accountId]);
            await db.query('SELECT pg_advisory_xact_lock(44036,hashtext($1))', [`${input.accountId}:${input.eventId}`]);
            const category = await this.target(db, input, context);
            const prior = (await db.query('SELECT input_hash,event_id,retired_at FROM analytics_event_receipts WHERE account_id=$1 AND client_event_id=$2', [input.accountId, input.eventId])).rows[0];
            if (prior) {
                if (!Buffer.from(prior.input_hash).equals(hash))
                    throw new IdempotencyConflictError();
                await db.query('COMMIT');
                return { status: 'duplicate' as const, ...(prior.event_id ? { eventId: prior.event_id } : { retired: true as const }) };
            }
            const now = (await db.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
            const occurred = new Date(input.event.timestamp);
            if (occurred.getTime() < now.getTime() - 366 * 86400000 || occurred.getTime() > now.getTime() + 300000)
                throw new AuthorizationError(422, 'INVALID_INPUT', 'Analytics timestamp is outside supported bounds');
            const resolved = context.resolveCountry?.(), country = typeof resolved === 'string' && /^[a-z]{2}$/i.test(resolved) ? resolved.toUpperCase() : null;
            const row = (await db.query(`INSERT INTO analytics_events(account_id,client_event_id,event_type,page,category,collection_id,recommendation_id,occurred_at,received_at,canonical_path,element,referrer_origin,utm,metadata,country_code,consent_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, [input.accountId, input.eventId, input.event.type, input.event.page, category, input.locationId ?? null, input.recommendationId ?? null, occurred, now, input.event.canonicalPath, input.event.element ?? null, input.event.referrerOrigin ?? null, JSON.stringify(input.event.utmParams ?? {}), JSON.stringify(input.event.metadata ?? {}), country, input.basis === 'anonymous-v1' ? 'explorers-anonymous-v1' : 'explorers-analytics-v1'])).rows[0];
            await db.query('INSERT INTO analytics_event_receipts(account_id,client_event_id,input_hash,event_id,accepted_at) VALUES($1,$2,$3,$4,$5)', [input.accountId, input.eventId, hash, row.id, now]);
            await db.query('COMMIT');
            return { status: 'accepted' as const, eventId: row.id };
        }
        catch (error) {
            await db.query('ROLLBACK');
            if ((error as {
                code?: string;
            }).code === '57014')
                throw new AuthorizationError(503, 'INVALID_INPUT', 'Analytics service is unavailable');
            throw error;
        }
        finally {
            db.release();
        }
    }
    async aggregate(db: PoolClient, accountId: string, input: AnalyticsQuery): Promise<AnalyticsAggregateRow[]> {
        // Aggregate in PostgreSQL; raw payloads never cross the repository boundary.
        const result = await db.query(`WITH eligible AS MATERIALIZED (SELECT event_type,occurred_at,page,category,country_code,element,metadata,utm,referrer_origin,collection_id,recommendation_id FROM analytics_events WHERE account_id=$1 AND occurred_at >= $2 AND occurred_at < $3 AND occurred_at >= clock_timestamp()-interval '366 days' AND ($4::text IS NULL OR category=$4) AND ($5::uuid IS NULL OR collection_id=$5) AND ($6::uuid IS NULL OR recommendation_id=$6)), dimensions AS (SELECT e.event_type,d.dimension,d.key FROM eligible e CROSS JOIN LATERAL (VALUES ('total','total'),('daily',to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD')),('page',e.page),('category',e.category),('country',e.country_code),('trafficSource',CASE WHEN e.utm->>'utm_source' IS NOT NULL THEN e.utm->>'utm_source' WHEN e.referrer_origin IS NOT NULL THEN regexp_replace(lower(e.referrer_origin),'^[^:]+://(www[.])?([^/:]+).*$','\\2') ELSE 'direct' END),('element',e.element),('platform',e.metadata->>'platform'),('collection',e.collection_id::text),('recommendation',e.recommendation_id::text)) d(dimension,key)) , grouped AS (SELECT dimension,coalesce(key,'unknown') AS key,count(*) FILTER(WHERE event_type='view') AS views,count(*) FILTER(WHERE event_type='click') AS clicks,count(*) FILTER(WHERE event_type='interaction') AS interactions FROM dimensions GROUP BY dimension,coalesce(key,'unknown')), ranked AS (SELECT *,row_number() OVER(PARTITION BY dimension ORDER BY views+clicks+interactions DESC,key COLLATE "C") AS position FROM grouped) SELECT dimension,key,views,clicks,interactions FROM ranked WHERE dimension IN ('total','daily') OR position<=100 UNION ALL SELECT dimension||':other','other',sum(views)::bigint,sum(clicks)::bigint,sum(interactions)::bigint FROM ranked WHERE dimension NOT IN ('total','daily') AND position>100 GROUP BY dimension`, [accountId, input.from, input.to, input.category ?? null, input.collectionId ?? null, input.recommendationId ?? null]);
        return result.rows;
    }
    /**
     * The owner dashboard's event read (P5-1): the owner's own events in [from, to], in the
     * record shape the dashboard has always aggregated client-side - one record per
     * (collection, recommendation) target with its Stats. This is the one deliberate raw
     * read, and it is scoped to the authorised owner's own account; summaries stay
     * aggregate-only. Bounded: newest first, at most `limit` events.
     */
    async ownerEvents(db: PoolClient, accountId: string, from: string, to: string, limit: number): Promise<{ records: OwnerAnalyticsRecord[]; truncated: boolean }> {
        const rows = (await db.query(`SELECT event_type,occurred_at,page,element,canonical_path,country_code,referrer_origin,utm,metadata,collection_id,recommendation_id
            FROM analytics_events WHERE account_id=$1 AND occurred_at BETWEEN $2 AND $3 ORDER BY occurred_at DESC,id DESC LIMIT $4`, [accountId, from, to, limit + 1])).rows;
        const truncated = rows.length > limit, records = new Map<string, OwnerAnalyticsRecord>();
        for (const row of rows.slice(0, limit).reverse()) {
            const key = `${row.collection_id ?? ''}:${row.recommendation_id ?? ''}`;
            let record = records.get(key);
            if (!record)
                records.set(key, record = { Account_Id: accountId, Location_Id: row.collection_id, Recommendation_Id: row.recommendation_id, Stats: [] });
            record.Stats.push({ type: row.event_type, timestamp: new Date(row.occurred_at).toISOString(), page: row.page,
                ...(row.element ? { element: row.element } : {}), canonicalPath: row.canonical_path, country: row.country_code,
                ...(row.referrer_origin ? { referrerOrigin: row.referrer_origin } : {}),
                ...(Object.keys(row.utm ?? {}).length ? { utmParams: row.utm } : {}),
                ...(Object.keys(row.metadata ?? {}).length ? { metadata: row.metadata } : {}) });
        }
        return { records: [...records.values()], truncated };
    }
}
