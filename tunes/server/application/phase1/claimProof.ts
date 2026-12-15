import {createHash} from "node:crypto";
import {z} from "zod";
import {CommandError} from "./command";
import type {ClaimAttempt} from "../../../shared/phase1/claims";

const verified=z.strictObject({
  purpose:z.literal("profile-claim"),issuer:z.string().min(1).max(128),subjectDigest:z.string().regex(/^[a-f0-9]{64}$/),
  proofId:z.uuid(),userId:z.string().min(1),claimId:z.uuid(),accountId:z.uuid(),publicationId:z.uuid(),
  revision:z.int().positive(),issuedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
});

export type TrustedClaim=z.infer<typeof verified>;
// Only an injected, independently authenticated identity service resolves these
// opaque references. Its response must come from verified provider credentials.
export interface ClaimProvider {
  issuer:string;
  resolve:(reference:string,signal:AbortSignal)=>Promise<TrustedClaim|null>;
}
export const fingerprint=(ref:string)=>createHash("sha256").update("profile-claim\0"+ref).digest("hex");

export async function resolveProof(provider:ClaimProvider,ref:string,userId:string,claim:ClaimAttempt){
  let raw:unknown;
  const signal=AbortSignal.timeout(5000);
  try {
    raw=await Promise.race([provider.resolve(ref,signal),new Promise<never>((_,reject)=>{
      signal.addEventListener("abort",()=>reject(new Error("Claim verification timeout")),{once:true});
    })]);
  }
  catch {throw new CommandError("UNAVAILABLE");}
  const result=verified.safeParse(raw);
  if(!result.success) throw new CommandError("NOT_FOUND");
  const proof=result.data;
  if(proof.issuer!==provider.issuer || proof.userId!==userId || proof.claimId!==claim.id ||
    proof.accountId!==claim.accountId || proof.publicationId!==claim.publicationId ||
    proof.revision!==claim.revision) throw new CommandError("NOT_FOUND");
  // PostgreSQL checks the clock under lock and consumes the proof exactly once.
  return {...proof,proofDigest:fingerprint(ref)};
}
