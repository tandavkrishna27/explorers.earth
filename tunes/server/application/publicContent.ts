import {handleRuleViolations} from '../../shared/explorersReservedHandles';
import {listSlugPredicate} from './collectionSlug';
import {publicPlaceReadFailure,readPublicPlaceEligibility,PublicPlaceRestartConflict,placePinsReadInteger,publicPlaceSuppressionGate,publicPlaceRowsStillEligible,placePinJoin,placePinBucket,placeSortPosition} from './placePinsRead';
import {readManualGamePresentation} from '../repositories/gameManualRepository';
import {readMovieProviderMedia} from '../repositories/movieMedia';
import {movieDisplayFieldsSchema} from '../../shared/explorersMovieContract';
import {appDisplayFieldsSchema} from '../../shared/explorersAppContract';
import {productDisplayFieldsSchema} from '../../shared/explorersProductContract';
import {personDisplayFieldsSchema} from '../../shared/explorersPersonContract';
import {placeDisplayFieldsSchema} from '../../shared/explorersPlaceContract';
import {readMovieEntity,readMovieContext,readMovieTerms,effectiveMovieDetails} from '../repositories/movieCatalogRepository';
import {readBookCovers} from '../repositories/bookCovers';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod/v3';
import { publicContentRequestSchema, type PublicContentPage, type PublicContentRequest,
  type PublicCollectionSummary, type PublicRecommendationSummary } from '../../shared/explorersPublicContentContract';
import { publicPlacePinsReadSchema,publicRecommendationDetailRequestSchema,publicRecommendationDetailSchema,publicRecommendationSummarySchema } from '../../shared/explorersPublicContentContract';
import { displayOverridesReadSchema,catalogTitleSchema } from '../../shared/explorersContract';
import { normalizeRichNote } from './richNote';
import {publicSearchRequestSchema,publicSearchPageSchema,publicCollectionByIdSchema} from '../../shared/explorersSearchContract';
import {contentIdSchema} from '../../shared/explorersContract';
import {readBookEntity,readBookContext,effectiveBookDetails} from '../repositories/bookCatalogRepository';
import {SearchQuery,SearchFailure,searchError} from './searchQuery';

export class PublicContentFailure extends Error {
  constructor(readonly status:400|409|413) {super(status===400?'Invalid public content request':status===413?'Public detail exceeds the response bound':'Collection changed; restart pagination');}
}
const cursorSchema=z.object({version:z.union([z.literal(1),z.literal(2)]),pinBucket:z.union([z.literal(0),z.literal(1)]).optional(),eligibilityFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),binding:z.string(),account:z.string().uuid(),
  revision:z.string().nullable(),order:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1).safe(),id:z.string().uuid()}).strict().superRefine((v,ctx)=>{if(v.version===2&&(!v.eligibilityFingerprint||v.pinBucket===undefined)||v.version===1&&(v.order>2147483647||v.pinBucket!==undefined||v.eligibilityFingerprint!==undefined))ctx.addIssue({code:'custom',message:'Invalid legacy cursor position'});});
