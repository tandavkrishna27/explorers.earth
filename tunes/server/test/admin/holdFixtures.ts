import type { workspaceDatabase } from "./workspaceDatabase";

export function holdFixtures(env: ReturnType<typeof workspaceDatabase>) {
  type Kind = "list" | "profile" | "guide" | "recommendation";

  // Use the normal receipt transitions and constraints. No administrative HTTP
  // service is started. The fixture never enables a moderation command.
  async function receipt(kind: Kind, subject: string, selected?: string) {
    const { db, fixture: { founder } } = env();
    const { rows: [action] } = await db.query(`INSERT INTO ops.actions
      (actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,
      request_digest,preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,
      target_type,target_id,subject_uuid,expected_target_version,selected_hold_id,selected_hold_version)
      VALUES ($1,1,$2,1,gen_random_uuid(),1,sha256('fixture'),'synthetic',$3,'fixture',
      gen_random_uuid(),now()+interval '5 minutes',$4,$5::uuid::text,$5::uuid,'v1',$6,
      CASE WHEN $6::uuid IS NOT NULL THEN 1 END) RETURNING id`,
      [founder.grantId,founder.sessionId,selected ? "restore" : "hide",kind,subject,selected]);
    await db.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=clock_timestamp(),
      verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) WHERE id=$1`,[action.id]);
    await db.query(`UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),
      outcome_code='fixture',preview_ciphertext=NULL WHERE id=$1`,[action.id]);
    return action.id;
  }

  async function hide(kind: Kind, subject: string, dueDays = -1) {
    const { db, fixture } = env();
    const action = await receipt(kind,subject);
    const { rows: [hold] } = await db.query(`INSERT INTO ops.visibility_holds
      (target_type,target_id,owner_account_id,imposed_by_action_id,reason_code,owner_notice_code,imposed_at,review_due_at)
      VALUES ($1,$2,$3,$4,'synthetic','synthetic',now()-interval '3 days',now()+$5 * interval '1 day') RETURNING id`,
      [kind,subject,fixture.linked,action,dueDays]);
    return async () => {
      const reverse = await receipt(kind,subject,hold.id);
      await db.query("UPDATE ops.visibility_holds SET released_at=now(),released_by_action_id=$1 WHERE id=$2",[reverse,hold.id]);
    };
  }
  return { hide, receipt };
}
