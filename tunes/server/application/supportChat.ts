import { z } from "zod";
import type { ChatMessage } from "../../shared/admin/support";
import { openSupport, type SupportKeys } from "./supportCrypto";

const sealedMessage=z.strictObject({
  id:z.uuid(),envelopeId:z.uuid(),kind:z.enum(["requester","reply","note"]),
  at:z.iso.datetime({offset:true}),version:z.number().int().positive(),edited:z.boolean(),
  body:z.string().regex(/^(?:[a-f0-9]{2})+$/),
});
const state=z.enum(["open","closed"]);
export const requesterChatPage=z.strictObject({
  state,messages:z.array(sealedMessage.refine(message=>message.kind!=="note")).max(25),more:z.boolean(),
});
const deliveryPosition=z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine(value=>value.length<19||value<="9223372036854775807");
export const requesterChatDelivery=requesterChatPage.extend({
  position:deliveryPosition,snapshot:z.boolean(),pending:z.boolean(),retainedAfter:z.iso.datetime({offset:true}),
});
export const founderChatPage=z.strictObject({
  state,messages:z.array(sealedMessage).max(25),more:z.boolean(),
  id:z.uuid().nullable(),version:z.number().int().positive(),anchor:z.uuid().nullable(),
  openIssues:z.number().int().nonnegative().max(21),
});
export const founderChatList=z.strictObject({
  chats:z.array(z.strictObject({id:z.uuid(),name:z.string(),activeAt:z.iso.datetime({offset:true})})).max(25),
  more:z.boolean(),
});

export function revealChatMessages(keys:SupportKeys,messages:z.infer<typeof sealedMessage>[]):ChatMessage[] {
  return messages.map(({envelopeId,body,...message})=>({
    ...message,
    body:openSupport(keys,message.edited?"support_chat_revisions.body_ciphertext":"support_chat_messages.body_ciphertext",
      envelopeId,Buffer.from(body,"hex")),
  }));
}
