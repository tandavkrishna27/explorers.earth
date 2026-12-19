import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import type {
  AccountRecord, ContentDetail, ContentFilter, ContentPage, HistoryFilter, HistoryPage, InspectionPurpose, InspectionScope,
  HoldFilter, HoldPage, LookupGroups, LookupInput, PrivateProfile, PublicResult, PublicTarget, UserRecord,
} from "../../shared/admin/records";
import { adminAuthority, type AdminContext } from "./context";
import { withAdminTx } from "./db";
import { AdminError, type AdminEndpoint } from "./endpoints";
import {
  checked, contentInput, detailInput, historyInput, holdInput, inspectionDeadline, lookupInput, openInput,
  parseSearch, publicDestination, scopeInput, targetInput, userId,
} from "./records/inputs";
import { InspectionStore } from "./records/scopes";
import { loadAdminImage, type ImageMetadata, type ReadOnlyMedia } from "./records/media";

type Policy = { publicOrigin: string; privateInspection: boolean; media?: ReadOnlyMedia };
type Read = "lookup" | "account" | "user" | "account_history" | "user_history" | "public" |
  "open" | "close" | "profile" | "content" | "holds" | "detail" | "media_authorize" | "media_read" | "avatar_authorize" | "avatar_read";

let policy: Readonly<Policy> | undefined;
let scopes = new InspectionStore();

export function configureRecordReads(value: Policy) {
  const url = new URL(value.publicOrigin);
  if (url.origin !== value.publicOrigin || (url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["127.0.0.1","localhost","[::1]"].includes(url.hostname)))) {
    throw new Error("Invalid public origin");
  }
  policy = Object.freeze({...value});
  scopes = new InspectionStore();
}

function configured(): Readonly<Policy> {
  if (!policy) throw new AdminError(503,"records_unavailable");
  return policy;
}

function inspectionEnabled() {
  if (configured().privateInspection !== true) throw new AdminError(403,"inspection_disabled");
}

function released(ctx: AdminContext, scope: InspectionScope, started: number) {
  inspectionEnabled();
  scopes.require(ctx,scope.id,scope.accountId);
  if (ctx.signal.aborted || ctx.now.getTime()+performance.now()-started >= Date.parse(scope.expiresAt)) {
    scopes.forget(ctx,scope.id);
    throw new AdminError(403,"inspection_expired");
  }
}

async function read<T>(ctx: AdminContext, operation: Read, input: object, scope?: InspectionScope): Promise<T> {
  configured();
  const started = performance.now();
  if (scope && operation !== "close") released(ctx,scope,started);
  const filter = scope ? {...input,accountId:scope.accountId,purpose:scope.purpose,
    scope:createHash("sha256").update(scope.id).digest("hex")} : input;
  const result = await withAdminTx(ctx, async tx => {
    // A short directory read can spend its statement budget compiling the
    // full search plan. Scope this to the lookup transaction, even on a pool.
    if (operation === "lookup") await tx.query("SET LOCAL jit = off");
    await tx.query("SET LOCAL TIME ZONE 'UTC'");
    const response = await tx.query<{data:T & {error?: string}}>(
      "SELECT ops.read_admin_records($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS data",
      [...adminAuthority(ctx).parameters,operation,JSON.stringify(filter)]);
    return response.rows[0]?.data;
  });
  if (!result) throw new AdminError(503,"records_unavailable");
  // SQL returns expected non-disclosures as codes. Map them only after
  // commit so transaction failures can never be treated as empty data.
  if (result.error === "not_found") throw new AdminError(404,"not_found");
  if (result.error === "stale_record") throw new AdminError(409,"stale_record");
  if (result.error === "verification_required") throw new AdminError(403,"verification_required");
  if (result.error === "response_too_large") throw new AdminError(413,"response_too_large");
  if (result.error) throw new AdminError(503,"records_unavailable");
  if (scope && operation !== "close") released(ctx,scope,started);
  return result;
}

