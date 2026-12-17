// Every domain mutation remains outside this list until independently qualified.
export const capabilities=["records","analytics","operations","audit","privateInspection","support","decisions","moderation","seeding","contentUndo"] as const;
export type Capability=typeof capabilities[number];
export const workspaceRoutes = {
  "GET /session":"session", "GET /access":"session", "POST /activity":"session", "POST /logout":"session", "POST /sessions/revoke":"session",
  "POST /audit":"audit", "GET /today":"analytics", "GET /operations":"operations",
  "GET /analytics":"analytics","POST /analytics":"analytics","GET /analytics/geo":"analytics","POST /analytics/geo":"analytics","POST /analytics/growth-series":"analytics",
  "POST /analytics/traffic":"analytics","POST /analytics/accounts/:id":"analytics",
  "POST /inbox":"support","GET /inbox/:id":"support","POST /inbox/:id/update":"support","POST /inbox/:id/conversation-preview":"support","POST /avatar":"records",
  "POST /inbox/accounts/:id/notes/read":"support","POST /inbox/accounts/:id/notes":"support","POST /inbox/:id/create-ticket":"support",
  "POST /inbox/conversations/list":"support","GET /inbox/conversations/:id":"support",
  "POST /inbox/conversations/:id/commands":"support","GET /inbox/:id/chat":"support","POST /inbox/:id/chat/commands":"support",
  "POST /lookup":"records", "GET /accounts/:id":"records","GET /users/:id":"records",
  "POST /accounts/:id/activity":"records","POST /users/:id/activity":"records",
  "POST /inspections":"privateInspection","POST /inspections/close":"privateInspection",
  "POST /inspections/profile":"privateInspection","POST /inspections/media":"privateInspection",
  "POST /actions/preview":"decisions","POST /actions/commit":"decisions","GET /actions/:requestKey":"decisions",
  "POST /moderation/verify":"moderation","POST /holds/:id/review":"moderation",
  "POST /seeding/query":"seeding","GET /seeding/drafts/:id":"seeding","GET /seeding/preview/:username":"seeding",
  "GET /seeding/runs/:clientId/:runId":"seeding",
  "GET /seeding/review-history":"seeding","GET /seeding/review-history/:eventId":"seeding",
  "GET /seeding":"seeding","POST /seeding/review":"seeding","POST /seeding/settings":"seeding",
  "POST /holds/query":"records",
  "POST /content/history/locate":"contentUndo","POST /content/history/status":"contentUndo","POST /content/history/preview":"contentUndo","POST /content/history/commit":"contentUndo",
  "POST /content/query":"records","POST /content/detail":"records","POST /content/visibility":"records","POST /public-view":"records",
} as const;
