import { permits, type Policy } from "./phase1/access";
import type { CommandActor } from "./phase1/command";
import { acquireLocks } from "./phase1/locks";
import { lockContentCategories } from "../db/explorers-content-lock";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Actor } from "./actor";
import { authorizeOperation, AuthorizationError } from "./authorization";
import type { MediaDto, RequestContext } from "../../shared/explorersContract";
import { MediaAccountInactive, MediaRepository } from "../repositories/mediaRepository";
import { resolveObjectStorage, type ObjectStorage } from "../services/objectStorage";

// "collection" is a list cover. 0024 has always allowed the stored purpose, 0030 requires
// a cover's asset to carry exactly it, and collection_media is the slot - only the upload
// allowlist was narrower, so no client could set a list cover at all. Ticket 5.1 needs it
// for the location-list thumbnail the share, QR and city surfaces read.
//
// "guide" is a photo on an itinerary stop, and it had exactly the same gap: 0024 has always
// allowed the stored purpose and nothing else could ever set it. It is deliberately its own
// purpose rather than reusing "collection", because a guide's cover and the photos inside
// its sections live in different tables under different guards, and one purpose for both
// would let a section photo be attached as a list cover. Ticket 5.3.
export type MediaUploadInput = { purpose: "profile" | "background" | "feed" | "recommendation" | "collection" | "guide"; filename: string;
  mimeType: string; length: number; bytes: Buffer; alternativeText?: string | null; caption?: string | null };
export type AuthorizedMediaObject = { key: string; mimeType: string; length: number; bytes: Buffer;
  sha256: string;
  /** Attached to something published, so these bytes are servable to anyone. */
  publicAttachment: boolean };
/** code is the API error code: a specific reason for a type, size or unreadable-file
 * refusal (UAT MED-X01), otherwise the generic INVALID_INPUT. */
export class MediaInputError extends Error {
  constructor(message: string, readonly code: string = "INVALID_INPUT") { super(message); }
}
export class MediaUnavailable extends Error {}

const limits: Record<MediaUploadInput["purpose"], number> = { profile: 5 * 1024 * 1024,
  background: 5 * 1024 * 1024, feed: 10 * 1024 * 1024,recommendation:5*1024*1024,collection:5*1024*1024,guide:5*1024*1024 };

function sniff(bytes: Buffer): string | undefined {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP") return "image/webp";
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString("ascii",0,6))) return "image/gif";
  if (bytes.length >= 12 && bytes.toString("ascii",4,8)==="ftyp") return "video/mp4";
  return undefined;
}

const imageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** The reason an upload is refused, or null when it is acceptable. */
export function mediaUploadProblem(input: MediaUploadInput): { code: string; message: string } | null {
  const limit = limits[input.purpose];
  if (!Object.hasOwn(limits,input.purpose) || !limit) return { code: "INVALID_INPUT", message: "Invalid media upload" };
  if (!/^[\w. -]{1,255}$/.test(input.filename)) return { code: "INVALID_INPUT", message: "Invalid file name" };
  const allowed = input.purpose === "feed" ? [...imageTypes, "video/mp4"] : imageTypes;
  if (!allowed.includes(input.mimeType)) return { code: "UNSUPPORTED_MEDIA_TYPE",
    message: input.purpose === "feed" ? "Use a JPEG, PNG, WebP or GIF image, or an MP4 video" : "Use a JPEG, PNG, WebP or GIF image" };
  if (Buffer.isBuffer(input.bytes) && input.bytes.length > limit)
    return { code: "MEDIA_TOO_LARGE", message: `File is too large. The limit is ${limit / (1024 * 1024)} MB` };
  if (!Buffer.isBuffer(input.bytes) || input.length !== input.bytes.length || input.length < 1 || sniff(input.bytes) !== input.mimeType)
    return { code: "UNREADABLE_MEDIA", message: "The file could not be read as the image it claims to be. Try exporting it again" };
  return null;
}

type MediaScope = {actor:CommandActor;targetId:string;experienceCatalog?:boolean};

// Read the exact attachment and its policy in the same database snapshot.
async function collectionPolicy(db:Pick<Pool,"query">,scope:MediaScope,op:"edit"|"read",id?:string,purpose="collection"){
  const {actor,targetId}=scope;
  const {rows:[row]}=await db.query<{policy:Policy}>(`
    WITH requested AS MATERIALIZED (SELECT public.phase1_policy('target',$1,$2,$3,NULL) AS p)
    SELECT p AS policy FROM requested WHERE p->>'kind'='collection' AND ($4::uuid IS NULL OR
      EXISTS (SELECT FROM collection_media cm WHERE $5='collection' AND cm.slot='cover'
        AND cm.collection_id=(p->>'parentId')::uuid AND cm.account_id=(p->>'ownerId')::uuid AND cm.media_id=$4)
      OR EXISTS (SELECT FROM guide_section_photos ph JOIN guide_sections gs ON gs.id=ph.section_id AND gs.account_id=ph.account_id
        WHERE $5='guide' AND gs.archived_at IS NULL AND gs.collection_id=(p->>'parentId')::uuid
        AND ph.account_id=(p->>'ownerId')::uuid AND ph.media_id=$4))`,
    [targetId,actor.userId,actor.sessionId,id??null,purpose]);
  if (!row || !permits(row.policy,actor,op,{scoped:true}) &&
      !(op==="read" && permits(row.policy,actor,"edit",{scoped:true}))) throw new MediaUnavailable();
  return row.policy;
}

