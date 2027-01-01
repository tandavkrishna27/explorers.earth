import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import type { createInstagramLoginProvider } from "../auth/instagramLoginProvider";
import {
  InstagramConnectionError,
  InstagramConnectionRepository,
  type InstagramSessionScope,
} from "../repositories/instagramConnectionRepository";
import { normalizeInstagramHandle } from "./instagramHandle";

export { InstagramConnectionError };
export type { InstagramConnection, InstagramSessionScope } from "../repositories/instagramConnectionRepository";

function digest(state: unknown): Buffer {
  if (typeof state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(state)) {
    throw new InstagramConnectionError("invalid_state");
  }
  return createHash("sha256").update(state).digest();
}

export function createInstagramConnectionService(
  db: Pick<Pool, "query" | "connect">,
  provider: ReturnType<typeof createInstagramLoginProvider>,
) {
  const repository = new InstagramConnectionRepository(db);
  return {
    async begin(scope: InstagramSessionScope): Promise<string> {
      const state = randomBytes(32).toString("base64url");
      const url = provider.authorizationUrl(state);
      await repository.begin(scope, digest(state));
      return url;
    },

    async complete(scope: InstagramSessionScope, state: unknown, code: string) {
      const stateDigest = digest(state);
      await repository.consume(scope, stateDigest);
      const identity = await provider.resolveIdentity(code);
      const username = normalizeInstagramHandle(identity.username);
      if (typeof identity.providerAccountId !== "string" || !/^[1-9][0-9]{0,30}$/.test(identity.providerAccountId) || !username) {
        throw new InstagramConnectionError("invalid_identity");
      }
      return repository.connectVerified(scope, stateDigest, { providerAccountId: identity.providerAccountId, username });
    },

    async cancel(scope: InstagramSessionScope, state: unknown): Promise<void> {
      await repository.consume(scope, digest(state));
    },

    read(userId: string) {
      return repository.read(userId);
    },

    disconnect(scope: InstagramSessionScope): Promise<void> {
      return repository.disconnect(scope);
    },
  };
}
