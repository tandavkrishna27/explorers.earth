import { z } from "zod";
import { withAdminTx } from "./db";
import { adminAuthority,type AdminContext } from "./context";
import { verifyStoredAddress,type AuthKeys } from "./auth/keys";
import { AdminError,type AdminEndpoint } from "./endpoints";

type AddressRow={
  id:string;verified_email_ciphertext:Buffer;verified_email_digest:Buffer;pin_key_version:number;
  approved_at:Date;last_sign_in_at:Date;
  sessions:{id:string;current:boolean;device:string;browser:string;startedAt:string;lastActivityAt:string;expiresAt:string}[];
  history:{event:string;at:string;outcome:string}[];
};
export async function loadSettings(ctx:AdminContext,keys:AuthKeys){
  return withAdminTx(ctx,async tx=>{
    const {rows:[row]}=await tx.query<AddressRow>("SELECT * FROM ops.workspace_access($1,$2,$3,$4,$5,$6,$7)",adminAuthority(ctx).parameters);
    if(!row||row.id!==ctx.grantId||!row.sessions?.some(s=>s.current))throw Error("Access unavailable");
    return {email:verifyStoredAddress(keys,row),approvedAt:row.approved_at.toISOString(),
      lastSignInAt:row.last_sign_in_at.toISOString(),sessions:row.sessions,history:row.history};
  });
}

const filterValue=z.string().trim().min(1).max(160).optional();
const auditQuery=z.strictObject({cursor:z.uuid().nullish(),filter:z.enum(["all","access","actions","support","pending"]).default("all"),
  target:filterValue,action:filterValue,outcome:filterValue,ticket:z.uuid().optional(),
  from:z.iso.datetime().optional(),to:z.iso.datetime().optional()})
  .refine(q=>!(q.from&&q.to&&Date.parse(q.to)<=Date.parse(q.from)));
export const auditEndpoint:AdminEndpoint={method:"POST",path:"/audit",async handler(ctx,input){
  const parsed=auditQuery.safeParse(input);
  if(!parsed.success)throw new AdminError(422,"INVALID_FILTER");
  const {filter,cursor,...fields}=parsed.data;
  const page=await withAdminTx(ctx,async tx=>{
    const {rows}=await tx.query("SELECT ops.workspace_audit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS page",
      [...adminAuthority(ctx).parameters,filter,cursor,fields]);
    return rows[0].page;
  });
  if(page.stale)throw new AdminError(409,"STALE_CURSOR");
  return page;
}};