import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ClientContext, SeedSubmission } from "../../shared/admin/seeding";
import { createSeedDrafts, SeedDraftError, validateSeedWrite } from "./seedDrafts";
import { matchIdentity, normalizeIdentity, type Observation, type SeedIdentity } from "./seedMatch";
import { parseContent } from "./seedContent";
import { usernameCandidates } from "./seedUsername";

// The caller receives a decision only. Account, People and prior draft IDs stay private.
export async function matchSubject(db: PoolClient, identity: SeedIdentity, current?: string) {
  const {platform, handle, providerId, url} = identity;
  const path = url.replace("https://www.","").replace(/\/$/,"");
  const {rows} = await db.query<Observation>(`
    WITH social AS (
      SELECT account_id AS id, 'account' AS kind, false AS suppressed, link->>'url' AS url,link->>'platform' AS network
      FROM public.account_presentation CROSS JOIN LATERAL jsonb_array_elements(social_links) link
      UNION ALL
      SELECT entity_id, 'person', suppressed_at IS NOT NULL, links.url,links.network
      FROM public.person_entity_details CROSS JOIN LATERAL jsonb_each_text(social_urls) AS links(network,url)
    )
    SELECT $1::text AS platform, $2::text AS handle, id::text AS subject, kind, suppressed, false AS historical
    FROM social WHERE NOT EXISTS (SELECT FROM ops.seed_publications p WHERE social.kind='account' AND p.draft_id=$4 AND p.account_id=social.id)
      AND (regexp_replace(split_part(split_part(lower(btrim(url)),'?',1),'#',1),
      '^https?://(www[.])?|/+$','','g')=$3
      OR (network=$1 AND lower(ltrim(btrim(url),'@'))=$2))
    UNION ALL
    SELECT $1,$2,entity_id::text,'person',suppressed_at IS NOT NULL,false
    FROM public.person_entity_details WHERE primary_platform=$1 AND lower(ltrim(btrim(username_handle),'@'))=$2`,
    [platform,handle,path,current??null]);
  const history = await db.query<Observation>(`
    SELECT i.platform,i.handle,i.provider_id AS "providerId",i.draft_id::text AS subject,
      'draft' AS kind,d.status IN ('frozen','withdrawn') AS suppressed,i.revision<>d.revision AS historical
    FROM ops.seed_identities i JOIN ops.seed_drafts d ON d.id=i.draft_id
    WHERE i.platform=$1 AND (i.handle=$2 OR i.provider_id=$3) AND i.draft_id IS DISTINCT FROM $4::uuid`,
    [platform,handle,providerId,current]);
  // Repeated observations of the same unchanged subject are not a handle change.
  for (const row of history.rows) {
    if (row.historical && history.rows.some(x => !x.historical && x.subject===row.subject &&
        x.handle===row.handle && x.providerId===row.providerId)) continue;
    rows.push({...row,providerId:row.providerId ?? undefined});
  }
  return matchIdentity(identity,rows);
}

export async function chooseUsername(db: PoolClient, preferred: string, name: string, current?: string) {
  const choices = usernameCandidates(preferred,name);
  // Bounded fallback if all ordinary numbered options have gone.
  choices.push(...usernameCandidates("explorer-"+randomUUID().slice(0,12),name).slice(0,3));
  const {rows} = await db.query<{handle:string}>(`
    SELECT c.handle FROM unnest($1::text[]) WITH ORDINALITY c(handle,n)
    WHERE NOT EXISTS (SELECT FROM public.creator_accounts a WHERE a.handle_key=c.handle
        AND NOT EXISTS(SELECT FROM ops.seed_publications WHERE draft_id=$2 AND account_id=a.id))
      AND NOT EXISTS (SELECT FROM public.account_handle_holds h WHERE h.handle_key=c.handle AND h.held_until>clock_timestamp())
      AND NOT EXISTS (SELECT FROM ops.seed_drafts d JOIN ops.seed_editions e
        ON e.draft_id=d.id AND e.revision=d.revision
        WHERE d.id IS DISTINCT FROM $2::uuid AND lower(e.payload->>'username')=c.handle)
    ORDER BY c.n LIMIT 1`,[choices,current]);
  if (!rows.length) throw new SeedDraftError("conflict");
  return rows[0].handle;
}

