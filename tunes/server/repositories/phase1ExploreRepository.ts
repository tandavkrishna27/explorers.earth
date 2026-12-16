import {normalizeRichNote} from "../application/richNote";
import {RecommendationFailure} from "./explorersRecommendationRepository";
import {groupExploreAnchors} from "../../shared/phase1/exploreGroups";
import type {ExploreBounds} from "../../shared/phase1/explore";
import {createHash} from "node:crypto";
import type {Pool} from "pg";
import type {z} from "zod";
import type {exploreQuery} from "../../shared/phase1/explore";

type Query=z.output<typeof exploreQuery>;
export class ExploreCursorChanged extends Error {}

function listCursor(query:Query){
  const scope=createHash("sha256").update(JSON.stringify([
    query.mode,[...query.categories].sort(),query.author??null,query.query,query.sort,query.limit,query.bounds??null,
  ])).digest("hex");
  if(!query.cursor)return {scope,offset:0};
  let fields:unknown;
  try{
    const raw=Buffer.from(query.cursor,"base64url");
    if(raw.toString("base64url")!==query.cursor)throw new Error();
    fields=JSON.parse(raw.toString("utf8"));
  }catch{throw new RangeError("Invalid Explore cursor");}
  if(!Array.isArray(fields)||fields.length!==3||fields[0]!==scope||
    !Number.isSafeInteger(fields[1])||fields[1]<1||typeof fields[2]!=="string"||!/^[0-9a-f]{32}$/.test(fields[2]))
    throw new RangeError("Invalid Explore cursor");
  return {scope,offset:fields[1] as number,snapshot:fields[2] as string};
}


const checkedPaths=[
  "SELECT l.target_id,r.account_id,r.category,r.created_at published_at,c.id list_id,c.title list_title,r.id recommendation_id,e.title,a.handle,e.id entity_id,coalesce(a.display_name,a.handle) author_name,c.slug,r.note,ci.display_order,",
  "(public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'targetId')::uuid list_target",
  "FROM public.live_endorsements l",
  "JOIN public.collection_items ci ON ci.collection_id=l.collection_id AND ci.recommendation_id=l.recommendation_id",
  "JOIN public.collections c ON c.id=ci.collection_id",
  "JOIN public.recommendations r ON r.id=ci.recommendation_id AND r.account_id=c.account_id AND r.category=c.category",
  "JOIN public.entities e ON e.id=r.entity_id",
  "JOIN public.creator_accounts a ON a.id=r.account_id",
  "JOIN public.account_category_settings s ON s.account_id=a.id AND s.category=r.category",
  "WHERE a.status='active' AND a.onboarding_status='complete' AND a.public_profile AND s.is_public",
  "AND c.trip_copy IS NULL AND c.visibility='public' AND c.publication_state='published' AND c.archived_at IS NULL AND NOT c.is_sample",
  "AND r.publication_state='published' AND r.archived_at IS NULL AND NOT r.is_sample",
  "AND ($1::text[]='{}' OR r.category=ANY($1)) AND ($2::uuid IS NULL OR a.id=$2)",
  "AND public.phase1_public('entity',e.id)",
  "AND (public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean",
  "AND (public.phase1_policy('recommendation',r.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean",
].join(" ");

/** Anonymous list-only qualification. Map coordinates require a qualified geographic source. */

