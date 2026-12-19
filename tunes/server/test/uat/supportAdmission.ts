import type { IncomingMessage } from "node:http";
import type { createSupport, SupportCaller } from "../../application/support";
import { checkProof } from "../../admin/auth/requireFounder";
import { readToken, type Sessions } from "../../admin/auth/sessions";
import type { createInbox } from "../../admin/inbox";
import { z } from "zod";

const requesterProof = z.strictObject({intent: z.string().max(160)});
const founderProof = z.strictObject({
  scope: z.uuid(), sessionId: z.uuid(), generation: z.string().regex(/^[1-9][0-9]{0,18}$/),
  csrf: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export function requesterSupportAdmission(
  service: Pick<ReturnType<typeof createSupport>,"probeChat">,
  lookup: (request: IncomingMessage) => Promise<Extract<SupportCaller,{userId:string}> | null>,
) {
  return (request: IncomingMessage, auth: unknown) => {
    const proof = requesterProof.safeParse(auth);
    if (!proof.success) return null;
    return async (previous?: string) => {
      const caller = await lookup(request);
      return caller ? service.probeChat(caller,proof.data.intent,previous) : null;
    };
  };
}

export function founderSupportAdmission(
  sessions: Pick<Sessions,"resolve">,
  inbox: Pick<ReturnType<typeof createInbox>,"probeChat">,
) {
  return (request: IncomingMessage, auth: unknown) => {
    const proof = founderProof.safeParse(auth);
    if (!proof.success) return null;
    const token = readToken(request);
    if (!token) return null;
    return async () => {
      const live = await sessions.resolve(token);
      if (!live || live.session.environment !== "test" || !live.session.capabilities.includes("support")) return null;
      const {scope,sessionId,generation,csrf} = proof.data;
      checkProof(live,sessionId,generation,csrf);
      return inbox.probeChat(live.ctx,scope);
    };
  };
}
