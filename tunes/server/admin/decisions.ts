import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import type { DecisionInput, DecisionPreview, DecisionReceipt, HoldReviewResult, VisibilityVerification } from "../../shared/admin/contracts";
import { handleRuleViolations } from "../../shared/explorersReservedHandles";
import { seal, validateKeys, type AuthKeys } from "./auth/keys";
import { adminAuthority, type AdminContext } from "./context";
import { AdminError, type AdminEndpoint } from "./endpoints";
import { checked } from "./records/inputs";

const uuid = z.uuid().toLowerCase();
const revision = z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine(value => value.length < 19 || value <= "9223372036854775807");
const target = z.strictObject({type:z.literal("account"),id:uuid,version:revision});
// PostgreSQL JSON rejects NUL and unpaired surrogates. Keep the creator limits
// and username policy, but accept only the fields each review actually covers.
const text = z.string().regex(/^[^\u0000\uD800-\uDFFF]*$/u);
const editProfile = z.strictObject({type:z.literal("edit_profile"),displayName:text.trim().min(1).max(200),bio:text.trim().max(5000).nullable()});
const change = z.discriminatedUnion("type",[
  editProfile,
  z.strictObject({type:z.literal("change_type"),accountType:z.enum(["Personal","Creator","Business"])}),
  z.strictObject({type:z.literal("change_handle"),handle:text.trim().toLowerCase().refine(v => !handleRuleViolations(v).length)}),
  z.strictObject({type:z.literal("verify")}),
  z.strictObject({type:z.literal("revoke_verification")}),
]);
const fields = {
  requestKey:uuid, action:z.enum(["edit_profile","change_type","change_handle","verify","revoke_verification"]),
  target, reasonCode:z.enum(["support","correction","moderation","verification"]),
  change, explanation:text.trim().min(1).max(500).optional(),
};
const moderationTarget = z.strictObject({
  type:z.enum(["profile","list","guide","recommendation"]),id:uuid,version:revision,
});
const moderationFields = {
  ticket:z.strictObject({id:uuid,version:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)}).optional(),
  ...fields, action:z.enum(["hide","restore"]), target:moderationTarget, reasonCode:z.literal("moderation"),
  change:z.discriminatedUnion("type",[
    z.strictObject({type:z.literal("hide"),accountId:uuid,notice:z.literal("under_review")}),
    z.strictObject({type:z.literal("restore"),accountId:uuid,holdId:uuid,holdVersion:revision}),
  ]),
};
const review = z.union([z.strictObject(fields),z.strictObject(moderationFields)]);
const confirmation = text.min(1).max(200);
const proof = {previewId:uuid,confirmation};
const confirmed = z.union([z.strictObject({...fields,...proof}),z.strictObject({...moderationFields,...proof})]);
const correctionFields = {...fields,action:z.literal("edit_profile"),change:editProfile,reasonCode:z.enum(["support","correction"])};
const correction = z.strictObject(correctionFields);
const confirmedCorrection = z.strictObject({...correctionFields,...proof});
const instant = z.iso.datetime({offset:true});
const previewResult = z.strictObject({
  requestKey:uuid, previewId:uuid, expiresAt:instant, confirmation, summary:text.min(1),
});
const receiptResult = z.strictObject({
  requestKey:uuid, target:z.union([target,moderationTarget]), at:instant, receiptId:uuid.nullable(), outcome:z.string().regex(/^[a-z][a-z0-9_]*$/),
  state:z.enum(["previewed","pending","applied","rejected","cancelled","expired"]),
});
const verifyInput = z.strictObject({actionId:uuid});
const verifyResult = z.strictObject({actionId:uuid,verified:z.boolean(),guestVisible:z.boolean()});
const holdInput = z.strictObject({requestKey:uuid,version:revision,reasonCode:z.literal("moderation")});
const holdResult = z.strictObject({id:uuid,version:revision,reviewDueAt:instant});
type Mode = "preview" | "commit" | "receipt" | "receipt_all" | "verify_visibility" | "review_hold";
const errors = {not_found:404, stale_record:409, invalid_input:422, verification_required:403, conflict:409, expired:409};
const unavailable = () => new AdminError(503,"decisions_unavailable");

