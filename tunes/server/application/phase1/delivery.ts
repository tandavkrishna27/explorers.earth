import type { CommandTx } from "./command";

type Recipient =
  | {loginId:string; channel:"bell"|"email"}
  | {invitationId:string; generation:number; channel:"email"};

type Change = {
  eventId:string;
  targetId:string;
  revision:number;
  type:"invitation"|"approval"|"cancellation"|"schedule"|"request"|"access"|"ended_early";
  recipients:readonly Recipient[];
};

/** The command transaction owns both the receipt and all resulting deliveries. */
export async function enqueue(tx:CommandTx, change:Change):Promise<void> {
  const {eventId,targetId,revision,type,recipients} = change;
  await tx.client.query("SELECT public.phase1_enqueue($1,$2,$3,$4,$5,$6::jsonb)",
    [tx.actionId,eventId,targetId,revision,type,JSON.stringify(recipients)]);
}