async function checkAttachment(db:Pool,scope:MediaScope,record:{purpose:string;id:string;account_id:string}) {
  if(scope.experienceCatalog && record.purpose==="experience"){
    const {catalogCoverGate}=await import("./phase1/catalog");
    const allowed=await db.query(`SELECT FROM public.experience_media m
      JOIN public.experience_entity_details d ON d.target_id=m.parent_id
      JOIN public.media_assets asset ON asset.id=m.media_id
      JOIN public.creator_accounts a ON a.id=m.account_id
      WHERE d.target_id=$1 AND m.media_id=$2 AND ${catalogCoverGate}`,[scope.targetId,record.id]);
    if(!allowed.rowCount) throw new MediaUnavailable();
    return;
  }
  const p=await collectionPolicy(db,scope,"read",record.id,record.purpose);
  if(p.ownerId!==record.account_id) throw new MediaUnavailable();
}

async function releaseGate(gate:PoolClient, accountId:string, locked:boolean) {
  let discard=false;
  if (locked) await gate.query("SELECT pg_advisory_unlock(44024,hashtext($1))", [accountId])
    .catch(() => { discard=true; });
  gate.release(discard);
}

export class MediaService {
  private readonly repo: MediaRepository;
  constructor(private readonly db: Pool, private readonly storage: ObjectStorage = resolveObjectStorage()) {
    this.repo = new MediaRepository(db);
  }

  /** Borrow an already reserved session between transactions. Upload reservation,
   * cleanup and ready transitions still use their normal short transactions; the
   * caller retains responsibility for releasing its connection. */
  usingConnection(connection: PoolClient): MediaService {
    const query=connection.query.bind(connection);
    const borrowed={query,release:()=>undefined} as unknown as PoolClient;
    return new MediaService({query,connect:async()=>borrowed} as unknown as Pool,this.storage);
  }

