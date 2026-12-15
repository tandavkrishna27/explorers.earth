import {isPublicSeedUrl} from "../../shared/admin/seedEvidence";
import type { Pool } from "pg";
import { z } from "zod/v3";
import type { ClientContext, SeedRef, SeedWrite } from "../../shared/admin/seeding";

export type { ClientContext } from "../../shared/admin/seeding";

const uuid = z.string().uuid().toLowerCase();
const client = z.object({
  clientId: uuid,
  environment: z.literal("test"),
  scopes: z.array(z.string()).refine(scopes => scopes.includes("seed:write")),
});
const text = (limit: number) => z.string().trim().min(1).max(limit).refine(value => !value.includes("\0"));

const source = z.object({
  field: z.string().max(100).regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/),
  url: z.string().max(2048).refine(isPublicSeedUrl),
}).strict();

export const seedProfileSchema = z.object({
    accountType: z.enum(["personal", "creator", "business"]),
    name: text(120),
    username: text(64).optional(),
    bio: text(2000).optional(),
    sources: z.array(source).min(1).max(32),
  }).strict();

const write = z.object({
  requestKey: uuid,
  runId: uuid,
  externalKey: z.string().regex(/^[a-zA-Z0-9._:-]{1,160}$/),
  expectedRevision: z.number().int().min(0).max(2147483646),
  payload: seedProfileSchema,
}).strict() satisfies z.ZodType<SeedWrite>;

const failure = z.enum(["conflict", "forbidden", "invalid_input", "stale_record"]);
const outcome = z.union([
  z.object({ error: failure }).strict(),
  z.object({ draftId: uuid, revision: z.number().int().positive().max(2147483647) }).strict(),
]);

export class SeedDraftError extends Error {
  constructor(readonly code: z.infer<typeof failure> | "unavailable" | "review" | "existing" | "blocked") {
    super(code);
    this.name = "SeedDraftError";
  }
}

export function validateSeedClient(ctx:ClientContext) {
  const auth = client.safeParse(ctx);
  if (process.env.NODE_ENV !== "test" || !auth.success) throw new SeedDraftError("forbidden");
  return auth.data.clientId;
}

export function validateSeedWrite(ctx:ClientContext,request:SeedWrite) {
  const clientId=validateSeedClient(ctx);
  const input = write.safeParse(request);
  if (!input.success) throw new SeedDraftError("invalid_input");
  return {clientId,input:input.data};
}

// Internal persistence only. External submissions must use prepareDraft.
export function createSeedDrafts(pool: Pick<Pool,"query">) {
  return {
    async saveDraft(ctx: ClientContext, request: SeedWrite): Promise<SeedRef> {
      const {clientId,input}=validateSeedWrite(ctx,request);
      let result: unknown;
      try {
        const { rows } = await pool.query<{ result: unknown }>(
          "SELECT ops.save_seed_draft($1::uuid,$2::jsonb) AS result",
          [clientId, JSON.stringify(input)],
        );
        if (rows.length === 1) result = rows[0].result;
      } catch {
        throw new SeedDraftError("unavailable");
      }
      const parsed = outcome.safeParse(result);
      if (!parsed.success) throw new SeedDraftError("unavailable");
      if ("error" in parsed.data) throw new SeedDraftError(parsed.data.error);
      return parsed.data;
    },
  };
}
