import type { Pool } from "pg";
import { z } from "zod";
import { adminAuthority, type AdminContext } from "./context";
import { AdminError, type AdminEndpoint } from "./endpoints";

const commandKey = z.string().uuid();
const operationType = z.enum(["publish", "withdraw"]);
const inputs = {
  preview: z.strictObject({ requestKey: commandKey, operation: operationType }),
  commit: z.strictObject({ requestKey: commandKey, previewId: commandKey,
    confirmation: z.string().min(3).max(30), rightsConfirmed: z.literal(true).optional() }),
  receipt: z.strictObject({ requestKey: commandKey }),
};
const preview = z.object({
  previewId: commandKey, expiresAt: z.iso.datetime({ offset: true }), operation: operationType,
  username: z.string(), displayName: z.string(), accountType: z.string(), bio: z.string().nullable(),
  source: z.string(), attribution: z.string(), publicationId: commandKey.nullable().optional(),
});
const receipt = z.object({
  requestKey: commandKey, operation: operationType, publicationId: commandKey, accountId: commandKey,
  draftId: commandKey, revision: z.number().int().positive(), username: z.string(),
  rightsConfirmed: z.literal(true).optional(), source: z.string().optional(), attribution: z.string().optional(),
});
const commandErrors = new Map<string, number>([
  ["unavailable", 404], ["invalid_input", 422], ["conflict", 409], ["expired", 409],
  ["verification_required", 403],
]);

export function seedPilotEndpoints(command: Pick<Pool, "query">): AdminEndpoint[] {
  const invoke = async (ctx: AdminContext, mode: keyof typeof inputs, value: unknown) => {
    if (ctx.environment !== "production" || ctx.signal.aborted) throw new AdminError(403, "forbidden");
    const input = inputs[mode].safeParse(value);
    if (!input.success) throw new AdminError(422, "invalid_input");
    const { parameters } = adminAuthority(ctx);
    let result: unknown;
    try {
      const { rows } = await command.query<{ result: unknown }>(
        "SELECT ops.admin_seed_pilot($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS result",
        [...parameters, mode, JSON.stringify(input.data)],
      );
      result = rows[0]?.result;
    } catch (error) {
      if (["28000", "42501"].includes((error as { code?: string }).code ?? "")) throw new AdminError(403, "forbidden");
      throw new AdminError(503, "seeding_unavailable");
    }
    const error = z.object({ error: z.string() }).safeParse(result);
    if (error.success) {
      const status = commandErrors.get(error.data.error);
      if (status) throw new AdminError(status, error.data.error);
    }
    const output = (mode === "preview" ? preview : receipt).safeParse(result);
    if (!output.success) throw new AdminError(503, "seeding_unavailable");
    return output.data;
  };

  return (["preview", "commit", "receipt"] as const).map(mode => ({
    method: "POST",
    path: "/seed-pilot/" + mode,
    handler: (ctx, value) => invoke(ctx, mode, value),
  }));
}
