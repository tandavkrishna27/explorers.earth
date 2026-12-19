import { z } from "zod/v3";
import type { Pool } from "pg";
import type { ClientContext, SeedRef, ValidationReport } from "../../shared/admin/seeding";
import {seedContentSchema} from "../../shared/admin/seedContent";
import {SeedDraftError, seedProfileSchema, validateSeedClient} from "./seedDrafts";

const empty={lists:[],guides:[]};
const refSchema=z.object({draftId:z.string().uuid(),revision:z.number().int().positive().max(2147483647)}).strict();
const issues=(error:z.ZodError)=>error.issues.map(issue=>({
  path:issue.path.join("."),message:issue.code==="custom"?issue.message:"Invalid or missing field",
}));

export function parseContent(value:unknown) {
  // Bound work before parsing unions or writing JSONB. Leave room for JSONB formatting.
  try {
    if (Buffer.byteLength(JSON.stringify(value),"utf8")>1024*1024) throw new Error();
  } catch {
    return {success:false as const,errors:[{path:"content",message:"Expected a JSON document up to 1 MiB"}]};
  }
  const parsed=seedContentSchema.safeParse(value);
  if(!parsed.success) return {success:false as const,errors:issues(parsed.error)};
  if (Buffer.byteLength(JSON.stringify(parsed.data),"utf8")>1024*1024) {
    return {success:false as const,errors:[{path:"content",message:"Normalized edition exceeds 1 MiB"}]};
  }
  return {success:true as const,data:parsed.data};
}

export function validateContent(value:unknown):ValidationReport {
  const parsed=parseContent(value);
  return {valid:parsed.success,errors:parsed.success?[]:parsed.errors};
}

// Run again on the stored immutable revision before submitting it for review.
// Missing content on pre-SEED3 drafts means a legitimate profile-only edition.
export function createSeedContent(pool:Pool,ctx:ClientContext) {
  const clientId=validateSeedClient(ctx);
  async function validateEdition(ref:SeedRef):Promise<ValidationReport>{
    const parsed=refSchema.safeParse(ref);
    if (!parsed.success) throw new SeedDraftError("invalid_input");
    const result=await pool.query(`
      SELECT e.payload, c.document,
        (SELECT jsonb_agg(jsonb_build_object('field',s.field_path,'url',s.source_url) ORDER BY ordinal)
         FROM ops.seed_sources s WHERE s.client_id=e.client_id AND s.draft_id=e.draft_id AND s.revision=e.revision) AS sources
      FROM ops.seed_editions e JOIN ops.seed_clients a ON a.id=e.client_id
      LEFT JOIN ops.seed_content c USING(client_id,draft_id,revision)
      WHERE e.client_id=$1 AND e.draft_id=$2 AND e.revision=$3
        AND a.environment='test' AND a.write_enabled AND a.revoked_at IS NULL`,
      [clientId,parsed.data.draftId,parsed.data.revision]).catch(()=>{throw new SeedDraftError("unavailable");});
    if(result.rowCount!==1) throw new SeedDraftError("forbidden");
    const row=result.rows[0];
    const profile=seedProfileSchema.safeParse({...row.payload,sources:row.sources});
    const errors=validateContent(row.document ?? empty).errors;
    if(!profile.success) errors.push(...issues(profile.error).map(issue=>({...issue,path:"profile."+issue.path})));
    return {valid:errors.length===0,errors};
  }
  return {validateEdition};
}
