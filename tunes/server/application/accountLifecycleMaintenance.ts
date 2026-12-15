import type { Pool } from "pg";
import type { ObjectStorage } from "../services/objectStorage";
import { DELETION_FEEDBACK_RETENTION_DAYS, deletionGraceElapsedSql } from "./accountDeletionGrace";
import { CONTENT_CATEGORIES, lockContentCategories } from "../db/explorers-content-lock";

export async function runAccountLifecycleMaintenance(pool: Pool, storage: ObjectStorage, batchSize = 25): Promise<number> {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error("Invalid maintenance batch size");
  await pool.query("SELECT purge_expired_account_recovery_proofs($1)", [batchSize]);
  await pool.query(`WITH due AS (SELECT id FROM application_command_receipts
    WHERE status IN ('completed','pending') AND replay_until<=clock_timestamp() ORDER BY replay_until,id LIMIT $1)
    UPDATE application_command_receipts r SET status='retired',response=NULL FROM due WHERE r.id=due.id`, [batchSize]);
  await pool.query(`WITH due AS (SELECT id FROM deletion_feedback WHERE reason IS NOT NULL
    AND created_at<=clock_timestamp()-interval '${DELETION_FEEDBACK_RETENTION_DAYS} days' ORDER BY created_at,id LIMIT $1)
    UPDATE deletion_feedback f SET reason=NULL,user_id=NULL,purged_at=clock_timestamp()
    FROM due WHERE f.id=due.id`, [batchSize]);

  // Release the canonical Music venue a pending deletion owns, so the boundary below no
  // longer applies to it. 6.1 made that boundary reachable by provisioning a mapping,
  // and without a release a Music owner's deletion request parks there forever.
  //
  // The release goes through migration 0042's sanctioned function, which proves the
  // venue is canonical and owned by a pending account deletion naming it before it
  // authorizes anything. Deliberately not done here: this code does not set
  // music.lifecycle_delete_authorized itself, because that is the control standing
  // between ordinary code and deleting a Music identity, and it belongs inside the
  // database's sanctioned surface rather than in maintenance.
  //
  // A failure leaves the mapping in place, so the boundary below still refuses the
  // deletion, which is the fail-closed direction. Only a canonical venue is released; a
  // legacy one carries a Strapi identity its own saga must retire.
  const releasable = await pool.query<{ operation_id: string; music_user_id: number }>(
    `SELECT o.id AS operation_id,mi.music_user_id FROM account_lifecycle_operations o
     JOIN creator_accounts a ON a.id=o.account_id
     JOIN account_music_identity mi ON mi.account_id=o.account_id
     JOIN users u ON u.id=mi.music_user_id
     WHERE o.kind='delete' AND o.state='pending' AND a.status='pending_deletion'
       AND ${deletionGraceElapsedSql("a")}
       AND u.strapi_user_document_id IS NULL AND u.strapi_account_document_id IS NULL
     ORDER BY o.created_at,o.id LIMIT $1`, [batchSize]);
  for (const venue of releasable.rows) {
    await pool.query("SELECT finalize_canonical_music_venue_deletion($1,$2,$3)",
      [venue.music_user_id, venue.operation_id, "canonical-account-deletion"])
      .catch(() => undefined);
  }

  // Music ownership is delivered in 6.1. Record that boundary once, then leave
  // these operations out of the claim window so they cannot starve other owners.
  await pool.query(`WITH blocked AS (SELECT o.id FROM account_lifecycle_operations o
    JOIN creator_accounts a ON a.id=o.account_id
    WHERE o.kind='delete' AND o.state='pending' AND a.status='pending_deletion'
      AND ${deletionGraceElapsedSql("a")}
      AND o.failure_code IS DISTINCT FROM $2
      AND EXISTS (SELECT 1 FROM account_music_identity mi WHERE mi.account_id=o.account_id)
    ORDER BY o.created_at,o.id LIMIT $1)
    UPDATE account_lifecycle_operations o SET failure_code=$2,
      updated_at=clock_timestamp() FROM blocked WHERE o.id=blocked.id`, [batchSize, "MUSIC_BOUNDARY_PENDING"]);

  const claimed = await pool.query<{ id: string; account_id: string; kind: "delete" | "retire_publisher" }>(`WITH due AS (
    SELECT o.id FROM account_lifecycle_operations o JOIN creator_accounts a ON a.id=o.account_id
    WHERE o.kind IN ('delete','retire_publisher') AND a.status='pending_deletion'
      AND ${deletionGraceElapsedSql("a")}
      AND NOT EXISTS (SELECT 1 FROM account_music_identity mi WHERE mi.account_id=o.account_id)
      AND (o.state='pending' OR (o.state='running' AND o.updated_at<clock_timestamp()-interval '10 minutes'))
    ORDER BY o.created_at,o.id LIMIT $1 FOR UPDATE OF o,a SKIP LOCKED)
    UPDATE account_lifecycle_operations o SET state='running',updated_at=clock_timestamp(),failure_code=NULL
    FROM due WHERE o.id=due.id RETURNING o.id,o.account_id,o.kind`, [batchSize]);
  for (const operation of claimed.rows) {
    try {
      const uploadGate = await pool.connect();
      let uploadLocked = false;
      try {
      uploadLocked = (await uploadGate.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(44024,hashtext($1)) AS locked", [operation.account_id])).rows[0].locked;
      if (!uploadLocked) throw new Error("MEDIA_UPLOAD_IN_FLIGHT");
      const mapping = await uploadGate.query("SELECT 1 FROM account_music_identity WHERE account_id=$1", [operation.account_id]);
      if (mapping.rowCount) throw new Error("MUSIC_BOUNDARY_PENDING");
      // An active put owns a durable reservation. The stale threshold exceeds
      // the bounded storage request; a crashed writer is converted to cleanup.
      const activeUploads = await uploadGate.query(`SELECT 1 FROM media_assets
        WHERE account_id=$1 AND status='uploading' AND created_at>clock_timestamp()-interval '10 minutes' LIMIT 1`,
      [operation.account_id]);
      if (activeUploads.rowCount) throw new Error("MEDIA_UPLOAD_IN_FLIGHT");
      await uploadGate.query(`UPDATE media_assets SET status='pending_delete',delete_requested_at=clock_timestamp(),
        updated_at=clock_timestamp() WHERE account_id=$1 AND status='uploading'
        AND created_at<=clock_timestamp()-interval '10 minutes'`, [operation.account_id]);
      const objects = await uploadGate.query<{ media_id: string; variant: string; object_key: string; storage_environment: string }>(
        `SELECT mo.media_id,mo.variant,mo.object_key,mo.storage_environment FROM media_objects mo
         JOIN media_assets ma ON ma.id=mo.media_id WHERE ma.account_id=$1 AND mo.deleted_at IS NULL
         ORDER BY mo.media_id,mo.variant`, [operation.account_id]);
      // Check the entire batch before deleting even the first object. A restored
      // variant may have a valid environment but belong to a different account.
      for (const object of objects.rows) {
        const prefix = storage.environment + "/" + operation.account_id + "/";
        if (object.storage_environment !== storage.environment ||
            !object.object_key.startsWith(prefix) ||
            (object.variant === "original" && object.object_key !== prefix + object.media_id))
          throw new Error("STORAGE_SCOPE_MISMATCH");
      }
      const db = uploadGate;
      const lockScope = async () => {
        await db.query("BEGIN");
        // Cascading taxonomy deletes must follow catalog -> account -> category order.
        await db.query("SELECT lock_explorers_taxonomy_catalog('people')");
        await db.query("SELECT lock_explorers_taxonomy_catalog('places')");
        await db.query("SELECT lock_explorers_taxonomy_catalog('apps')");
        await db.query("SELECT lock_explorers_taxonomy_catalog('books')");
        await db.query("SELECT lock_explorers_taxonomy_catalog('games')");
        await db.query("SELECT lock_explorers_taxonomy_catalog('products')");
        const account = await db.query<{ status: string; user_id: string }>(`SELECT a.status,m.user_id FROM creator_accounts a
          JOIN account_memberships m ON m.account_id=a.id AND m.role='owner'
          JOIN initial_account_bindings b ON b.account_id=a.id AND b.user_id=m.user_id
          WHERE a.id=$1 AND ${deletionGraceElapsedSql('a')} FOR UPDATE OF a,m,b`, [operation.account_id]);
        await lockContentCategories(db,operation.account_id,CONTENT_CATEGORIES);
        const active = await db.query("SELECT purge_prepared_at FROM account_lifecycle_operations WHERE id=$1 AND account_id=$2 AND kind=$3 AND (requested_by_user_id IS NULL OR requested_by_user_id=$4) AND state='running' FOR UPDATE", [operation.id,operation.account_id,operation.kind,account.rows[0]?.user_id]);
        const mappingNow = await db.query("SELECT 1 FROM account_music_identity WHERE account_id=$1", [operation.account_id]);
        if (!account.rows[0] || account.rows[0].status !== "pending_deletion" || !active.rowCount || mappingNow.rowCount)
          throw new Error("LIFECYCLE_CHANGED");
        return {userId:account.rows[0].user_id,prepared:!!active.rows[0].purge_prepared_at};
      };
      try {
        const scope = await lockScope();
        if (!scope.prepared) {
          // Guarded SQL capability purges owned content and cascades typed media,
          // membership and pin rows. It cannot delete active accounts or shared facts.
          await db.query("SELECT purge_explorers_account_content($1,$2)", [operation.account_id,operation.id]);
          await db.query("DELETE FROM profile_media WHERE account_id=$1", [operation.account_id]);
          await db.query("DELETE FROM profile_feed_items WHERE account_id=$1", [operation.account_id]);
          await db.query(`UPDATE media_assets SET status='pending_delete',delete_requested_at=clock_timestamp()
            WHERE account_id=$1 AND status IN ('ready','failed')`,[operation.account_id]);
          // Probe any incoming references, including deferred constraints, while
          // the original object keys and storage bytes are still recoverable.
          await db.query("SAVEPOINT media_probe");
          await db.query("DELETE FROM media_objects WHERE media_id IN (SELECT id FROM media_assets WHERE account_id=$1)",[operation.account_id]);
          await db.query("DELETE FROM media_assets WHERE account_id=$1",[operation.account_id]);
          await db.query("SET CONSTRAINTS ALL IMMEDIATE");
          await db.query("ROLLBACK TO SAVEPOINT media_probe");
          await db.query("RELEASE SAVEPOINT media_probe");
          await db.query("UPDATE account_lifecycle_operations SET purge_prepared_at=clock_timestamp() WHERE id=$1",[operation.id]);
        }
        // Commit the reference checks and detachments before the first object delete.
        await db.query("COMMIT");
        for (const object of objects.rows) {
          // Delete all versions, including a crash-orphaned latest version, before marking the object absent.
          await storage.delete(object.object_key);
          await uploadGate.query(`UPDATE media_objects SET deleted_at=clock_timestamp() WHERE media_id=$1 AND variant=$2`,
            [object.media_id, object.variant]);
        }
        const current = await lockScope();
        if (current.userId !== scope.userId || !current.prepared) throw new Error("LIFECYCLE_CHANGED");
        const missing = await db.query(`SELECT 1 FROM media_objects mo JOIN media_assets ma ON ma.id=mo.media_id
          WHERE ma.account_id=$1 AND mo.deleted_at IS NULL LIMIT 1`, [operation.account_id]);
        if (missing.rowCount) throw new Error("MEDIA_CLEANUP_INCOMPLETE");
        const uploading = await db.query(`SELECT 1 FROM media_assets WHERE account_id=$1 AND status='uploading' LIMIT 1`,
          [operation.account_id]);
        if (uploading.rowCount) throw new Error("MEDIA_UPLOAD_IN_FLIGHT");
        await db.query("DELETE FROM media_objects WHERE media_id IN (SELECT id FROM media_assets WHERE account_id=$1)", [operation.account_id]);
        await db.query("DELETE FROM media_assets WHERE account_id=$1", [operation.account_id]);
        await db.query("DELETE FROM account_category_settings WHERE account_id=$1", [operation.account_id]);
        await db.query("DELETE FROM account_presentation WHERE account_id=$1", [operation.account_id]);
        // The handles this account released are personal data too; none of them outlives it.
        await db.query("DELETE FROM account_handle_holds WHERE account_id=$1", [operation.account_id]);
        await db.query(`UPDATE account_recovery_proofs SET revoked_at=clock_timestamp()
          WHERE account_id=$1 AND revoked_at IS NULL`, [operation.account_id]);
        await db.query(`UPDATE deletion_feedback SET reason=NULL,user_id=NULL,purged_at=clock_timestamp()
          WHERE account_id=$1 AND reason IS NOT NULL`, [operation.account_id]);
        await db.query("UPDATE application_command_receipts SET status='retired',response=NULL WHERE account_id=$1 AND status IN ('completed','pending')", [operation.account_id]);
        if (operation.kind === "delete") {
          await db.query("DELETE FROM auth_session WHERE user_id=$1", [scope.userId]);
          await db.query(`UPDATE auth_account SET access_token=NULL,refresh_token=NULL,id_token=NULL,password=NULL,
            updated_at=clock_timestamp() WHERE user_id=$1`, [scope.userId]);
          await db.query(`UPDATE auth_user SET name='Deleted account',email=$2,image=NULL,updated_at=clock_timestamp()
            WHERE id=$1`, [scope.userId, `deleted+${operation.account_id}@invalid.local`]);
        }
        await db.query(`UPDATE creator_accounts SET handle=NULL,display_name=NULL,account_type=NULL,
          onboarding_status='incomplete',public_profile=false,auto_pinning=false,mobile_number=NULL,
          mobile_number_visible=false,bio_plain=NULL,bio_rich=NULL,primary_address=NULL,
          additional_addresses='[]'::jsonb,public_address=NULL,profile_place_details=NULL,
          status='deleted',deleted_at=clock_timestamp(),updated_at=clock_timestamp(),revision=revision+1
          WHERE id=$1`, [operation.account_id]);
        if (operation.kind === "retire_publisher") {
          await db.query("SELECT phase1_release_publisher($1,$2)",[operation.account_id,operation.id]);
        }
        await db.query(`UPDATE account_lifecycle_operations SET state='succeeded',completed_at=clock_timestamp(),
          updated_at=clock_timestamp(),failure_code=NULL WHERE id=$1`, [operation.id]);
        await db.query("COMMIT");
      } catch (error) { await db.query("ROLLBACK").catch(() => undefined); throw error; }
      } finally {
        if (uploadLocked) await uploadGate.query("SELECT pg_advisory_unlock(44024,hashtext($1))", [operation.account_id])
          .catch(() => undefined);
        uploadGate.release();
      }
    } catch (error) {
      const code = error instanceof Error && error.message === "MUSIC_BOUNDARY_PENDING"
        ? "MUSIC_BOUNDARY_PENDING" : "FINALIZATION_RETRY";
      await pool.query(`UPDATE account_lifecycle_operations SET state=CASE WHEN $2='MUSIC_BOUNDARY_PENDING' AND purge_prepared_at IS NULL
        THEN 'pending' ELSE 'running' END,failure_code=$2,
        updated_at=clock_timestamp() WHERE id=$1 AND state='running'`, [operation.id, code]);
    }
  }
  return claimed.rowCount ?? 0;
}