export function createSeedIdentity(pool: Pool, transaction?:PoolClient) {
  // Test-only entry point. Run duplicate checks and allocation together, never reserve a real user's URL.
  async function prepareDraft(ctx:ClientContext, source:SeedIdentity, request:SeedSubmission) {
    const {content,...profile}=request ?? {};
    const {clientId,input}=validateSeedWrite(ctx,profile);
    const parsed=content===undefined ? undefined : parseContent(content);
    if (parsed && !parsed.success) throw new SeedDraftError("invalid_input");
    const document=parsed?.data;
    let identity:SeedIdentity;
    try { identity=normalizeIdentity(source); }
    catch { throw new SeedDraftError("invalid_input"); }
    const digest=createHash("sha256").update(JSON.stringify(document ? [identity,input,document] : [identity,input])).digest();
    const db=transaction ?? await pool.connect().catch(()=>{throw new SeedDraftError("unavailable");});
    let completed=false;
    try {
      if(!transaction) await db.query("BEGIN");
      const allowed=await db.query(`SELECT FROM ops.seed_clients WHERE id=$1 AND environment='test'
        AND write_enabled AND revoked_at IS NULL FOR UPDATE`,[clientId]);
      if (!allowed.rowCount) throw new SeedDraftError("forbidden");
      // Serialize private seed allocations across clients. No external calls while locked.
      await db.query("SELECT pg_advisory_xact_lock(81282, 1)");
      const denied=await db.query("SELECT input_digest,outcome FROM ops.seed_match_conflicts WHERE client_id=$1 AND request_key=$2",[clientId,input.requestKey]);
      if (denied.rowCount) {
        const row=denied.rows[0];
        throw new SeedDraftError(digest.equals(row.input_digest) ? row.outcome : "conflict");
      }
      const prior=await db.query(`SELECT r.draft_id,r.revision,i.input_digest,e.payload->>'username' AS username
        FROM ops.seed_receipts r JOIN ops.seed_editions e USING(client_id,draft_id,revision)
        LEFT JOIN ops.seed_identities i USING(client_id,draft_id,revision)
        WHERE r.client_id=$1 AND r.request_key=$2`,[clientId,input.requestKey]);
      if (prior.rowCount) {
        const row=prior.rows[0];
        if (!digest.equals(row.input_digest ?? Buffer.alloc(0))) throw new SeedDraftError("conflict");
        if(!transaction) await db.query("COMMIT");
        return {draftId:row.draft_id as string,revision:row.revision as number,username:row.username as string};
      }
      const result=await db.query(`SELECT d.id,i.platform,i.handle,i.provider_id,e.payload->>'username' AS username
        FROM ops.seed_drafts d JOIN ops.seed_editions e ON e.draft_id=d.id AND e.revision=d.revision
        LEFT JOIN ops.seed_identities i ON i.draft_id=d.id AND i.revision=d.revision
        WHERE d.client_id=$1 AND d.external_key=$2 FOR UPDATE OF d`,[clientId,input.externalKey]);
      const current=result.rows[0];
      const changed=current && (current.platform!==identity.platform || current.handle!==identity.handle ||
          (current.provider_id && current.provider_id!==identity.providerId));
      const decision=changed ? "review" : await matchSubject(db,identity,current?.id);
      if (decision!=="new") {
        await db.query(`INSERT INTO ops.seed_match_conflicts(client_id,request_key,run_id,input_digest,outcome)
          VALUES($1,$2,$3,$4,$5)`,[clientId,input.requestKey,input.runId,digest,decision]);
        if(!transaction) await db.query("COMMIT");
        completed=true;
        throw new SeedDraftError(decision);
      }
      const username=await chooseUsername(db,current?.username ?? input.payload.username ?? identity.handle,input.payload.name,current?.id);
      if(current?.username && current.username!==username &&
          (await db.query("SELECT FROM ops.seed_publications WHERE draft_id=$1",[current.id])).rowCount){
        throw new SeedDraftError("conflict");
      }
      const saved=await createSeedDrafts(db).saveDraft(ctx,{...input,payload:{...input.payload,username}});
      await db.query(`INSERT INTO ops.seed_identities(client_id,draft_id,revision,platform,handle,profile_url,provider_id,input_digest)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[clientId,saved.draftId,saved.revision,identity.platform,identity.handle,
          identity.url,identity.providerId,digest]);
      // Omitting content is a profile-only edit. A deliberate empty document clears it.
      // Keep the source edition immutable, even when the same content is carried forward.
      if (document) {
        await db.query(`INSERT INTO ops.seed_content(client_id,draft_id,revision,document)
          VALUES($1,$2,$3,$4::jsonb)`,[clientId,saved.draftId,saved.revision,JSON.stringify(document)]);
      } else if (saved.revision>1) {
        await db.query(`INSERT INTO ops.seed_content(client_id,draft_id,revision,document)
          SELECT client_id,draft_id,$3::integer,document FROM ops.seed_content
          WHERE client_id=$1 AND draft_id=$2 AND revision=$3::integer-1`,[clientId,saved.draftId,saved.revision]);
      }
      if(!transaction) await db.query("COMMIT");
      return {...saved,username};
    } catch(error) {
      if (!completed && !transaction) await db.query("ROLLBACK").catch(()=>{});
      throw error instanceof SeedDraftError ? error : new SeedDraftError("unavailable");
    } finally { if(!transaction) db.release(); }
  }
  return {prepareDraft};
}