export async function lookup(ctx: AdminContext, input: LookupInput): Promise<LookupGroups> {
  const {query,...filters} = checked(lookupInput,input);
  return read(ctx,"lookup",{...filters,...parseSearch(query,configured().publicOrigin)});
}

type RecordKind = "account" | "user";
function validatedId(kind: RecordKind, id: string) {
  return kind === "account" ? checked(z.uuid(),id).toLowerCase() : checked(userId,id);
}

export async function readRecord<K extends RecordKind>(ctx: AdminContext, kind: K, id: string):
  Promise<K extends "account" ? AccountRecord : UserRecord> {
  const target = validatedId(kind,id);
  scopes.leave(ctx,kind === "account" ? target : undefined);
  return read(ctx,kind,{id:target});
}

export async function readActivity(ctx: AdminContext, kind: RecordKind, id: string, filters: HistoryFilter): Promise<HistoryPage> {
  return read(ctx,kind==="account" ? "account_history" : "user_history",
    {...checked(historyInput,filters),id:validatedId(kind,id)});
}

export async function openInspection(ctx: AdminContext, accountId: string, purpose: InspectionPurpose): Promise<InspectionScope> {
  inspectionEnabled();
  const request = checked(openInput,{accountId,purpose});
  const scope = scopes.open(ctx,request.accountId.toLowerCase(),request.purpose,inspectionDeadline(ctx));
  try {
    const {expiresAt} = await read<{expiresAt:string}>(ctx,"open",{},scope);
    return scopes.constrain(ctx,scope.id,Date.parse(expiresAt));
  } catch (error) {
    scopes.forget(ctx,scope.id);
    throw error;
  }
}

export async function closeInspection(ctx: AdminContext, id: string) {
  const {inspectionId} = checked(scopeInput,{inspectionId:id});
  let scope: InspectionScope;
  try { scope = scopes.require(ctx,inspectionId); }
  catch { return {closed:true}; }
  // Deny subsequent item requests even when the close receipt cannot commit.
  scopes.forget(ctx,scope.id);
  await read(ctx,"close",{},scope);
  return {closed:true};
}

export async function readPrivateProfile(ctx: AdminContext, inspectionId: string): Promise<PrivateProfile> {
  return read(ctx,"profile",{},scopes.require(ctx,checked(scopeInput,{inspectionId}).inspectionId));
}

const avatarInput = z.strictObject({accountId:z.uuid(),mediaId:z.uuid()});
export async function readAvatar(ctx: AdminContext, input: unknown) {
  const target = checked(avatarInput,input);
  const storage = configured().media;
  if (!storage) throw new AdminError(503,"media_unavailable");
  const expected = await read<ImageMetadata>(ctx,"avatar_authorize",target);
  return loadAdminImage(storage,target.accountId.toLowerCase(),target.mediaId.toLowerCase(),expected,() =>
    read<ImageMetadata>(ctx,"avatar_read",target));
}

const mediaInput = scopeInput.extend({mediaId:z.uuid()});
export async function readMedia(ctx: AdminContext, input: unknown) {
  const started = performance.now();
  const {inspectionId,mediaId} = checked(mediaInput,input);
  const scope = scopes.require(ctx,inspectionId);
  released(ctx,scope,started);
  const storage = configured().media;
  if (!storage) throw new AdminError(503,"media_unavailable");
  const expected = await read<ImageMetadata>(ctx,"media_authorize",{mediaId},scope);
  const image = await loadAdminImage(storage,scope.accountId,mediaId.toLowerCase(),expected,() =>
    read<ImageMetadata>(ctx,"media_read",{mediaId},scope));
  released(ctx,scope,started);
  return image;
}

