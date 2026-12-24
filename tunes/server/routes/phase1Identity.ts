import type { Express } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { accountDtoSchema } from "../../shared/explorersContract";
import { publisherIntentSchema, viewerSchema } from "../../shared/phase1/identity";
import type { ExplorersAuth, ExplorersAuthConfig } from "../auth/betterAuth";
import { insertInitialAccount } from "../auth/initialAccount";
import { CommandError, runCommand } from "../application/phase1/command";
import { phase1Command } from "../http/phase1Command";
import { requestIdFor } from "../http/requestId";
import { matchesViewerIntent, viewerIntent } from "../http/viewerIntent";
import { sendActorError } from "../middleware/explorersPrincipal";
import { requireViewer, resolveViewer } from "../middleware/viewer";
import { ExplorersAccountRepository } from "../repositories/explorersAccountRepository";

// A publisher UUID does not exist yet. Login and operation already scope the
// receipt, so the namespace can stay constant across creation and replay.
const workspaceScope = "6ced5d2d-ada5-4f08-ae79-36b879cb5226";

export function setupPhase1Identity(app: Express, pool: Pool, auth: ExplorersAuth, config: ExplorersAuthConfig) {
  app.get("/api/explorers/v1/viewer", async (req, res) => {
    res.set("Cache-Control", "no-store").set("X-Request-Id", requestIdFor(req));
    try {
      const actor = await requireViewer(req, auth, pool);
      if (actor.viewer.state === "viewer" || actor.viewer.state === "publisher") {
        res.set("X-Viewer-Intent",viewerIntent(config.secret,actor));
      }
      res.json(viewerSchema.parse(actor.viewer));
    } catch (error) { sendActorError(req, res, error); }
  });

  app.post("/api/explorers/v1/publisher", phase1Command({
    enabled: true, auth, config, pool, params: z.object({}), body: publisherIntentSchema,
    sessionPrecondition: (actor, header) => matchesViewerIntent(config.secret,actor,header),
    execute: async ({actor,requestId,body}) => {
      let plannedAccount: string | null = null;
      let currentAccount: string | null = null;
      return runCommand({
        pool, actor, requestId, operation: "publisher.create", scopeId: workspaceScope,
        payload: body, expectedVersions: {},
        authorize: async (client,restartWith) => {
          const {viewer} = await resolveViewer(client, actor.userId, actor.sessionId);
          if (viewer.state !== "viewer" && viewer.state !== "publisher") throw new CommandError("FORBIDDEN");
          currentAccount = viewer.publisherId;
          if (currentAccount && currentAccount !== plannedAccount) {
            plannedAccount = currentAccount;
            restartWith({accounts:[currentAccount]});
          }
        },
        readResult: async ({client},receipt) => {
          if (receipt.resultRef !== currentAccount) throw new CommandError("FORBIDDEN");
          const account = await new ExplorersAccountRepository(pool).get(receipt.resultRef,client);
          return {account: accountDtoSchema.parse(account)};
        },
      }, {logins:[actor.userId]}, async ({client}) => {
        currentAccount ??= (await insertInitialAccount(client, actor.userId)).accountId;
        return {resultRef:currentAccount, revision:1};
      });
    },
  }));
}
