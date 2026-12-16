import request from "supertest";
import { expect, it } from "vitest";
import { createDeliveryWorker } from "../../workers/phase1Delivery";
import { attendanceSuite } from "./attendanceFixture";
import { timelinePage } from "../../../shared/phase1/timeline";

const fixture = attendanceSuite();
const timelinePath = "/api/explorers/v1/viewer/timeline";
const bellPath = "/api/explorers/v1/viewer/notifications";

it("pending_to_going_single_entry for a Google viewer without a publisher", async () => {
  const { app, viewerLogin, host, targetId, decide, subject, post } = await fixture("request");
  const viewer = await viewerLogin();
  const get = () => request(app).get(timelinePath).set("Cookie", viewer.cookie).expect(200);
  await decide(viewer, "request").expect(200);
  let response = await get();
  expect(response.headers["cache-control"]).toBe("private, no-store");
  expect(timelinePage.parse(response.body).items).toEqual([
    expect.objectContaining({ targetId, status: "requested", roles: ["attendee"] }),
  ]);
  await decide(host, "approve", await subject(viewer)).expect(200);
  response = await get();
  expect(timelinePage.parse(response.body).items).toEqual([
    expect.objectContaining({ targetId, status: "confirmed", timeZone: "Asia/Makassar" }),
  ]);
  const change = {
    action: "move",
    schedule: {
      expectedRevision: 1,
      start: { date: "2035-01-11", time: "06:00", zone: "Asia/Makassar" },
      end: { date: "2035-01-11", time: "10:00", zone: "Asia/Makassar" },
    },
  };
  const preview = await post("targets/" + targetId + "/change-preview", host).send({ change }).expect(200);
  await post("targets/" + targetId + "/change", host).send({ change, token: preview.body.token }).expect(200);
  response = await get();
  expect(timelinePage.parse(response.body).items).toEqual([
    expect.objectContaining({ targetId, status: "confirmed", startsAt: "2035-01-10T22:00:00.000Z" }),
  ]);
  const json = JSON.stringify(response.body);
  expect(json).not.toContain("Secret meeting");
  expect(json).not.toContain(viewer.userId);
  expect(json).not.toContain("offeringId");

  const cancel = { action: "cancel" };
  const cancelPreview = await post("targets/" + targetId + "/change-preview", host).send({ change: cancel }).expect(200);
  await post("targets/" + targetId + "/change", host).send({ change: cancel, token: cancelPreview.body.token }).expect(200);
  expect(timelinePage.parse((await get()).body).items).toEqual([
    expect.objectContaining({ targetId, status: "cancelled", title: "Cancelled experience", startsAt: null }),
  ]);
});

it("editor_attendee_one_row and private history after grant revocation", async () => {
  const { app, a, b, sql, targetId, decide, host, subject, versions } = await fixture();
  await decide(a, "join").expect(200);
  await sql.query("UPDATE resource_access SET audience='invited' WHERE target_id=$1", [targetId]);
  const { rows: [invitation] } = await sql.query(`
    INSERT INTO invitations(target_id,role,address_digest,key_version,expires_at,state,accepted_by)
    VALUES ($1,'editor',decode(repeat('ab',32),'hex'),1,now()+interval '1 day','accepted',$2)
    RETURNING id`, [targetId, a.userId]);
  await sql.query("INSERT INTO access_grants(invitation_id,target_id,role,user_id) VALUES($1,$2,'editor',$3)",
    [invitation.id, targetId, a.userId]);
  const get = (cookie: string) => request(app).get(timelinePath).query({ targetId }).set("Cookie", cookie);
  const before = await get(a.cookie).expect(200);
  expect(timelinePage.parse(before.body).items).toEqual([
    expect.objectContaining({ targetId, status: "confirmed", roles: ["editor", "attendee"] }),
  ]);
  await get(b.cookie).expect(404);
  await decide(host, "remove", { ...await subject(a), expectedAccessRevision: versions.expectedAccessRevision }).expect(200);
  const editor = await get(a.cookie).expect(200);
  expect(timelinePage.parse(editor.body).items[0]).toMatchObject({ status: "removed", title: "Walk" });
  await sql.query("UPDATE access_grants SET revoked_at=now() WHERE invitation_id=$1", [invitation.id]);
  const history = await get(a.cookie).expect(200);
  expect(timelinePage.parse(history.body).items).toEqual([
    expect.objectContaining({ targetId, status: "removed", roles: ["attendee"], title: "Experience", startsAt: null }),
  ]);
});