export async function readContent(ctx: AdminContext, filters: ContentFilter): Promise<ContentPage> {
  const {query,itemId,inspectionId,cursor,...options} = checked(contentInput,filters);
  const scope = inspectionId ? scopes.require(ctx,inspectionId,options.accountId) : undefined;
  if (!scope) scopes.leave(ctx,options.accountId);
  const search = {...options, id:itemId?.toLowerCase(), ...parseSearch(query??"",configured().publicOrigin)};
  const binding = JSON.stringify([ctx.environment,ctx.sessionId,ctx.sessionGeneration,scope?.id,search]);
  // Use the same server-resolved session proof passed to the SQL reader.
  const [, , , , sessionProof] = adminAuthority(ctx).parameters;
  const seal = (offset:string) => offset + "." + createHmac("sha256",sessionProof).update(binding).update(":" + offset).digest("hex");
  const offset = cursor?.split(".")[0];
  if (offset !== undefined && seal(offset) !== cursor) throw new AdminError(422,"invalid_cursor");
  const page = await read<ContentPage>(ctx,"content",{...search,cursor:offset},scope);
  return page.next ? {...page,next:seal(page.next)} : page;
}

export async function readHolds(ctx: AdminContext, input: unknown): Promise<HoldPage> {
  // Panel reads can race account navigation. They must never open, use or close an inspection.
  const filters: HoldFilter = checked(holdInput,input);
  return read(ctx,"holds",filters);
}

export async function readDetail(ctx: AdminContext, input: z.infer<typeof detailInput>): Promise<ContentDetail> {
  const {inspectionId,...target} = checked(detailInput,input);
  const scope = inspectionId ? scopes.require(ctx,inspectionId,target.accountId) : undefined;
  return read(ctx,"detail",target,scope);
}

export async function publicView(ctx: AdminContext, target: PublicTarget): Promise<PublicResult> {
  const input = checked(targetInput,target);
  scopes.clear(ctx);
  const {path,...report} = await read<Omit<PublicResult,"url"|"qrUrl">&{path:string|null}>(ctx,"public",input);
  return {...report,...publicDestination(configured().publicOrigin,report.guestVisible ? path : null)};
}

function verifyInspection(ctx: AdminContext,input: unknown) {
  const {inspectionId}=input as {inspectionId?:string};
  if(inspectionId){
    inspectionEnabled();
    scopes.require(ctx,inspectionId);
  }
}

export const recordEndpoints: AdminEndpoint[] = [
  {method:"POST",path:"/lookup",handler:(ctx,input)=>lookup(ctx,checked(lookupInput,input))},
  {method:"GET",path:"/accounts/:id",handler:(ctx,_,params)=>readRecord(ctx,"account",params.id)},
  {method:"GET",path:"/users/:id",handler:(ctx,_,params)=>readRecord(ctx,"user",params.id)},
  {method:"POST",path:"/accounts/:id/activity",handler:(ctx,input,p)=>readActivity(ctx,"account",p.id,checked(historyInput,input))},
  {method:"POST",path:"/users/:id/activity",handler:(ctx,input,p)=>readActivity(ctx,"user",p.id,checked(historyInput,input))},
  {method:"POST",path:"/inspections",handler:async(ctx,input)=>{
    const {accountId,purpose} = checked(openInput,input);
    return openInspection(ctx,accountId,purpose);
  }},
  {method:"POST",path:"/inspections/close",handler:(ctx,input)=>closeInspection(ctx,checked(scopeInput,input).inspectionId)},
  {method:"POST",path:"/inspections/profile",beforeSend:verifyInspection,handler:(ctx,input)=>readPrivateProfile(ctx,checked(scopeInput,input).inspectionId)},
  {method:"POST",path:"/inspections/media",beforeSend:verifyInspection,handler:readMedia},
  {method:"POST",path:"/avatar",handler:readAvatar},
  {method:"POST",path:"/holds/query",handler:readHolds},
  {method:"POST",path:"/content/query",beforeSend:verifyInspection,handler:(ctx,input)=>readContent(ctx,checked(contentInput,input))},
  {method:"POST",path:"/content/detail",beforeSend:verifyInspection,handler:(ctx,input)=>readDetail(ctx,checked(detailInput,input))},
  {method:"POST",path:"/content/visibility",handler:(ctx,input)=>publicView(ctx,checked(targetInput,input))},
  {method:"POST",path:"/public-view",handler:(ctx,input)=>publicView(ctx,checked(targetInput,input))},
];