function exploreFactsSql(entity:string,category:string){
  return [
    "LEFT JOIN public.place_entity_details place ON place.entity_id="+entity+" AND "+category+"='places'",
    "LEFT JOIN public.book_entity_details book ON book.entity_id="+entity+" AND "+category+"='books'",
    "LEFT JOIN public.movie_entity_details movie ON movie.entity_id="+entity+" AND "+category+"='movies'",
    "LEFT JOIN public.game_entity_details game ON game.entity_id="+entity+" AND "+category+"='games'",
    "LEFT JOIN public.app_entity_details app ON app.entity_id="+entity+" AND "+category+"='apps'",
    "LEFT JOIN public.product_entity_details product ON product.entity_id="+entity+" AND "+category+"='products'",
    "LEFT JOIN public.person_entity_details person ON person.entity_id="+entity+" AND "+category+"='people'",
    "LEFT JOIN public.experience_entity_details experience ON experience.entity_id="+entity+" AND "+category+"='experiences'",
  ].join(" ");
}
const exploreFacts=[
  "array_remove(ARRAY[CASE",
  "WHEN place.entity_id IS NOT NULL THEN place.formatted_address",
  "WHEN book.entity_id IS NOT NULL THEN nullif(array_to_string(book.authors[1:3], ', '),'')",
  "WHEN movie.entity_id IS NOT NULL THEN CASE movie.media_type WHEN 'tv' THEN 'TV series' ELSE 'Movie' END",
  "WHEN game.entity_id IS NOT NULL THEN game.release_year::text",
  "WHEN app.entity_id IS NOT NULL THEN coalesce(nullif(array_to_string(app.platforms[1:4],', '),''),app.developer)",
  "WHEN product.entity_id IS NOT NULL THEN product.brand",
  "WHEN person.entity_id IS NOT NULL AND person.suppressed_at IS NULL THEN person.headline",
  "WHEN experience.approved_at<=now() AND experience.archived_at IS NULL THEN initcap(replace(experience.family,'-',' '))",
  "END,CASE WHEN book.entity_id IS NOT NULL THEN book.year_text WHEN movie.entity_id IS NOT NULL THEN movie.year_text",
  "WHEN game.entity_id IS NOT NULL THEN nullif(array_to_string(game.platforms[1:4],', '),'')",
  "WHEN app.entity_id IS NOT NULL THEN app.price_tier END],NULL)",
].join(" ");

export async function readExploreItems(pool:Pick<Pool,"connect">,query:Query){
  if(query.area||query.sort==="nearest"||query.sort==="upcoming")
    throw new RangeError("Explore query is outside the list qualification scope");
  const cursor=listCursor(query);
  const client=await pool.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout='2500ms'");
    const order=query.sort==="recent"?
      "latest DESC NULLS LAST,author_count DESC,id":
      query.sort==="most-recommended"?"author_count DESC,latest DESC NULLS LAST,id":
      "exact DESC,author_count DESC,latest DESC NULLS LAST,id";
    const byList=query.mode==="lists";
    const target=byList?"list_target":"target_id";
    const title=byList?"list_title":"title";

    const textMatch=byList?"(strpos(lower(list_title),lower($3))>0 OR strpos(lower(paths.title),lower($3))>0)":
      "strpos(lower(paths.title),lower($3))>0";
    const exactMatch=byList?"(lower(list_title)=lower($3) OR lower(paths.title)=lower($3))":
      "lower(paths.title)=lower($3)";
    const bounds=query.bounds;
    const geo=bounds?" AND category='places' AND EXISTS(SELECT FROM public.place_entity_details pt "+
      "WHERE pt.entity_id=paths.entity_id AND pt.latitude BETWEEN $8 AND $10 "+
      "AND CASE WHEN $7::numeric<=$9::numeric THEN pt.longitude BETWEEN $7 AND $9 ELSE pt.longitude>=$7 OR pt.longitude<=$9 END)":"";
    const {rows:[result]}=await client.query([
      "WITH paths AS MATERIALIZED ("+checkedPaths+"),",
      "matches AS MATERIALIZED (SELECT "+target+" id,category,min("+title+") title,",
      "(min(entity_id::text))::uuid metadata_entity,count(DISTINCT account_id)::int author_count,max(published_at) latest,",
      "bool_or("+exactMatch+") exact FROM paths",
      "WHERE ("+target+" IS NOT NULL) AND ($3='' OR "+textMatch+")"+geo+" GROUP BY "+target+",category),",
      "bounded AS (SELECT * FROM matches ORDER BY "+order+" LIMIT $4 OFFSET $6)",
      "SELECT count(*)::int AS total, md5(coalesce(string_agg(jsonb_build_array(id,category,title,author_count,latest,exact)::text,'|' ORDER BY "+order+"),'')) snapshot,",
      "(SELECT coalesce(jsonb_agg(jsonb_build_object(",
      "'targetId',b.id,'kind',$5::text,'category',b.category,'title',b.title,'authorCount',b.author_count,'facts',"+exploreFacts,
      ") ORDER BY "+order+"),'[]') FROM bounded b "+exploreFactsSql(byList?"NULL::uuid":"b.metadata_entity","b.category")+") items FROM matches",
    ].join(" "),[query.categories,query.author??null,query.query,query.limit,byList?"collection":"entity",cursor.offset,...(bounds??[])]);
    if(cursor.snapshot!==undefined&&cursor.snapshot!==result.snapshot)throw new ExploreCursorChanged();
    await client.query("COMMIT");
    const nextOffset=cursor.offset+result.items.length;
    const nextCursor=nextOffset<result.total
      ?Buffer.from(JSON.stringify([cursor.scope,nextOffset,result.snapshot])).toString("base64url")
      :null;
    return {version:"explore/v1",mode:query.mode,list:{scope:bounds?"map-area":"worldwide",total:result.total,unmapped:bounds?0:result.total,items:result.items,nextCursor}};
  }catch(error){
    await client.query("ROLLBACK");
    throw error;
  }finally{
    client.release();
  }
}

