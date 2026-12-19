import { createHmac, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { categoryKeys, createCollectionSchema } from "../../shared/explorersContract";
import { seal, type AuthKeys } from "./auth/keys";
import { readRetainedContentRevision, sealContentRevision, type CollectionRevision, type RecommendationRevision } from "./contentHistory";
import { adminAuthority, type AdminContext } from "./context";
import { AdminError, type AdminEndpoint } from "./endpoints";
import { checked } from "./records/inputs";

const uuid = z.uuid().toLowerCase();
const version = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= "9223372036854775807");
const text = z.string().regex(/^[^\u0000\uD800-\uDFFF]*$/u);
const stamp = z.iso.datetime({offset:true});
const contentCategorySchema = z.enum(categoryKeys);
const target = z.strictObject({ accountId:uuid, id:uuid, type:z.enum(["list","guide","recommendation"]) });
const publication = z.enum(["draft","published"]);
const rating = z.number().int().min(1).max(10).nullable();
const decisionFields = target.extend({
  version, requestKey:uuid, reason:z.enum(["correction","support","moderation"]),
  change:z.discriminatedUnion("type",[
    z.strictObject({type:z.literal("edit"),title:text.trim().min(1).max(200),description:text.trim().max(5000).nullable()}),
    z.strictObject({type:z.literal("edit_rating"),rating}),
    z.strictObject({type:z.literal("archive")}),
    z.strictObject({type:z.literal("create"),category:contentCategorySchema,title:text,slug:text,description:text.nullable()})
      .refine(({category,title,slug,description}) => (category!=="places" || slug!=="map") &&
        createCollectionSchema.safeParse({category,title,slug,description}).success)
      .transform(change => ({...change,title:change.title.trim()})),
    z.strictObject({type:z.literal("undo_create"),revisionId:uuid}),
    z.discriminatedUnion("entry",[
      z.strictObject({type:z.literal("populate"),entry:z.literal("game"),recommendationId:uuid,recommendationVersion:version}),
      z.strictObject({type:z.literal("populate"),entry:z.literal("section"),title:text.trim().min(1).max(200),
        description:text.trim().max(2000).nullable()}),
    ]),
    z.strictObject({type:z.literal("unpublish")}),
    z.strictObject({type:z.literal("publish")}),
    z.strictObject({type:z.literal("undo"),revisionId:uuid}),
  ]),
});
function validChange(input:z.infer<typeof decisionFields>) {
  if (input.change.type==="populate") return input.type===(input.change.entry==="section" ? "guide" : "list");
  if (input.change.type==="create") return input.type===(input.change.category==="guides" ? "guide" : "list");
  return input.type === "recommendation"
    ? input.change.type === "edit_rating" || input.change.type === "undo"
    : input.change.type !== "edit_rating";
}
const decision = decisionFields.refine(validChange);
const confirmation = decisionFields.extend({previewId:uuid,confirmation:text.min(1).max(200)}).refine(validChange);
const statusResult = z.object({
  id:uuid, version, archived:z.boolean(), publication:publication.optional(),
  rating:rating.optional(), canPublish:z.boolean().optional(), canUnpublish:z.boolean().optional(),
  draftEntry:z.enum(["game","section"]).nullable().optional(),
  availableGames:z.array(z.object({id:uuid,version,title:text})).max(25).optional(),
  undo:z.object({revisionId:uuid,expiresAt:stamp,creation:z.literal(true).optional()}).nullable(),
});
const previewResult = z.object({requestKey:uuid,previewId:uuid,expiresAt:stamp,confirmation:text,summary:text,
  entryTitle:text.optional(),targetTitle:text.optional(),targetSlug:text.optional(),targetCategory:contentCategorySchema.optional(),rating:rating.optional()});
