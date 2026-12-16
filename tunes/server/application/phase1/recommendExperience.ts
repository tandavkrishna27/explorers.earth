import {applyParentConnections} from "./connectionParent";
import type { Pool, PoolClient } from "pg";
import { recommendExperienceCommand, recommendExperienceResult,
  type RecommendExperienceCommand, type RecommendExperienceResult } from "../../../shared/phase1/recommendExperience";
import { richNoteFromEditor } from "../../../shared/explorersRichNoteContract";
import { replaceRecommendationMedia } from "../../repositories/recommendationMediaWrite";
import { resolveSubject } from "./catalog";
import { CommandError, runCommand, type CommandActor } from "./command";
import { writeSubject } from "./subjects";

function noteFromText(text?:string) {
  if (!text) return null;
  const escaped = text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  return richNoteFromEditor(escaped.split(/\r\n?|\n/).map(line=>"<p>"+(line || "<br>")+"</p>").join(""));
}

async function createSubject(client:PoolClient,actor:CommandActor,accountId:string,subject:RecommendExperienceCommand["subject"]) {
  if ("targetId" in subject) return resolveSubject(client,actor,subject,"recommend");
  const {rows:[entity]} = await client.query(`INSERT INTO entities(kind,title,origin,search_document)
    VALUES ('experience',$1,'manual',to_tsvector('simple',$1)) RETURNING id`,[subject.title]);
  const {rows:[target]} = await client.query("SELECT public.phase1_create_experience($1,$2,$3,$4) AS id",
    [accountId,entity.id,subject.family,subject.plan ?? {}]);
  return {targetId:target.id,activityId:entity.id};
}

async function attachPhotos(client:PoolClient,accountId:string,id:string,mediaIds:string[]) {
  if (!mediaIds.length) return;
  // Match the upload scavenger's 24-hour window and serialize with deletion.
  const assets = await client.query(`SELECT m.id FROM media_assets m JOIN media_objects o ON o.media_id=m.id
    WHERE m.account_id=$1 AND m.id=ANY($2::uuid[]) AND m.purpose='recommendation' AND m.status='ready'
      AND m.deleted_at IS NULL AND m.delete_requested_at IS NULL AND m.created_at>clock_timestamp()-interval '24 hours'
      AND m.mime_type IN ('image/jpeg','image/png','image/webp','image/gif') AND m.byte_size BETWEEN 1 AND 5242880
      AND o.variant='original' AND o.deleted_at IS NULL AND o.object_key=o.storage_environment||'/'||m.account_id||'/'||m.id
      AND (o.mime_type,o.byte_size,o.content_sha256)=(m.mime_type,m.byte_size,m.content_sha256)
    ORDER BY m.id FOR UPDATE OF m`,[accountId,mediaIds]);
  if (assets.rowCount !== mediaIds.length) throw new CommandError("CONFLICT");
  await replaceRecommendationMedia(client,accountId,id,mediaIds);
}

