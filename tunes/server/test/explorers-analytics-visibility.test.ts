import type { Pool } from 'pg';
import { expect, it } from 'vitest';
import { AnalyticsService } from '../application/analytics';
import type { ExplorersAnalyticsInput } from '../services/explorers-analytics-service';

const accountId='10000000-0000-4000-8000-000000000001';
const now = '2026-12-15T00:00:00.000Z';

// Model an account with every category open and no matching list. Exercise
// the real request schema, transaction, visibility decision and event result.
function record(path:string,page:ExplorersAnalyticsInput['event']['page'],title?:string) {
  const db={
    release(){},
    async query(sql:string,params?:unknown[]) {
      if (/^(BEGIN|COMMIT|ROLLBACK|SET |SELECT pg_advisory)/.test(sql)) return {rows:[]};
      if (sql.includes('collection_slug_redirects')) {
        return {rows:title && params?.[3]===title && sql.includes('c.title=$4') ? [{id:accountId}] : []};
      }
      if (sql.includes('FROM creator_accounts')) return {rows:[{id:accountId,handle_key:'river',status:'active',onboarding_status:'complete',public_profile:true}]};
      if (sql.includes('FROM account_category_settings')) return {rows:[{is_public:true}]};
      if (sql.includes('FROM public.guest_creator_accounts')) return {rows:[{id:accountId}]};
      if (sql.includes('analytics_event_receipts')) return {rows:[]};
      if (sql.startsWith('SELECT clock_timestamp')) return {rows:[{now:new Date(now)}]};
      if (sql.startsWith('INSERT INTO analytics_events')) return {rows:[{id:'event'}]};
      throw Error('Unexpected statement');
    },
  };
  const service=new AnalyticsService({connect:async()=>db} as unknown as Pool);
  return service.recordAnalyticsEvent({
    accountId,consent:true,eventId:'test-event',event:{type:'view',page,canonicalPath:'/river/'+path,timestamp:now},
  },{requestId:'synthetic'});
}

it.each([
  ['books/old-shelf','public-books'],
  ['places/river-bank/map','public-home'],
  ['places/river-bank/placesmap','public-home'],
  ['places/River%20Bank/placesmap','public-home'],
  ['guides/river-walk','public-guides'],
] as const)('refuses an unavailable list URL without an explicit ID on %s',async(path,page)=>{
  await expect(record(path,page)).rejects.toMatchObject({status:404});
});

it('resolves legacy single-list maps that use the case-sensitive list title',async()=>{
  await expect(record('places/River%20Bank/placesmap','public-home','River Bank')).resolves.toMatchObject({status:'accepted'});
  await expect(record('places/River%20Bank/map','public-home','River Bank')).rejects.toMatchObject({status:404});
});

it.each([
  ['books','public-books'],
  ['books/subject/nature','public-books'],
  ['movies/genre/documentary','public-movies'],
  ['people/sector/nature','public-people'],
  ['places/map','public-home'],
] as const)('retains category views that do not name a list on %s',async(path,page)=>{
  await expect(record(path,page)).resolves.toMatchObject({status:'accepted'});
});