export function createDecisions(command:Pool, keys:AuthKeys, moderation=false, profileOnly=false) {
  validateKeys(keys);
  if (moderation && (keys.environment !== "test" || process.env.NODE_ENV === "production")) {
    throw Error("Moderation unavailable");
  }
  if (profileOnly && (moderation || keys.environment !== "production")) throw Error("Profile corrections unavailable");
  const basePath = profileOnly ? "/profile-corrections" : "/actions";
  const digestKey = Buffer.from(keys.pins[keys.pinVersion],"hex");

  function prepare(input:z.infer<typeof review>) {
    const {requestKey,action,target,reasonCode,change,explanation} = input;
    if (change.type !== action) throw new AdminError(422,"invalid_input");
    if (change.type === "hide" || change.type === "restore") {
      if (!moderation || (target.type === "profile" && target.id !== change.accountId)) {
        throw new AdminError(422,"invalid_input");
      }
    }
    const base = {requestKey,action,target,reasonCode,change,...("ticket" in input && input.ticket ? {ticket:input.ticket} : {})} satisfies Pick<DecisionInput,
      "requestKey"|"action"|"target"|"reasonCode"|"change"|"ticket">;
    // Only normalized fields, in fixed order. Confirmation and the server's
    // random preview identifiers must not change the digest on retries.
    const frozen = JSON.stringify({...base,explanation});
    const digest = createHmac("sha256",digestKey)
      .update("ops/v1:"+keys.environment+":actions.request_digest:"+action+":").update(frozen).digest("hex");
    return {payload:{...base,digest},frozen};
  }

  async function run<T>(
    ctx:AdminContext, mode:Mode, payload:object, schema:z.ZodType<T>, matches:(response:T)=>boolean,
  ):Promise<T> {
    if (ctx.environment !== keys.environment || ctx.signal.aborted) throw new AdminError(403,"DENIED");
    const args = [...adminAuthority(ctx).parameters,profileOnly ? `profile_${mode}` : mode,JSON.stringify(payload)];
    const result = await command.query<{result:unknown}>(
      "SELECT ops.admin_decision($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS result",args,
    ).catch((error:{code?:string}) => {
      if (error?.code === "28000") throw new AdminError(401,"SESSION_REQUIRED");
      if (["23505","40001","40P01"].includes(error?.code ?? "")) throw new AdminError(409,"conflict");
      throw unavailable();
    });
    if (ctx.signal.aborted || result.rows.length !== 1) throw unavailable();
    const value = result.rows[0].result;
    if (value && typeof value === "object" && "error" in value &&
        typeof value.error === "string" && Object.hasOwn(errors,value.error)) {
      throw new AdminError(errors[value.error as keyof typeof errors],value.error);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success || !matches(parsed.data)) throw unavailable();
    return parsed.data;
  }

  async function preview(ctx:AdminContext, input:unknown):Promise<DecisionPreview> {
    const parsed = checked(profileOnly ? correction : review,input);
    const {payload,frozen} = prepare(parsed);
    const actionId = randomUUID();
    const ciphertext = seal(keys,"actions.preview_ciphertext",actionId,frozen).toString("hex");
    const noteCiphertext = parsed.explanation
      ? seal(keys,"actions.explanation_ciphertext",actionId,parsed.explanation).toString("hex") : undefined;
    const request = {...payload,actionId,ciphertext,noteCiphertext};
    return run(ctx,"preview",request,previewResult,row => row.requestKey === request.requestKey);
  }

  async function commit(ctx:AdminContext, input:unknown):Promise<DecisionReceipt> {
    const parsed = checked(profileOnly ? confirmedCorrection : confirmed,input);
    const {payload} = prepare(parsed);
    const request = {...payload,previewId:parsed.previewId,confirmation:parsed.confirmation};
    return run(ctx,"commit",request,receiptResult,row =>
      row.requestKey === request.requestKey && row.target.type === request.target.type &&
      row.target.id === request.target.id && row.target.version === request.target.version);
  }

  async function receipt(ctx:AdminContext, requestKey:string):Promise<DecisionReceipt> {
    const key = checked(uuid,requestKey);
    return run(ctx,moderation ? "receipt_all" : "receipt",{requestKey:key},receiptResult,row =>
      row.requestKey === key && (moderation || row.target.type === "account"));
  }

  async function verifyVisibility(ctx:AdminContext, input:unknown):Promise<VisibilityVerification> {
    if (!moderation) throw new AdminError(404,"not_found");
    const request = checked(verifyInput,input);
    return run(ctx,"verify_visibility",request,verifyResult,row => row.actionId === request.actionId);
  }

  async function reviewHold(ctx:AdminContext, id:string, input:unknown):Promise<HoldReviewResult> {
    if (!moderation) throw new AdminError(404,"not_found");
    const request = {id:checked(uuid,id),...checked(holdInput,input)};
    return run(ctx,"review_hold",request,holdResult,row => row.id === request.id);
  }

  const endpoints:AdminEndpoint[] = [
    {method:"POST",path:basePath+"/preview",handler:preview},
    {method:"POST",path:basePath+"/commit",handler:commit},
    {method:"GET",path:basePath+"/:requestKey",handler:(ctx,_,params)=>receipt(ctx,params.requestKey)},
  ];
  if (moderation) endpoints.push(
    {method:"POST",path:"/moderation/verify",handler:verifyVisibility},
    {method:"POST",path:"/holds/:id/review",handler:(ctx,input,params)=>reviewHold(ctx,params.id,input)},
  );
  return {preview,commit,receipt,verifyVisibility,reviewHold,endpoints};
}