export async function recommendExperience(actor:CommandActor,command:unknown,pool:Pool):Promise<RecommendExperienceResult> {
  const parsed = recommendExperienceCommand.safeParse(command);
  if (!parsed.success) throw new CommandError("INVALID_INPUT");
  const {requestId,...payload} = parsed.data;
  const {list,subject,provider,place,mediaIds,note,sourceUrl,selfGuided} = payload;
  const binding = `SELECT b.account_id FROM initial_account_bindings b
    JOIN account_memberships m USING(account_id,user_id)
    JOIN creator_accounts a ON a.id=b.account_id
    WHERE b.user_id=$1 AND m.role='owner' AND a.status='active'`;
  const accountId:string = (await pool.query(binding,[actor.userId])).rows[0]?.account_id;
  if (!accountId) throw new CommandError("FORBIDDEN");
  const selectedProvider = provider && "profileId" in provider ? provider.profileId : null;
  const expectedVersions:Record<string,number> = {};
  if ("listId" in list) expectedVersions.list = list.expectedRevision;
  if ("targetId" in subject) expectedVersions.subject = subject.expectedRevision;

  try {
    return await runCommand({
      pool, actor, operation:"experience.recommend", scopeId:accountId, requestId, payload, expectedVersions,
      async authorize(client) {
        if ((await client.query(binding,[actor.userId])).rows[0]?.account_id !== accountId)
          throw new CommandError("FORBIDDEN");
        if (!(await client.query(`SELECT FROM phase1_subject_state WHERE mode='enforce'`)).rowCount) throw new CommandError("UNAVAILABLE");
      },
      // The command action is the recommendation ID. Store the exact list in
      // the receipt so a later membership can never substitute another path.
      async readResult({client,actionId},{resultRef,revision}) {
        const {rows:[row]} = await client.query(`SELECT l.target_id FROM live_endorsements l
          JOIN collections c ON c.id=l.collection_id JOIN recommendations r ON r.id=l.recommendation_id
          WHERE c.id=$1 AND r.id=$2 AND c.account_id=$3 AND r.account_id=$3
            AND c.category='experiences' AND c.visibility='private' AND c.publication_state='draft'
            AND c.archived_at IS NULL AND r.archived_at IS NULL AND NOT c.is_sample AND NOT r.is_sample`,
        [resultRef,actionId,accountId]);
        if (!row) throw new CommandError("NOT_FOUND");
        return recommendExperienceResult.parse({targetId:row.target_id,recommendationId:actionId,listId:resultRef,revision});
      },
    },{
      logins:[actor.userId], accounts:selectedProvider ? [selectedProvider] : [],
      categories:[{accountId,category:"experiences"},...(place ? [{accountId,category:"places" as const}] : [])],
    },async ({client,actionId}) => {
      let listId:string;
      if ("listId" in list) {
        listId = list.listId;
        const {rows:[existing]} = await client.query(`SELECT revision FROM collections
          WHERE id=$1 AND account_id=$2 AND category='experiences' AND archived_at IS NULL AND NOT is_sample
            AND visibility='private' AND publication_state='draft' FOR UPDATE`,[listId,accountId]);
        if (!existing) throw new CommandError("NOT_FOUND");
        if (Number(existing.revision) !== list.expectedRevision) throw new CommandError("CONFLICT");
      } else {
        const {rows:[created]} = await client.query(`INSERT INTO collections
          (account_id,category,title,slug,visibility,publication_state,display_order)
          SELECT $1,'experiences',$2,$3,'private','draft',coalesce(max(display_order)+1,0)
          FROM collections WHERE account_id=$1 AND category='experiences' RETURNING id`,
        [accountId,list.title,"experience-"+actionId]);
        listId = created.id;
      }
      const {activityId,targetId} = await createSubject(client,actor,accountId,subject);
      await client.query(`INSERT INTO recommendations(id,account_id,entity_id,category,publication_state,note)
        VALUES ($1,$2,$3,'experiences','draft',$4)`,[actionId,accountId,activityId,noteFromText(note)]);
      await client.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
        SELECT $1,$2,$3,'experiences',coalesce(max(display_order)+1,0) FROM collection_items WHERE collection_id=$1`,
      [listId,actionId,accountId]);
      await writeSubject(client,accountId,actionId,activityId,targetId,listId);
      await client.query("SELECT public.phase1_recommend_context($1,$2,$3,$4,$5,$6)",
        [accountId,actionId,place ?? null,provider ?? null,sourceUrl ?? null,selfGuided ?? null]);
      await attachPhotos(client,accountId,actionId,mediaIds ?? []);
      await applyParentConnections(client,{...actor,accountId},"recommendation",actionId,payload.connections);
      const {rows:[result]} = await client.query("UPDATE collections SET revision=revision+1, updated_at=now() WHERE id=$1 RETURNING revision",[listId]);
      return {resultRef:listId,revision:Number(result.revision)};
    });
  } catch (error) {
    if (["23505","23503","23514"].includes((error as {code?:string}).code ?? "")) throw new CommandError("CONFLICT");
    throw error;
  }
}