it("old_alert_after_removal, read_does_not_accept and bell_is_private", async () => {
  const { app, a, b, host, targetId, post, decide, subject, confirmed, versions } = await fixture("request");
  const bell = (cookie: string) => request(app).get(bellPath).set("Cookie", cookie).expect(200);
  await request(app).get(timelinePath).expect(401);
  await decide(a, "request").expect(200);
  const hostBell = await bell(host.cookie);
  const requestAlert = hostBell.body.items.find((item: { targetId: string }) => item.targetId === targetId);
  expect(requestAlert).toMatchObject({ type: "request" });
  expect((await bell(b.cookie)).body.items).toHaveLength(0);
  await post("viewer/notifications/" + requestAlert.id + "/read", b).send({}).expect(404);
  await post("viewer/notifications/" + requestAlert.id + "/read", host).send({}).expect(200);
  expect(await confirmed()).toEqual([]);
  await decide(host, "approve", await subject(a)).expect(200);
  const approved = (await bell(a.cookie)).body.items.find((item: { targetId: string }) => item.targetId === targetId);
  expect(approved).toMatchObject({ type: "approval" });
  await decide(host, "remove", { ...await subject(a), expectedAccessRevision: versions.expectedAccessRevision }).expect(200);
  await post("viewer/notifications/" + approved.id + "/read", a).send({}).expect(404);
  expect((await bell(a.cookie)).body.items.find((item: { id: string }) => item.id === approved.id)).toBeUndefined();
});

it("suppressed_mail_no_replay after a retry and recipient verification changes", async () => {
  const { app, a, b, targetId, sql, db, invite, sharing } = await fixture("instant");
  const { id, token } = await invite(a);
  const get = (cookie: string) => request(app).get(timelinePath).query({ targetId }).set("Cookie", cookie);
  const response = await get(a.cookie).expect(200);
  expect(timelinePage.parse(response.body).items).toEqual([
    expect.objectContaining({ status: "invited", invitation: { id, expiresAt: expect.any(String) } }),
  ]);
  expect(JSON.stringify(response.body)).not.toContain(token);
  await get(b.cookie).expect(404);
  await sql.query("UPDATE phase1_delivery_state SET paused=false, epoch=gen_random_uuid()");
  await sql.query("UPDATE deliveries SET state='skipped', outcome='obsolete' WHERE invite_id IS DISTINCT FROM $1 AND channel='email' AND state='pending'", [id]);
  let sent = 0;
  const worker = createDeliveryWorker(await db.deliveryLogin(), {
    deduplicates: true, invitation: { origin: "https://example.invalid", open: sharing.open },
    async send() { sent++; return "retry"; },
  }, { EXPLORERS_MAINTENANCE_PAUSED: "RUNNING" });
  await worker.tick();
  expect(sent).toBe(1);
  await sql.query("INSERT INTO email_suppressions(email,reason) VALUES($1,'bounce')", [a.userId+"@example.invalid"]);
  await sql.query("UPDATE deliveries SET next_at=now() WHERE invite_id=$1 AND state='pending'", [id]);
  await worker.tick();
  await worker.drain();
  expect(sent).toBe(1);
  const { rows } = await sql.query("SELECT state, outcome FROM deliveries WHERE invite_id=$1", [id]);
  expect(rows).toEqual([{ state: "skipped", outcome: "suppressed" }]);
  await sql.query("UPDATE auth_user SET email_verified=false WHERE id=$1", [a.userId]);
  await get(a.cookie).expect(404);
});

it("uses a stable keyset for equal starts", async () => {
  const first = await fixture();
  await fixture();
  const get = (cursor?: string) => request(first.app).get(timelinePath)
    .set("Cookie", first.host.cookie).query(cursor ? { limit: 1, cursor } : { limit: 1 }).expect(200);
  const one = timelinePage.parse((await get()).body);
  expect(one.nextCursor).toEqual(expect.any(String));
  const two = timelinePage.parse((await get(one.nextCursor!)).body);
  expect(two.items).toHaveLength(1);
  expect(two.items[0].targetId).not.toBe(one.items[0].targetId);
});