  /** Bounded retry for metadata retained after a failed object deletion. */
  async retryPendingDeletes(accountId: string): Promise<boolean> {
    const gate = await this.db.connect();
    let locked = false;
    try {
      locked = (await gate.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(44024,hashtext($1)) AS locked", [accountId])).rows[0]?.locked === true;
      if (locked) await this.usingConnection(gate).sweepLocked(accountId);
      return locked;
    } finally {
      await releaseGate(gate, accountId, locked);
    }
  }

  private async sweepLocked(accountId: string): Promise<void> {
    for (const candidate of await this.repo.abandoned(accountId, this.storage.environment)) {
      if (candidate.status === "ready") await this.repo.markDelete(candidate.id, accountId);
      else await this.repo.markUploadForCleanup(candidate.id);
    }
    for (const item of await this.repo.pendingDeletes(accountId, this.storage.environment)) {
      if (item.object_key !== this.storage.environment + "/" + accountId + "/" + item.id) continue;
      try { await this.storage.delete(item.object_key, item.storage_version_id); await this.repo.finalizeDelete(item.id); }
      catch { /* keep the pending row for the next local cleanup pass */ }
    }
  }

  /** readyWrite performs database-only receipt work in the ready transaction;
   * remote storage has already completed before that transaction begins. */
  createMediaOwned(actor: Actor, input: MediaUploadInput, context: RequestContext,
    readyWrite?: (db: PoolClient, media: MediaDto) => Promise<void>): {completion: Promise<MediaDto>; settlement: Promise<void>} {
    if (!this.storage.putOwned) {
      const completion = Promise.reject<MediaDto>(new MediaUnavailable("Owned storage settlement unavailable"));
      completion.catch(() => undefined);
      return { completion, settlement: Promise.resolve() };
    }
    let complete!: (media: MediaDto) => void;
    let fail!: (reason: unknown) => void;
    const completion = new Promise<MediaDto>((resolve,reject) => {complete=resolve;fail=reject;});
    const nativeStorage = this.storage;
    const storage: ObjectStorage = {
      environment:nativeStorage.environment,
      get:nativeStorage.get.bind(nativeStorage),delete:nativeStorage.delete.bind(nativeStorage),
      put:async(key,bytes)=>{
        const operation=nativeStorage.putOwned!(key,bytes,5000);
        try { return await operation.completion; }
        catch(error) {
          // Caller returns while the original writer still owns its DB gate.
          // Existing createMedia compensation runs only after actual put settlement.
          fail(new MediaUnavailable("Storage unavailable"));
          await operation.settlement;
          throw error;
        }
      },
    };
    const work = new MediaService(this.db,storage).createMedia(actor,input,context,readyWrite);
    const settlement=work.then(value=>{complete(value);},error=>{fail(error);});
    // Observe rejection even when a caller is still waiting for admission metadata.
    completion.catch(()=>undefined);
    return {completion,settlement};
  }
  async createMedia(actor: Actor, input: MediaUploadInput, _context: RequestContext, readyWrite?: (db: PoolClient, media: MediaDto) => Promise<void>): Promise<MediaDto> {
    await authorizeOperation(this.db, actor, "media:create", actor.accountId);
    const verify = (db:PoolClient) => authorizeOperation(db,actor,"media:create",actor.accountId);
    return this.storeMedia(actor.accountId,input,async db=>{
      await acquireLocks(db,{logins:[actor.userId],accounts:[actor.accountId]});
      await verify(db);
    },verify,readyWrite);
  }

  async createScopedCover(actor:CommandActor, targetId:string, revision:number, input:MediaUploadInput) {
    if (input.purpose !== "collection" || !Number.isSafeInteger(revision) || revision<1)
      throw new MediaInputError("A cover and current revision are required");
    const scope={actor,targetId};
    const initial=await collectionPolicy(this.db,scope,"edit");
    if (!initial.category || initial.revision!==revision) throw new MediaUnavailable();
    const {ownerId,parentId,category}=initial;
    const dto=await this.storeMedia(ownerId,input,async db=>{
      await acquireLocks(db,{logins:[actor.userId],accounts:[ownerId]});
      await lockContentCategories(db,ownerId,[category]);
      await db.query("SELECT id FROM collections WHERE id=$1 AND account_id=$2 FOR UPDATE",[parentId,ownerId]);
      const p=await collectionPolicy(db,scope,"edit");
      if (p.ownerId!==ownerId || p.parentId!==parentId || p.category!==category || p.revision!==revision)
        throw new MediaUnavailable();
    },async(db,id)=>{
      const p=await collectionPolicy(db,scope,"edit",id);
      if (p.ownerId!==ownerId || p.parentId!==parentId) throw new MediaUnavailable();
    },async(db,media)=>{
      await db.query(`INSERT INTO collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)
        ON CONFLICT(collection_id,slot) DO UPDATE SET media_id=excluded.media_id`,[parentId,ownerId,media.id]);
      await db.query("UPDATE collections SET revision=revision+1,updated_at=now() WHERE id=$1",[parentId]);
      await collectionPolicy(db,scope,"edit",media.id);
    });
    return {...dto,url:dto.url+"?targetId="+targetId};
  }

  private async storeMedia(accountId:string,input:MediaUploadInput,check:(db:PoolClient)=>Promise<void>,
    recover:(db:PoolClient,id:string)=>Promise<void>,readyWrite?:(db:PoolClient,media:MediaDto)=>Promise<void>) {
    const problem = mediaUploadProblem(input);
    if (problem) throw new MediaInputError(problem.message, problem.code);
    const id = randomUUID();
    const key = `${this.storage.environment}/${accountId}/${id}`;
    const dto: MediaDto = { id, url: `/api/explorers/v1/media/${id}/content`, mimeType: input.mimeType,
      size: input.bytes.length, alternativeText: input.alternativeText ?? null, caption: input.caption ?? null };
    const hash = createHash("sha256").update(input.bytes).digest();
    // Keep a session advisory lock until the put and its metadata/compensation
    // settle. A terminal worker never sweeps a live writer's reservation.
    const gate = await this.db.connect();
    let uploadLocked = false;
    try {
      await gate.query("SELECT pg_advisory_lock(44024,hashtext($1))", [accountId]);
      uploadLocked = true;
      await this.usingConnection(gate).sweepLocked(accountId);
      try {
        await this.repo.reserve({ id, accountId, purpose: input.purpose, mimeType: input.mimeType,
          filename: input.filename, bytes: input.bytes, hash, key, environment: this.storage.environment }, gate, check);
      } catch (error) {
        if (error instanceof MediaAccountInactive) throw new AuthorizationError(403, "FORBIDDEN", "Account access is unavailable");
        throw error;
      }
      let versionId: string | undefined;
      try {
        versionId = (await this.storage.put(key, input.bytes)) || undefined;
        await this.repo.markReady(id, versionId, gate, readyWrite ? db => readyWrite(db, dto) : undefined, check);
      } catch (error) {
        // A lost COMMIT acknowledgement may already have persisted ready metadata
        // and the caller's receipt. Never compensate committed or uncertain work.
        let existing;
        try { existing = await this.repo.find(id,gate); } catch { throw new MediaUnavailable("Storage completion uncertain"); }
        if (existing?.status === "ready") {
          if (existing.account_id !== accountId || existing.storage_environment !== this.storage.environment
            || existing.object_key !== key || existing.purpose !== input.purpose || !existing.content_sha256.equals(hash))
            throw new MediaUnavailable("Storage completion uncertain");
          await recover(gate,id);
          return dto;
        }
        if (!existing || existing.status !== "uploading") throw new MediaUnavailable("Storage completion uncertain");
        // The reservation survives even if both cleanup and metadata finalization fail.
        await this.repo.markUploadForCleanup(id, versionId, gate).catch(() => undefined);
        try { await this.storage.delete(key, versionId); await this.repo.finalizeDelete(id, gate); }
        catch { /* durable reservation is retried by the cleanup pass */ }
        if (error instanceof AuthorizationError || error instanceof MediaUnavailable) throw error;
        throw new MediaUnavailable("Storage unavailable");
      }
      return dto;
    } finally {
      await releaseGate(gate, accountId, uploadLocked);
    }
  }

  async resolveMediaContent(actor: Actor | null, id: string, scope?:MediaScope): Promise<AuthorizedMediaObject> {
    const record = await this.repo.find(id);
    if (!record || record.status !== "ready" || record.storage_environment !== this.storage.environment) throw new MediaUnavailable("Media unavailable");
    const publicAttachment = !scope && record.purpose !== "claim-evidence" && await this.repo.isPublicAttachment(id);
    if (scope) await checkAttachment(this.db,scope,record);
    else if (!publicAttachment) {
      if (!actor || actor.accountId !== record.account_id) throw new MediaUnavailable("Media unavailable");
      try { await authorizeOperation(this.db, actor, "media:read", record.account_id); }
      catch { throw new MediaUnavailable("Media unavailable"); }
    }
    const bytes = await this.storage.get(record.object_key);
    // Storage can outlive publication/account/source replacement. No bytes or
    // cache validators leave this service until the current relation is checked.
    const current = await this.repo.find(id);
    if (!current || current.status !== "ready" || current.storage_environment !== this.storage.environment
      || current.purpose !== record.purpose || current.storage_version_id !== record.storage_version_id
      || Number(current.byte_size)!==bytes.length || !createHash("sha256").update(bytes).digest().equals(current.content_sha256)
      || current.account_id !== record.account_id || current.object_key !== record.object_key
      || current.mime_type !== record.mime_type || !current.content_sha256.equals(record.content_sha256))
      throw new MediaUnavailable("Media unavailable");
    const stillPublic = !scope && current.purpose !== "claim-evidence" && await this.repo.isPublicAttachment(id);
    if (scope) await checkAttachment(this.db,scope,current);
    else if (!stillPublic) {
      if (!actor || actor.accountId !== current.account_id) throw new MediaUnavailable("Media unavailable");
      try { await authorizeOperation(this.db, actor, "media:read", current.account_id); }
      catch { throw new MediaUnavailable("Media unavailable"); }
    }
    return { key: record.object_key, mimeType: record.mime_type, length: bytes.length, bytes,
      sha256: record.content_sha256.toString("hex"), publicAttachment: stillPublic };
  }

  async deleteMedia(actor: Actor, id: string, _context: RequestContext): Promise<void> {
    await authorizeOperation(this.db, actor, "media:delete", actor.accountId);
    await this.retryPendingDeletes(actor.accountId);
    const located = await this.repo.find(id);
    if (!located || located.storage_environment !== this.storage.environment ||
        located.object_key !== this.storage.environment + "/" + actor.accountId + "/" + id) throw new MediaUnavailable("Media unavailable");
    const record = await this.repo.markDelete(id, actor.accountId);
    if (!record || record.storage_environment !== this.storage.environment || record.object_key !== located.object_key) throw new MediaUnavailable("Media unavailable");
    try { await this.storage.delete(record.object_key, record.storage_version_id); await this.repo.finalizeDelete(id); }
    catch { /* pending_delete is retained for the bounded cleanup worker */ }
  }
}

export async function createMedia(db: Pool, actor: Actor, input: MediaUploadInput, context: RequestContext): Promise<MediaDto> {
  return new MediaService(db).createMedia(actor, input, context);
}
export async function deleteMedia(db: Pool, actor: Actor, id: string, context: RequestContext): Promise<void> {
  return new MediaService(db).deleteMedia(actor, id, context);
}
export async function resolveMediaContent(db: Pool, actor: Actor | null, id: string, scope?:MediaScope): Promise<AuthorizedMediaObject> {
  return new MediaService(db).resolveMediaContent(actor, id, scope);
}