type Cursor=z.infer<typeof cursorSchema>;
const overrideJoin='LEFT JOIN recommendation_display_overrides o ON o.recommendation_id=r.id AND o.account_id=r.account_id';
const titleBytes='octet_length(to_json(e.title)::text)+coalesce(octet_length(o.display_values::text),0)';
const boundedTitle=`CASE WHEN ${titleBytes}<=CASE WHEN r.category IN('books','movies') THEN 1048576 ELSE 8192 END THEN e.title END AS canonical_title,CASE WHEN ${titleBytes}<=CASE WHEN r.category IN('books','movies') THEN 1048576 ELSE 8192 END THEN o.display_values END AS display_values,${titleBytes} AS title_bytes,r.category AS content_category,o.schema_version AS override_schema_version`;
function effectiveTitle(row:any) {
 if(Number(row.title_bytes)>(['books','movies'].includes(row.content_category)?1048576:8192))throw new PublicContentFailure(413);
 if(row.override_schema_version!==null&&row.override_schema_version!==undefined&&row.override_schema_version!==1)throw new PublicContentFailure(400);
 const title=catalogTitleSchema.safeParse(row.canonical_title),overrides=displayOverridesReadSchema.safeParse(row.display_values??{});
 if(!title.success||!overrides.success)throw new PublicContentFailure(400);
 if(row.content_category==='movies'){const {title:_,...fields}=overrides.data;if(!movieDisplayFieldsSchema.safeParse(fields).success)throw new PublicContentFailure(400);}
 else if(row.content_category==='apps'){const {title:_appTitle,...fields}=overrides.data;if(!appDisplayFieldsSchema.safeParse(fields).success)throw new PublicContentFailure(400);}
 else if(row.content_category==='products'){const {title:_productTitle,...fields}=overrides.data;if(!productDisplayFieldsSchema.safeParse(fields).success)throw new PublicContentFailure(400);}
 else if(row.content_category==='people'){const {title:_personTitle,...fields}=overrides.data;if(!personDisplayFieldsSchema.safeParse(fields).success)throw new PublicContentFailure(400);}
 else if(row.content_category==='places'){const {title:_placeTitle,...fields}=overrides.data;if(!placeDisplayFieldsSchema.safeParse(fields).success)throw new PublicContentFailure(400);}
 else if(row.content_category!=='books'&&Object.keys(overrides.data).some(k=>k!=='title'))throw new PublicContentFailure(400);
 return Object.hasOwn(overrides.data,'title')?overrides.data.title:title.data;
}
type GuestScope = { id:string; guest_revision:string; category_revision:string };

async function guestScope(db:PoolClient,handle:string,category:string):Promise<GuestScope|undefined> {
  const {rows:[scope]}=await db.query<GuestScope>(`SELECT a.id,a.guest_revision,coalesce(cs.revision::text,'0') AS category_revision
    FROM public.guest_creator_accounts a
    JOIN account_category_settings s ON s.account_id=a.id AND s.category=$2 AND s.is_public
    LEFT JOIN account_category_content_state cs ON cs.account_id=a.id AND cs.category=s.category
    WHERE a.handle_key=$1`,[handle,category]);
  return scope;
}

function scopeRevision(scope:GuestScope) {
  return `${scope.category_revision}:${scope.guest_revision}`;
}

// Recheck the bounded result (including the lookahead row) against a fresh
// statement snapshot. A recommendation may be valid through a different list,
// so a scoped request must also retain this specific membership and parent.
async function recommendationsStillVisible(db:PoolClient, category:string, account:string|null, collection:string|null, ids:string[]) {
  if(!collection&&!ids.length)return true;
  const {rows:[result]}=await db.query<{visible:boolean}>(`SELECT
    ($3::uuid IS NULL OR EXISTS (
      SELECT 1 FROM public.guest_collections c
      WHERE c.id=$3 AND c.category=$1 AND ($2::uuid IS NULL OR c.account_id=$2)
    )) AND cardinality($4::uuid[]) = (
      SELECT count(*) FROM public.guest_recommendations r
      WHERE r.id=ANY($4) AND r.category=$1 AND ($2::uuid IS NULL OR r.account_id=$2)
        AND ($3 IS NULL OR EXISTS (
          SELECT 1 FROM collection_items ci WHERE ci.collection_id=$3 AND ci.recommendation_id=r.id
            AND ci.account_id=r.account_id AND ci.category=r.category
        ))
    ) AS visible`,[category,account,collection,ids]);
  return result?.visible===true;
}