function publicNote(input:unknown){
  try{return normalizeRichNote(input)?.html??null;}
  catch(error){if(error instanceof RecommendationFailure)return null;throw error;}
}

type DetailOptions={author?:string;query?:string;source?:string;offset?:number};

async function readExploreListDetail(pool:Pick<Pool,"query">,targetId:string,{author,query="",offset=0}:DetailOptions){
  const pageSize=24;
  const {rows:[list]}=await pool.query<{
    category:string;title:string;handle:string;slug:string;account_id:string;author_name:string;total:number;matching:number;
    members:{targetId:string;recommendationId:string;title:string;matches:boolean}[];
  }>([
    "WITH paths AS MATERIALIZED ("+checkedPaths+"),",
    "members AS MATERIALIZED (SELECT *, ($4='' OR strpos(lower(title),lower($4))>0) AS matches",
    "FROM paths WHERE list_target=$3),",
    "page AS (SELECT * FROM members ORDER BY display_order,recommendation_id LIMIT $5 OFFSET $6)",
    "SELECT category,list_title AS title,handle,slug,account_id,author_name,count(*)::int total,count(*) FILTER(WHERE matches)::int matching,",
    "(SELECT coalesce(jsonb_agg(jsonb_build_object(",
    "'targetId',target_id,'recommendationId',recommendation_id,'title',title,'matches',matches",
    ") ORDER BY display_order,recommendation_id),'[]') FROM page) members",
    "FROM members GROUP BY category,list_title,handle,slug,account_id,author_name",
  ].join(" "),[[],author??null,targetId,query,pageSize,offset]);
  if(!list)return null;
  const nextOffset=offset+pageSize;
  const publicPath=collectionPath(list.handle,list.category,list.slug);
  return {targetId,category:list.category,title:list.title,memberCount:list.total,matchingCount:list.matching,members:list.members,
    nextOffset:nextOffset<list.total?nextOffset:null,publicPath,authorCount:1,facts:[],
    recommendations:[{id:list.account_id,name:list.author_name,handle:list.handle,note:null,
      listTitle:list.title,listTarget:targetId,listPath:publicPath}]};
}

function collectionPath(handle:string,category:string,slug:string){
  return handle&&slug&&category!=="experiences"?"/"+[handle,category,slug].map(encodeURIComponent).join("/"):null;
}

export async function readExploreDetail(pool:Pick<Pool,"query">,targetId:string,mode:"items"|"lists",input:DetailOptions|string={}){
  const options=typeof input==="string"?{author:input}:input;
  if(mode==="lists")return readExploreListDetail(pool,targetId,options);
  const {author,source}=options;
  const {rows}=await pool.query<{
    title:string;category:string;account_id:string;handle:string;author_name:string;
    recommendation_id:string;list_id:string;list_target:string|null;list_title:string;slug:string;note:unknown;author_total:number;facts:string[];
  }>(
    "WITH paths AS ("+checkedPaths+"),"+
    " matches AS (SELECT *,row_number() OVER(PARTITION BY account_id ORDER BY (list_target=$4) DESC NULLS LAST,published_at DESC,recommendation_id,list_id) rank "+
    " FROM paths WHERE target_id=$3 AND ($4::uuid IS NULL OR EXISTS (SELECT FROM paths source WHERE "+
    " source.list_target=$4 AND source.target_id=$3 AND ($5::uuid IS NULL OR source.account_id=$5)))), "+
    " authors AS (SELECT *,count(*) OVER()::int author_total FROM matches WHERE rank=1) "+
    "SELECT authors.*,"+exploreFacts+" AS facts FROM authors "+
    exploreFactsSql("authors.entity_id","authors.category")+
    " ORDER BY (account_id=$5) DESC NULLS LAST,(list_target=$4) DESC NULLS LAST,published_at DESC,account_id LIMIT 25",
    [[],null,targetId,source??null,author??null]);
  if(!rows.length||(author&&rows[0].account_id!==author))return null;
  const primary=rows[0];
  return {
    targetId,category:primary.category,title:primary.title,
    authorCount:primary.author_total,facts:primary.facts,
    recommendations:rows.map(row=>({
      id:row.account_id,name:row.author_name,handle:row.handle,
      note:publicNote(row.note),
      listTitle:row.list_title,listTarget:row.list_target,
      listPath:collectionPath(row.handle,row.category,row.slug),
    })),
  };
}

