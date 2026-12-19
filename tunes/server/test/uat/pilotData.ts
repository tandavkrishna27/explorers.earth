import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { seedAdminScenario } from "../admin/fixtures";

type Base = Awaited<ReturnType<typeof seedAdminScenario>>;

// Only the PG15 walkthrough harness calls this, after seedAdminScenario.
// Keep the imported profile unpublished. Reviewed publication requires a
// real authority receipt, and a missing membership cannot stand in for one.
export async function seedPilotData(db: pg.Pool, fixture: Base) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const guard = await client.query(`SELECT current_database() ~ '^admin_workspace_[0-9a-f]{32}$'
      AND EXISTS (SELECT FROM ops.admin_grants WHERE id=$1 AND environment='test')
      AND (SELECT count(*) FROM public.creator_accounts)=4
      AND EXISTS (SELECT FROM public.creator_accounts WHERE id=$2 AND handle='river-club') AS pristine`,
      [fixture.founder.grantId,fixture.linked]);
    if (!guard.rows[0].pristine) throw Error("Expected a fresh synthetic workspace");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query(`INSERT INTO public.auth_user(id,name,email,email_verified)
      VALUES('synthetic-standalone','Eli Kim','eli@example.invalid',true)`);
    const people = [
      {handle:"river-club", name:"River Club", owner:"Alex Rivera", kind:"Business", country:"IN", days:48,
        bio:"We host weekend walks along the river, then meet to trade books over tea.",
        title:"Reading by the river", books:["The Little Ferries","A Field Guide to Falling Rain","Bridges at Dusk"]},
      {handle:"mira-reads", name:"Mira Reads", owner:"Mira Sen", kind:"Creator", country:"GB", days:19,
        bio:"Short stories for the train home.", title:"One stop stories", books:["Platform Four","The Late Departure"]},
      {handle:"jun-walks", name:"Jun Park", owner:"Jun Park", kind:"Personal", country:"JP", days:5,
        bio:"Quiet trails and illustrated journals.", title:"Pocket nature guides", books:["Moss and Stone","Roots under Snow"]},
      {handle:"studio-fern", name:"Studio Fern", owner:"Nila Shah", kind:"Creator", country:"IN", days:3,
        bio:"Sketching cameras, gardens and streets.", title:"Drawing from life", books:["Pencil Gardens","Lines of Light"]},
      {handle:"north-loft", name:"North Loft", owner:"Rae Lee", kind:"Business", country:"CA", days:10, suspended:true,
        bio:"A small independent studio."},
    ] as const;
    for (const person of people) {
      const river = person.handle === "river-club";
      const account = river ? fixture.linked : randomUUID();
      const user = river ? fixture.creator : "synthetic-" + person.handle;
      const started = new Date(Date.now() - person.days * 86_400_000);
      if (river) {
        await client.query("UPDATE public.auth_user SET name=$2,created_at=$3 WHERE id=$1", [user,person.owner,started]);
        await client.query("UPDATE public.creator_accounts SET created_at=$2 WHERE id=$1", [account,started]);
        await client.query("UPDATE public.account_memberships SET created_at=$2 WHERE account_id=$1", [account,started]);
        await client.query("UPDATE public.initial_account_bindings SET created_at=$2 WHERE account_id=$1", [account,started]);
      } else {
        await client.query(`INSERT INTO public.auth_user(id,name,email,email_verified,created_at)
          VALUES($1,$2,$3,true,$4)`, [user,person.owner,person.handle+"@example.invalid",started]);
        await client.query(`INSERT INTO public.creator_accounts
          (id,handle,display_name,account_type,onboarding_status,public_profile,created_at)
          VALUES($1,$2,$3,$4,'complete',true,$5)`, [account,person.handle,person.name,person.kind,started]);
        await client.query("INSERT INTO public.account_memberships(account_id,user_id,created_at) VALUES($1,$2,$3)",[account,user,started]);
        await client.query("INSERT INTO public.initial_account_bindings(account_id,user_id,created_at) VALUES($1,$2,$3)",[account,user,started]);
      }
      await client.query(`INSERT INTO public.auth_account(id,account_id,provider_id,user_id,updated_at)
        VALUES($1,$1,'google',$1,now())`,[user]);
      await client.query(`UPDATE public.creator_accounts SET bio_plain=$2,
        public_address=jsonb_build_object('countryCode',$3::text) WHERE id=$1`,[account,person.bio,person.country]);
      await client.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[account]);
      await client.query(`INSERT INTO ops.creator_milestones(account_id,milestone,coverage_start,occurred_at)
        SELECT $1,kind,$2::timestamptz,$2::timestamptz+delay
        FROM (VALUES ('first_ownership',interval '0 minutes'),('onboarding_complete',interval '8 minutes')) v(kind,delay)`,
        [account,started]);
      await client.query(`INSERT INTO ops.account_history
        (source_namespace,source_event_ref,actor,actor_user_ref,user_scope_ref,account_scope_ref,event_type,occurred_at,erase_after)
        SELECT 'pilot',gen_random_uuid(),'user',u,CASE WHEN event='sign_in' THEN u END,
          CASE WHEN event<>'sign_in' THEN sha256(convert_to('account:'||$1::text,'UTF8')) END,
          event,at_time,at_time+interval '90 days'
        FROM (VALUES ('sign_in',now()-interval '35 minutes'),('profile_updated',now()-interval '32 minutes'),
          ('onboarding_completed',$3::timestamptz+interval '8 minutes')) v(event,at_time)
        CROSS JOIN (SELECT sha256(convert_to('user:'||$2::text,'UTF8')) u) actor`,[account,user,started]);
      if ("suspended" in person) {
        await client.query("UPDATE public.creator_accounts SET status='suspended',suspended_at=now() WHERE id=$1",[account]);
        continue;
      }
      await client.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'books',true,0)",[account]);
      const list = randomUUID();
      const slug = person.title.toLowerCase().replaceAll(" ","-");
      await client.query(`INSERT INTO public.collections
        (id,account_id,category,title,slug,display_order,visibility,publication_state,created_at,updated_at)
        VALUES($1,$2,'books',$3,$4,0,'public','published',$5::timestamptz+interval '1 hour',now()-interval '4 hours')`,
        [list,account,person.title,slug,started]);
      for (const [index,book] of person.books.entries()) {
        await client.query(`WITH e AS (
          INSERT INTO public.entities(kind,title,origin) VALUES('book',$1,'manual') RETURNING id
        ), r AS (
          INSERT INTO public.recommendations(account_id,entity_id,category,publication_state,created_at,updated_at)
            SELECT $2,id,'books','published',$5::timestamptz+interval '2 hours',now()-interval '4 hours' FROM e RETURNING id
        ) INSERT INTO public.collection_items(collection_id,account_id,recommendation_id,category,display_order)
          SELECT $3,$2,id,'books',$4 FROM r`,[book,account,list,index,started]);
      }
      // Each completed UTC day has distinct profile, list, click and QR populations.
      await client.query(`INSERT INTO public.analytics_events
        (account_id,client_event_id,event_type,page,category,collection_id,occurred_at,canonical_path,utm,country_code,consent_version)
        SELECT $1,'pilot-day-'||d||'-'||n,
          CASE WHEN n%17=0 THEN 'interaction' WHEN n%11=0 THEN 'click' ELSE 'view' END,
          CASE WHEN n%3=0 THEN 'public-profile' ELSE 'public-books' END,
          CASE WHEN n%3<>0 THEN 'books' END, CASE WHEN n%3<>0 THEN $2::uuid END,
          CASE WHEN d=0 THEN date_trunc('day',now())+(now()-date_trunc('day',now()))*(n/80.0)
            ELSE date_trunc('day',now())-d*interval '1 day'+interval '10 hours'+n*interval '4 minutes' END,
          CASE WHEN n%3=0 THEN $3 ELSE $4 END,
          CASE WHEN n%5=0 THEN '{"utm_source":"qr_code_scan","utm_medium":"qr_code"}'::jsonb
            WHEN n%4=0 THEN '{"utm_source":"instagram"}'::jsonb
            WHEN n%3=0 THEN '{"utm_source":"newsletter"}'::jsonb ELSE '{}'::jsonb END,
          (ARRAY['IN','IN','GB','US','IN','JP','CA','FR',NULL])[(n+d)%9+1],'pilot-v1'
        FROM generate_series(0,$5::int) d CROSS JOIN LATERAL generate_series(1,24+((d*19+$6::int)%47)) n`,
        [account,list,"/"+person.handle,"/"+person.handle+"/books/"+slug,Math.min(30,person.days-1),person.days]);
    }
    await client.query(`INSERT INTO public.account_handle_holds(handle_key,account_id,held_until)
      VALUES ('river-old',$1,now()+interval '10 days')`,[fixture.linked]);
    await client.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'guides',true,1)",[fixture.linked]);
    const guide = randomUUID();
    await client.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($2,$1,'guides','A riverside weekend','riverside-weekend',0,'public','published'),
        (gen_random_uuid(),$1,'books','Winter reading shortlist','winter-reading',1,'private','draft')`,[fixture.linked,guide]);
    await client.query("INSERT INTO public.guide_collection_details(collection_id,account_id) VALUES($1,$2)",[guide,fixture.linked]);
    // A second membership without a binding must be reported for review.
    const studio = randomUUID();
    await client.query(`INSERT INTO public.creator_accounts
      (id,handle,display_name,account_type,onboarding_status,public_profile)
      VALUES ($1,'north-studio','North Studio','Creator','complete',false)`, [studio]);
    await client.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,'synthetic-north-loft')", [studio]);
    await client.query(`INSERT INTO ops.daily_snapshots
      (snapshot_day,definition_version,metric,dimension,bucket,value,coverage,captured_at)
      SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date-days_ago,2,metric,'total','all',
        value,coverage,statement_timestamp()
      FROM (VALUES(1,'users',12,'partial'),(1,'accounts',3,'complete'),(1,'organicCreated',2,'complete'),(1,'seededCreated',1,'complete'),(1,'unknownOrigin',0,'complete'),(1,'handovers',1,'complete'),(2,'users',0,'partial')) j(days_ago,metric,value,coverage)
      ON CONFLICT DO NOTHING`);
    await client.query("SELECT ops.capture_metrics('test')");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