/** Live public pages, never a complete-set owner read. Each page has one consistent database snapshot. */
export class PublicContentService {
  private readonly key:Buffer;
  constructor(private readonly pool:Pool,secret:string) {this.key=createHash('sha256').update('explorers-public-content-cursor/v1\0').update(secret).digest();}
  /**
   * Whether a handle is free, for the username inputs' as-you-type check.
   *
   * Deliberately NOT authoritative. The authority is the unique index
   * `creator_accounts_handle_key_uq`, which rejects a duplicate at write time with a 409;
   * between this read and that write the answer can change, and the write is what decides.
   * Callers must keep handling the conflict - this exists so a creator is not told about a
   * collision only after submitting a whole onboarding form.
   *
   * Matched on `handle_key`, the lower-cased unique column the rest of the server resolves
   * handles through, so "Taken" and "taken" cannot both appear free.
   *
   * It answers for ANY account holding the handle, not only publicly visible ones - a
   * handle held by a private or incomplete account is still taken. That is also why this
   * cannot be answered by the public profile read next to it, where absence means "not
   * public" rather than "free".
   */
  async handleAvailable(raw:unknown):Promise<{available:boolean}>{
   // The same shape rule as updateAccountInputSchema.handle, so a handle this says is free
   // cannot then be refused as malformed by the write.
   const parsed=z.object({handle:z.string().trim().min(3).max(30)}).strict().safeParse(raw);
   if(!parsed.success)throw new PublicContentFailure(400);
   // A reserved handle is never free: the write refuses it, so saying otherwise sends the
   // creator through the whole onboarding to a 422 at the end (P5-2).
   if(handleRuleViolations(parsed.data.handle).length>0)return {available:false};
   const found=await this.pool.query<{taken:boolean}>(
    // A handle an account just left is still held for it, so it is not free either.
    `SELECT EXISTS(SELECT 1 FROM creator_accounts WHERE handle_key=lower($1))
       OR EXISTS(SELECT 1 FROM account_handle_holds WHERE handle_key=lower($1) AND held_until>now()) AS taken`,
    [parsed.data.handle]);
   return {available:!found.rows[0]?.taken};
  }