const receiptResult = z.object({requestKey:uuid,actionId:uuid,state:z.literal("applied"),id:uuid.optional(),version,archived:z.boolean(),publication:publication.optional(),revisionId:uuid.nullable().optional(),rating:rating.optional()});
const preparedResult = z.union([
  z.object({receipt:receiptResult}),
  z.object({actionId:uuid,capturedAt:stamp,snapshot:z.unknown().optional(),undoCiphertext:z.string().regex(/^(?:[a-f0-9]{2})+$/).nullable().optional()}),
]);
const snapshotHeader = z.object({target,revision:version,record:z.record(z.string(),z.unknown())});
const restoreFields = z.object({title:text,description:text.nullable(),archived_at:stamp.nullable(),publication_state:publication.optional(),visibility:z.enum(["private","public"]).optional()});
const restoreRating = z.object({user_rating:rating});
const failureCodes: Readonly<Record<string,number>> = {
  not_found:404, stale_record:409, conflict:409, expired:409, invalid_input:422, verification_required:403,
};
const unavailable = () => new AdminError(503,"content_actions_unavailable");

export function createContentActions(pool:Pool,keys:AuthKeys): AdminEndpoint[] {
  if (keys.environment!=="test" || process.env.NODE_ENV!=="test") throw Error("Content actions unavailable");
  const digestKey = Buffer.from(keys.pins[keys.pinVersion],"hex");

  function freeze(input:z.infer<typeof decision>) {
    const {accountId,id,type,version,requestKey,change,reason} = input;
    const fields = {accountId,id,type,version,requestKey,change,reason};
    const frozen = JSON.stringify(fields);
    const digest = createHmac("sha256",digestKey).update("ops/v1:test:content-actions:").update(frozen).digest("hex");
    return {args:{...fields,digest},frozen};
  }

  async function query<T>(
    client:Pool | PoolClient,ctx:AdminContext,mode:string,payload:object,shape:z.ZodType<T>,creation=false,
  ): Promise<T> {
    if (ctx.environment!=="test" || ctx.signal.aborted) throw new AdminError(403,"DENIED");
    const recommendation = "type" in payload && payload.type === "recommendation";
    const statement = creation
      ? "SELECT ops.admin_content_creation($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS value"
      : recommendation
      ? "SELECT ops.admin_recommendation_rating_action($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS value"
      : "SELECT ops.admin_content_action($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS value";
    const body = mode === "locate" && "eventId" in payload ? {eventId:payload.eventId} : payload;
    const rows = await client.query<{value:unknown}>(
      statement,[...adminAuthority(ctx).parameters,mode,JSON.stringify(body)],
    ).catch((cause:{code?:string}) => {
      if (cause.code==="28000") throw new AdminError(401,"SESSION_REQUIRED");
      if (["40001","40P01","23505","23514","55P03"].includes(cause.code??"")) throw new AdminError(409,"conflict");
      throw unavailable();
    });
    const value=rows.rows[0]?.value;
    if (value && typeof value==="object" && "error" in value && typeof value.error==="string" &&
      Object.hasOwn(failureCodes,value.error)) throw new AdminError(failureCodes[value.error],value.error);
    const result=shape.safeParse(value);
    if (!result.success || rows.rowCount!==1 || ctx.signal.aborted) throw unavailable();
    return result.data;
  }

  async function preview(ctx:AdminContext,raw:unknown) {
    const input=checked(decision,raw);
    const {args,frozen}=freeze(input);
    const actionId=randomUUID();
    const ciphertext=seal(keys,"actions.preview_ciphertext",actionId,frozen).toString("hex");
    const isCreation=input.change.type==="create" || input.change.type==="undo_create";
    const result=await query(pool,ctx,"preview",{...args,actionId,ciphertext},previewResult,isCreation);
    if (result.requestKey!==input.requestKey) throw unavailable();
    return result;
  }

  async function commit(ctx:AdminContext,raw:unknown) {
    const input=checked(confirmation,raw);
    const {args}=freeze(input);
    const request={...args,previewId:input.previewId,confirmation:input.confirmation};
    const isCreation=input.change.type==="create" || input.change.type==="undo_create";
    const client=await pool.connect().catch(()=>{throw unavailable();});
    let discard=false;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='4s'; SET LOCAL lock_timeout='750ms'; SET LOCAL idle_in_transaction_session_timeout='4s'");
      const prepared=await query(client,ctx,"prepare",request,preparedResult,isCreation);
      let receipt:z.infer<typeof receiptResult>;
      if ("receipt" in prepared) {
        receipt=prepared.receipt;
      } else if (input.change.type==="create") {
        const revisionId=randomUUID();
        const encrypted=seal(keys,"content_revisions.before_ciphertext",revisionId,JSON.stringify({
          absent:true,target:{accountId:input.accountId,id:input.id,type:input.type},
        }));
        receipt=await query(client,ctx,"apply",{...request,revisionId,beforeCiphertext:encrypted.toString("hex")},receiptResult,true);
      } else if (input.change.type==="undo_create" || input.change.type==="populate") {
        receipt=await query(client,ctx,"apply",request,receiptResult,isCreation);
      } else {
        const at=new Date(prepared.capturedAt);
        const selected={accountId:input.accountId,id:input.id,type:input.type};
        if (input.change.type==="undo") {
          if (!prepared.undoCiphertext) throw new AdminError(409,"conflict");
          const before=readRetainedContentRevision(keys,input.change.revisionId,Buffer.from(prepared.undoCiphertext,"hex"),selected,at);
          const restore=selected.type === "recommendation"
            ? restoreRating.safeParse(before.record)
            : restoreFields.safeParse(before.record);
          if (!restore.success) throw unavailable();
          receipt=await query(client,ctx,"apply",{...request,before:restore.data},receiptResult);
        } else {
          const check=snapshotHeader.safeParse(prepared.snapshot);
          if (!check.success || check.data.target.id!==selected.id || check.data.target.accountId!==selected.accountId
            || check.data.target.type!==selected.type || check.data.revision!==input.version
            || (selected.type === "recommendation" && !restoreRating.safeParse(check.data.record).success)) throw unavailable();
          const revisionId=randomUUID();
          const {encrypted}=sealContentRevision(keys,revisionId,prepared.snapshot as CollectionRevision | RecommendationRevision,at);
          receipt=await query(client,ctx,"apply",{...request,revisionId,beforeCiphertext:encrypted.toString("hex")},receiptResult);
        }
      }
      if (receipt.requestKey!==input.requestKey || (isCreation && receipt.id!==input.id) || ctx.signal.aborted) throw unavailable();
      if ((await client.query("COMMIT")).command!=="COMMIT") throw unavailable();
      return receipt;
    } catch (error) {
      try { await client.query("ROLLBACK"); }
      catch { discard=true; }
      if (error instanceof AdminError) throw error;
      throw unavailable();
    } finally { client.release(discard); }
  }

  async function lookup<T>(ctx:AdminContext,mode:"locate" | "status",input:{type?:string},shape:z.ZodType<T>) {
    try { return await query(pool,ctx,mode,input,shape); }
    catch (error) {
      if (!(error instanceof AdminError) || error.status!==404 || input.type==="recommendation") throw error;
      return query(pool,ctx,mode,input,shape,true);
    }
  }

  return [
    {method:"POST",path:"/content/history/locate",handler:(ctx,input)=>
      lookup(ctx,"locate",checked(z.strictObject({eventId:uuid,type:z.literal("recommendation").optional()}),input),target)},
    {method:"POST",path:"/content/history/status",handler:async(ctx,input)=>{
      const selected=checked(target,input);
      const result=await lookup(ctx,"status",selected,statusResult);
      if (result.id!==selected.id) throw unavailable();
      return result;
    }},
    {method:"POST",path:"/content/history/preview",handler:preview},
    {method:"POST",path:"/content/history/commit",handler:commit},
  ];
}
