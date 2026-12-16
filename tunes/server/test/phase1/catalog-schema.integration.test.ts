import { expect, it } from "vitest";
import { phaseDatabase } from "./database";

it("binds routes, ordered stops and provider images to the exact experience", async () => {
  const db = await phaseDatabase();
  try {
    const query = (sql: string, values: string[] = []) => db.owner.query(sql, values);
    const id = async (sql: string, values: string[] = []): Promise<string> =>
      (await query(sql + " RETURNING id", values)).rows[0].id;
    const reject = (sql: string, values: string[], code = "23514") =>
      expect(query(sql, values)).rejects.toMatchObject({ code });
    const entity = async (kind: string) => {
      const key = await id("INSERT INTO entities(kind,title,origin) VALUES($1,'Test','manual')", [kind]);
      const target = await id("INSERT INTO content_targets(kind,entity_id) VALUES('entity',$1)", [key]);
      return { key, target };
    };
    expect((await query("SELECT code FROM experience_families")).rowCount).toBe(8);
    const trail = await entity("experience"), classRoom = await entity("experience"), place = await entity("place");
    const details = "INSERT INTO experience_entity_details(entity_id,family,form) VALUES($1,'outdoor',$2)";
    await reject(details, [place.key, "shared"], "23503");
    await query(details, [trail.key, "shared"]);
    await query(details, [classRoom.key, "original"]);
    await reject("UPDATE experience_entity_details SET approved_at=now() WHERE entity_id=$1", [trail.key]);
    await query("UPDATE experience_entity_details SET approved_at=now(),source_ref='review' WHERE entity_id=$1", [trail.key]);
    expect((await query("SELECT revision::int FROM experience_entity_details WHERE target_id=$1", [trail.target])).rows[0].revision).toBe(2);
    await db.runtime.query("SELECT phase1_lock_experience($1)", [trail.target]);
    await expect(db.runtime.query("UPDATE experience_entity_details SET reusable=true")).rejects.toMatchObject({code:"42501"});

    const stop = await id("INSERT INTO experience_locations(parent_id,role,position,label,lat,lng) VALUES($1,'stop',0,'Start',0,92)", [trail.target]);
    await reject("UPDATE experience_locations SET lat=NULL WHERE id=$1", [stop]);
    await reject("INSERT INTO packing_items(parent_id,position,label) VALUES($1,0,'bag')", [place.target], "23503");
    const step = "INSERT INTO experience_steps(parent_id,position,title,stop_id) VALUES($1,0,'Walk',$2)";
    await reject(step, [classRoom.target, stop], "23503");
    await query(step, [trail.target, stop]);
    await reject(step, [trail.target, stop], "23505");
    await reject("UPDATE experience_locations SET parent_id=$1 WHERE id=$2", [classRoom.target, stop], "23503");

    const a = await id("INSERT INTO creator_accounts DEFAULT VALUES");
    const b = await id("INSERT INTO creator_accounts DEFAULT VALUES");
    const assignment = "INSERT INTO experience_assignments(entity_id,provider_id,status,source_ref) VALUES($1,$2,'assigned','review')";
    await reject(assignment, [trail.key, a], "23503");
    await query(assignment, [classRoom.key, a]);
    await reject(assignment, [classRoom.key, b], "23505");
    await reject("UPDATE experience_entity_details SET form='shared' WHERE entity_id=$1", [classRoom.key], "23503");
    const image = (account: string) => id(`INSERT INTO media_assets(account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,'experience','ready','image/png',512,decode(repeat('ab',32),'hex'),now())`, [account]);
    const own = await image(a), other = await image(b);
    const cover = "INSERT INTO experience_media(parent_id,slot,position,account_id,media_id,rights_ref) VALUES($1,'cover',0,$2,$3,'rights')";
    await reject(cover, [classRoom.target, b, other]);
    await reject(cover, [trail.target, a, own]);
    await query(cover, [classRoom.target, a, own]);
    await reject(cover, [classRoom.target, a, own], "23505");
    await reject("UPDATE media_assets SET content_sha256=decode(repeat('cd',32),'hex') WHERE id=$1",[own]);
    await reject("UPDATE media_assets SET status='failed' WHERE id=$1", [own]);
    await reject("UPDATE experience_assignments SET provider_id=$1", [b]);
    await reject("DELETE FROM experience_assignments", []);
    await query("UPDATE experience_media SET revoked_at=now()");
    await query("UPDATE experience_assignments SET status='detached'");
    await reject("UPDATE experience_media SET revoked_at=NULL", []);
    const person = await entity("person");
    const match = "INSERT INTO person_profile_matches(person_id,account_id,evidence_kind,evidence_ref,accepted_at) VALUES($1,$2,$3,'proof',now())";
    await reject(match, [person.key, a, "handle"]);
    await reject(match, [place.key, a, "verified_subject"], "23503");
    await query(match, [person.key, a, "verified_subject"]);
  } finally {
    await db.close();
  }
}, 60000);