  async getCollectionById(raw:unknown){
   const parsed=contentIdSchema.safeParse(raw);if(!parsed.success)throw new SearchFailure(400);
   const db=await this.pool.connect();try{
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await db.query("SET LOCAL statement_timeout = '2000ms'");
    const size="octet_length(to_json(c.title)::text)+octet_length(to_json(c.slug)::text)+coalesce(octet_length(to_json(c.description)::text),4)+coalesce(octet_length(to_json(c.heading)::text),4)";
    const row=(await db.query(`SELECT c.id,c.category,${size} AS item_bytes,
     CASE WHEN ${size}<=32768 THEN c.title END AS title,CASE WHEN ${size}<=32768 THEN c.slug END AS slug,
     CASE WHEN ${size}<=32768 THEN c.description END AS description,CASE WHEN ${size}<=32768 THEN c.heading END AS heading
     FROM public.guest_collections c WHERE c.id=$1`,[parsed.data])).rows[0];
    if(row&&Number(row.item_bytes)>32768)throw new SearchFailure(413,'Collection exceeds read bound');
    const result=row?publicCollectionByIdSchema.parse({id:row.id,category:row.category,title:row.title,slug:row.slug,description:row.description,heading:row.heading}):undefined;
    await db.query('COMMIT');
    if(result&&!(await db.query('SELECT 1 FROM public.guest_collections WHERE id=$1',[parsed.data])).rows.length)return undefined;
    return result;
   }catch(error){await db.query('ROLLBACK');searchError(error);}finally{db.release();}
  }
  async searchRecommendations(raw:unknown){
   const parsed=publicSearchRequestSchema.safeParse(raw);if(!parsed.success)throw new SearchFailure(400);
   const input=parsed.data,query=new SearchQuery(this.key.toString('hex')),db=await this.pool.connect();
   try{
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await db.query("SET LOCAL statement_timeout = '2000ms'");
    const scope=input.creatorHandle?await guestScope(db,input.creatorHandle,input.category):undefined;
    if(input.creatorHandle&&!scope)throw new SearchFailure(404,'Resource unavailable');
    const account=scope?.id??null,revision=scope?scopeRevision(scope):null;
    if(input.collectionId&&!(await db.query(`SELECT id FROM public.guest_collections
      WHERE id=$1 AND category=$2 AND ($3::uuid IS NULL OR account_id=$3)`,[input.collectionId,input.category,account])).rows.length)
      throw new SearchFailure(404,'Resource unavailable');
    const binding=query.binding(input,account),cursor=query.decode(input.cursor);query.validate(cursor,binding,account,revision);
    const issued=cursor?.issued??Date.now(),expires=cursor?.expires??issued+600000;
    const rows=await query.rows(db,input,account,cursor);
    const result=publicSearchPageSchema.parse(query.page(rows,input,{version:'explorers-search/v1',scope:'public',consistency:account?'category-fenced':'live',expiresAt:expires},{v:1,binding,account,revision,issued,expires}));
    await db.query('COMMIT');
    if(input.creatorHandle){
      const current=await guestScope(db,input.creatorHandle,input.category);
      if(!current||current.id!==account)throw new SearchFailure(404,'Resource unavailable');
      if(scopeRevision(current)!==revision)throw new SearchFailure(409,'Content changed; restart pagination');
    }
    if(!await recommendationsStillVisible(db,input.category,account,input.collectionId??null,rows.map(row=>row.id)))
      throw new SearchFailure(409,'Content changed; restart pagination');
    return result;
   }catch(error){await db.query('ROLLBACK');if(error instanceof SearchFailure&&error.status===422)throw new SearchFailure(400,error.message);searchError(error);}finally{db.release();}
  }
  private binding(input:PublicContentRequest) {return JSON.stringify([input.username,input.category,input.slug??null,input.limit,input.category==='places'&&input.slug!==undefined?'pinBucket,sortPosition,id/places-v1':'display_order,id/v1']);}
  private decode(value:string|undefined,binding:string):Cursor|undefined {
    if(!value) return undefined;
    try {
      const bytes=Buffer.from(value,'base64url');if(bytes.toString('base64url')!==value||bytes.length<29) throw new Error();
      const cipher=createDecipheriv('aes-256-gcm',this.key,bytes.subarray(0,12));cipher.setAAD(Buffer.from('explorers-public-content/v1'));cipher.setAuthTag(bytes.subarray(12,28));
      const cursor=cursorSchema.parse(JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')));
      if(cursor.binding!==binding) throw new Error();return cursor;
    } catch {throw new PublicContentFailure(400);}
  }
  private encode(cursor:Cursor) {
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,nonce);cipher.setAAD(Buffer.from('explorers-public-content/v1'));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify(cursor),'utf8'),cipher.final()]);return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]).toString('base64url');
  }
  async detail(raw:unknown) {
    const parsed=publicRecommendationDetailRequestSchema.safeParse(raw);if(!parsed.success)throw new PublicContentFailure(400);
    const input=parsed.data,db=await this.pool.connect();
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const eligible=`FROM public.guest_recommendations r
        JOIN collection_items ci ON ci.recommendation_id=r.id AND ci.account_id=r.account_id AND ci.category=r.category
        JOIN public.guest_collections c ON c.id=ci.collection_id AND c.account_id=ci.account_id AND c.category=ci.category
        JOIN public.guest_creator_accounts a ON a.id=r.account_id
        JOIN entities e ON e.id=r.entity_id ${overrideJoin}
        WHERE a.handle_key=$1 AND r.category=$2 AND ${listSlugPredicate('c','$3')} AND r.id=$4`;
      const values=[input.username,input.category,input.slug,input.id];
      const size=(await db.query(`SELECT coalesce(octet_length(r.note::text),0) AS bytes,${titleBytes} AS title_bytes ${eligible}`,values)).rows[0];
      if(!size){await db.query('COMMIT');return undefined;}
      if(Number(size.bytes)>1024*1024||Number(size.title_bytes)>(['books','movies'].includes(input.category)?1048576:8192)||Number(size.bytes)+Number(size.title_bytes)+1024>4*1024*1024)throw new PublicContentFailure(413);
      const row=(await db.query(`SELECT r.id,r.account_id,r.entity_id,${boundedTitle},e.kind,r.user_rating,r.note ${eligible}`,values)).rows[0];
      const book=row.kind==='book'?await readBookEntity(db,row.entity_id):undefined;const movie=row.kind==='movie'&&(await db.query('SELECT 1 FROM movie_entity_details WHERE entity_id=$1',[row.entity_id])).rowCount?await readMovieEntity(db,row.entity_id):undefined;
      const value=publicRecommendationDetailSchema.parse({version:'explorers-public-content/v1',recommendation:{id:row.id,title:effectiveTitle(row),kind:row.kind,userRating:row.user_rating,note:normalizeRichNote(row.note),...(row.kind==='game'?{gamePresentation:await readManualGamePresentation(db,row.id,row.account_id)}:{}),...(book?{bookCovers:await readBookCovers(db,row.id),bookDetails:effectiveBookDetails(book.details,displayOverridesReadSchema.parse(row.display_values??{})),bookContext:await readBookContext(db,row.id,row.account_id)}:{}),...(movie?{movieDetails:effectiveMovieDetails(movie.details,displayOverridesReadSchema.parse(row.display_values??{})),movieContext:await readMovieContext(db,row.id,row.account_id),movieTerms:await readMovieTerms(db,row.id,row.account_id),providerMedia:await readMovieProviderMedia(db,row.id,row.account_id)}:{})}});
      if(Buffer.byteLength(JSON.stringify(value))>4*1024*1024)throw new PublicContentFailure(413);
      await db.query('COMMIT');
      return (await db.query(`SELECT 1 ${eligible}`,values)).rows.length?value:undefined;
    }catch(error){await db.query('ROLLBACK');if((error as {status?:number}).status===413)throw new PublicContentFailure(413);throw error;}finally{db.release();}
  }
  async page(raw:unknown):Promise<PublicContentPage<PublicCollectionSummary|PublicRecommendationSummary>|undefined> {
    const parsed=publicContentRequestSchema.safeParse(raw);if(!parsed.success) throw new PublicContentFailure(400);
    const input=parsed.data,binding=this.binding(input),cursor=this.decode(input.cursor,binding);
    if(cursor&&input.category==='places'&&input.slug!==undefined&&(cursor.version!==2||cursor.pinBucket===undefined))throw new PublicContentFailure(400);
    const db=await this.pool.connect();
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      if(input.category==='places')await db.query("SET LOCAL statement_timeout='2000ms'");
      const account=await guestScope(db,input.username,input.category);
      if(!account) {await db.query('COMMIT');return undefined;}
      if(cursor&&cursor.account!==account.id) throw new PublicContentFailure(400);
      // Category pages remain live across owner edits, but a moderation change
      // invalidates both list and child continuations independently of edits.
      let revision=account.guest_revision,collectionId:string|null=null,rows:any[],placePins:PublicContentPage<never>['placePins'];
      if(input.slug!==undefined) {
        const collection=(await db.query(`SELECT c.id,c.revision::text FROM public.guest_collections c
          WHERE c.account_id=$1 AND c.category=$2 AND ${listSlugPredicate('c','$3')}`,[account.id,input.category,input.slug])).rows[0];
        if(!collection) {await db.query('COMMIT');return undefined;}
        collectionId=collection.id;
        revision=`${collection.revision}:${scopeRevision(account)}`;
        if(cursor&&cursor.revision!==revision) throw new PublicContentFailure(409);
        if(input.category==='places'){
          const bucket=placePinBucket(),position=placeSortPosition('ci');
          const observation=await readPublicPlaceEligibility(db,account.id,collection.id);
          if(cursor&&cursor.eligibilityFingerprint!==observation.eligibilityFingerprint)throw new PublicContentFailure(409);
          placePins=publicPlacePinsReadSchema.parse({collectionId:collection.id,collectionRevision:collection.revision,categoryContentRevision:account.category_revision,...observation});
          rows=(await db.query(`SELECT r.id,r.entity_id,${boundedTitle},e.kind,r.user_rating,${position} AS display_order,${bucket} AS pin_bucket FROM collection_items ci
            JOIN public.guest_recommendations r ON r.id=ci.recommendation_id AND r.account_id=ci.account_id AND r.category=ci.category
            JOIN entities e ON e.id=r.entity_id ${overrideJoin} ${placePinJoin('ci')}
            WHERE ci.collection_id=$1 AND ci.account_id=$2 AND ci.category=$3 AND r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample AND ${publicPlaceSuppressionGate}
            AND ($4::integer IS NULL OR (${bucket},${position},r.id)>($4,$5::bigint,$6::uuid)) ORDER BY ${bucket},${position},r.id LIMIT $7`,
            [collection.id,account.id,input.category,cursor?.pinBucket??null,cursor?.order??null,cursor?.id??null,input.limit+1])).rows;
        }else{
          rows=(await db.query(`SELECT r.id,${boundedTitle},e.kind,r.user_rating,ci.display_order FROM collection_items ci
            JOIN public.guest_recommendations r ON r.id=ci.recommendation_id AND r.account_id=ci.account_id AND r.category=ci.category
            JOIN entities e ON e.id=r.entity_id ${overrideJoin}
            WHERE ci.collection_id=$1 AND ci.account_id=$2 AND ci.category=$3 AND r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample
            AND ($4::integer IS NULL OR (ci.display_order,r.id)>($4,$5::uuid)) ORDER BY ci.display_order,r.id LIMIT $6`,
            [collection.id,account.id,input.category,cursor?.order??null,cursor?.id??null,input.limit+1])).rows;
        }
      } else {
        if(cursor&&cursor.revision!==revision) throw new PublicContentFailure(409);
        rows=(await db.query(`SELECT id,title,slug,description,heading,display_order FROM public.guest_collections WHERE account_id=$1 AND category=$2
          AND ($3::integer IS NULL OR (display_order,id)>($3,$4::uuid)) ORDER BY display_order,id LIMIT $5`,
          [account.id,input.category,cursor?.order??null,cursor?.id??null,input.limit+1])).rows;
      }
      const observedIds=rows.map(row=>row.id);
      const hasMore=rows.length>input.limit;rows=rows.slice(0,input.limit);const last=rows.at(-1);
      const result:PublicContentPage<PublicCollectionSummary|PublicRecommendationSummary>={version:'explorers-public-content/v1',
        items:rows.map(row=>input.slug!==undefined?publicRecommendationSummarySchema.parse({id:row.id,title:effectiveTitle(row),kind:row.kind,userRating:row.user_rating}):
          {id:row.id,title:row.title,slug:row.slug,description:row.description,heading:row.heading}),
        nextCursor:hasMore?this.encode({version:placePins?2:1,binding,account:account.id,revision,order:placePins?placePinsReadInteger(last.display_order):last.display_order,id:last.id,...(placePins?{pinBucket:last.pin_bucket,eligibilityFingerprint:placePins.eligibilityFingerprint}:{})}):null,...(placePins?{placePins}:{})};
      if(placePins&&Buffer.byteLength(JSON.stringify(result),'utf8')>4*1024*1024)throw new PublicContentFailure(413);
      await db.query('COMMIT');
      if(placePins&&!await publicPlaceRowsStillEligible(this.pool,account.id,rows.map(row=>({id:row.id,entityId:row.entity_id,collectionId:placePins!.collectionId})),[placePins],db))return undefined;
      const current=await guestScope(db,input.username,input.category);
      if(!current||current.id!==account.id)return undefined;
      if(scopeRevision(current)!==scopeRevision(account))throw new PublicContentFailure(409);
      if(collectionId&&!placePins&&!await recommendationsStillVisible(db,input.category,account.id,collectionId,observedIds))
        throw new PublicContentFailure(409);
      return result;
    } catch(error) {await db.query('ROLLBACK');if(error instanceof PublicPlaceRestartConflict)throw new PublicContentFailure(409);throw input.category==='places'?publicPlaceReadFailure(error):error;} finally {db.release();}
  }
}