export async function readExploreProfileById(pool:Pick<Pool,"query">,id:string){
  const {rows:[row]}=await pool.query("SELECT a.id,a.handle,coalesce(a.display_name,a.handle) AS name FROM creator_accounts a "+
    "WHERE a.id=$1 AND a.status='active' AND a.onboarding_status='complete' AND a.public_profile AND a.handle IS NOT NULL "+
    "AND (public.phase1_policy('profile',a.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean",[id]);
  return {profiles:row?[row]:[],nextOffset:null};
}

export async function readExploreProfiles(pool:Pick<Pool,"query">,query:string,offset=0){
  const {rows}=await pool.query(
    "SELECT a.id AS id,a.handle,coalesce(a.display_name,a.handle) AS name "+
    "FROM creator_accounts a WHERE a.status='active' AND a.onboarding_status='complete' AND a.public_profile "+
    "AND a.handle IS NOT NULL AND (public.phase1_policy('profile',a.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean "+
    "AND (strpos(a.handle_key,lower($1))>0 OR strpos(lower(coalesce(a.display_name,'')),lower($1))>0) "+
    "ORDER BY (a.handle_key=lower($1)) DESC,(lower(a.display_name)=lower($1)) DESC NULLS LAST,a.handle_key LIMIT $2",[query,offset+5]);
  return {profiles:rows.slice(0,offset+4),nextOffset:rows.length>offset+4&&offset<100?offset+4:null,refine:rows.length>offset+4&&offset>=100};
}

export async function searchTripRecommendations(pool:Pick<Pool,"query">,query:string,savedBy?:string){
  const scope=savedBy===undefined?"": " AND EXISTS(SELECT FROM public.saved b JOIN public.saved_sources s ON s.saved_id=b.id "+
    " WHERE b.user_id=$4 AND b.target_id=public_choices.target_id AND s.recommendation_id=public_choices.recommendation_id "+
    " AND (s.direct_source OR EXISTS(SELECT FROM public.saved_source_paths p "+
    " WHERE p.saved_id=b.id AND p.recommendation_id=s.recommendation_id AND p.collection_id=public_choices.list_id)))";
  const {rows}=await pool.query(
    "WITH public_choices AS ("+checkedPaths+") "+
    'SELECT list_id AS "collectionId",recommendation_id AS "recommendationId",'+
    'list_title AS "listTitle",title,category,handle FROM public_choices '+
    "WHERE strpos(lower(title),lower($3))>0 AND category<>'experiences'"+scope+
    " ORDER BY lower(title)=lower($3) DESC,title,list_title,list_id,recommendation_id LIMIT 20",
    savedBy===undefined?[[],null,query]:[[],null,query,savedBy]);
  return rows;
}

export async function readExplorePlaceGroups(pool:Pick<Pool,"query">,query:Query,bounds:ExploreBounds,zoom:number){
  if(query.mode!=="items"||(query.categories.length>0&&!query.categories.includes("places")))return {groups:[],truncated:false};
  const [west,south,east,north]=bounds;
  const {rows}=await pool.query<{targetId:string;latitude:number;longitude:number;title:string}>(
    "WITH paths AS ("+checkedPaths+") "+
    'SELECT DISTINCT p.target_id AS "targetId",d.latitude::float8 latitude,d.longitude::float8 longitude,p.title '+
    "FROM paths p JOIN public.place_entity_details d ON d.entity_id=p.entity_id "+
    "WHERE p.category='places' AND ($3='' OR strpos(lower(p.title),lower($3))>0) "+
    "AND d.latitude BETWEEN $5 AND $7 AND CASE WHEN $4::numeric<=$6::numeric "+
    "THEN d.longitude BETWEEN $4 AND $6 ELSE d.longitude>=$4 OR d.longitude<=$6 END "+
    'ORDER BY latitude,longitude,"targetId" LIMIT 1001',
    [["places"],query.author??null,query.query,west,south,east,north]);
  const visible=rows.slice(0,1000);
  const titles=new Map(visible.map(row=>[row.targetId,row.title]));
  return {groups:groupExploreAnchors(visible,bounds,zoom).map(group=>({...group,
    items:group.targetIds.slice(0,12).map(targetId=>({targetId,title:titles.get(targetId)!})),
  })),truncated:rows.length>1000};
}
