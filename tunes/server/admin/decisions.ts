import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import type { DecisionInput, DecisionPreview, DecisionReceipt } from "../../shared/admin/contracts";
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
const change = z.discriminatedUnion("type",[
  z.strictObject({type:z.literal("edit_profile"),displayName:text.trim().min(1).max(200),bio:text.trim().max(5000).nullable()}),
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
const review = z.strictObject(fields);
const confirmation = text.min(1).max(200);
const confirmed = z.strictObject({...fields,previewId:uuid,confirmation});
const instant = z.iso.datetime({offset:true});
const previewResult = z.strictObject({
  requestKey:uuid, previewId:uuid, expiresAt:instant, confirmation, summary:text.min(1),
});
const receiptResult = z.strictObject({
  requestKey:uuid, target, at:instant, receiptId:uuid.nullable(), outcome:z.string().regex(/^[a-z][a-z0-9_]*$/),
  state:z.enum(["previewed","pending","applied","rejected","cancelled","expired"]),
});
const errors = {not_found:404, stale_record:409, invalid_input:422, verification_required:403, conflict:409, expired:409};
const unavailable = () => new AdminError(503,"decisions_unavailable");

export function createDecisions(command:Pool, keys:AuthKeys) {
  validateKeys(keys);
  const digestKey = Buffer.from(keys.pins[keys.pinVersion],"hex");

  function prepare(input:z.infer<typeof review>) {
    const {requestKey,action,target,reasonCode,change,explanation} = input;
    if (change.type !== action) throw new AdminError(422,"invalid_input");
    const base = {requestKey,action,target,reasonCode,change} satisfies Pick<DecisionInput,
      "requestKey"|"action"|"target"|"reasonCode"|"change">;
    // Only normalized fields, in fixed order. Confirmation and the server's
    // random preview identifiers must not change the digest on retries.
    const frozen = JSON.stringify({...base,explanation});
    const digest = createHmac("sha256",digestKey)
      .update("ops/v1:"+keys.environment+":actions.request_digest:"+action+":").update(frozen).digest("hex");
    return {payload:{...base,digest},frozen};
  }

  async function run<T extends DecisionPreview | DecisionReceipt>(
    ctx:AdminContext, mode:"preview"|"commit"|"receipt", payload:{requestKey:string}, schema:z.ZodType<T>,
  ):Promise<T> {
    if (ctx.environment !== keys.environment || ctx.signal.aborted) throw new AdminError(403,"DENIED");
    const args = [...adminAuthority(ctx).parameters,mode,JSON.stringify(payload)];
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
    if (!parsed.success || parsed.data.requestKey !== payload.requestKey) throw unavailable();
    return parsed.data;
  }

  async function preview(ctx:AdminContext, input:unknown):Promise<DecisionPreview> {
    const parsed = checked(review,input);
    const {payload,frozen} = prepare(parsed);
    const actionId = randomUUID();
    const ciphertext = seal(keys,"actions.preview_ciphertext",actionId,frozen).toString("hex");
    const noteCiphertext = parsed.explanation
      ? seal(keys,"actions.explanation_ciphertext",actionId,parsed.explanation).toString("hex") : undefined;
    const request = {...payload,actionId,ciphertext,noteCiphertext};
    return run(ctx,"preview",request,previewResult);
  }

  async function commit(ctx:AdminContext, input:unknown):Promise<DecisionReceipt> {
    const parsed = checked(confirmed,input);
    const {payload} = prepare(parsed);
    const request = {...payload,previewId:parsed.previewId,confirmation:parsed.confirmation};
    const result = await run(ctx,"commit",request,receiptResult);
    if (result.target.id !== payload.target.id || result.target.version !== payload.target.version) throw unavailable();
    return result;
  }

  async function receipt(ctx:AdminContext, requestKey:string):Promise<DecisionReceipt> {
    return run(ctx,"receipt",{requestKey:checked(uuid,requestKey)},receiptResult);
  }

  const endpoints:AdminEndpoint[] = [
    {method:"POST",path:"/actions/preview",handler:preview},
    {method:"POST",path:"/actions/commit",handler:commit},
    {method:"GET",path:"/actions/:requestKey",handler:(ctx,_,params)=>receipt(ctx,params.requestKey)},
  ];
  return {preview,commit,receipt,endpoints};
}
