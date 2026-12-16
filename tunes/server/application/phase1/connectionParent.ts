import type {Pool,PoolClient} from "pg";
import type {ConnectionEdits} from "../../../shared/phase1/connections";
import {CommandError,type CommandActor} from "./command";
import {applyConnections} from "./connections";

export type ConnectionActor=CommandActor & {accountId:string};
type Parent="recommendation"|"collection";

export async function parentTarget(db:Pick<Pool,"query">,actor:ConnectionActor|null,kind:Parent,parentId:string) {
  const {rows:[row]}=await db.query(
    "SELECT public.phase1_policy($1,$2,$3,$4,NULL)->>'targetId' AS id",
    [kind,parentId,actor?.userId??null,actor?.sessionId??null]);
  if(!row?.id) throw new CommandError("NOT_FOUND");
  return row.id as string;
}

// Run inside the parent's command, before its receipt is completed. Session
// credentials stay out of the persistent request digest.
export async function applyParentConnections(client:PoolClient,actor:ConnectionActor|undefined,
  kind:Parent,parentId:string,edits:ConnectionEdits|undefined) {
  if(!edits) return;
  if(!actor) throw new CommandError("FORBIDDEN");
  const target=await parentTarget(client,actor,kind,parentId);
  await applyConnections(client,actor,target,edits);
}
