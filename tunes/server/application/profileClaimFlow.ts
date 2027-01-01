import { randomBytes } from "node:crypto";
import type { createInstagramLoginProvider } from "../auth/instagramLoginProvider";
import type { ProfileClaimActions } from "../routes/explorersProfileClaimRoutes";
import type { createProfileClaimIntents } from "./profileClaimIntents";
import { normalizeInstagramHandle } from "./instagramHandle";

type ClaimSession = { userId: string; sessionId: string };
export type ClaimPublication = {
  publicationId: string;
  accountId: string;
  revision: string;
  handle: string;
  displayName: string;
  photoUrl: string | null;
  instagramHandle: string;
};

export interface ProfileClaimAuthority {
  /** Only returns active, canonical, never-owned seeds permitted by rollout policy. */
  findByHandle(handle: string): Promise<ClaimPublication | null>;
  findPublication(publicationId: string): Promise<ClaimPublication | null>;
  ownsProfile(userId: string): Promise<boolean>;
  /** Rechecks and consumes the durable intent and proof in the same transaction as the handover. */
  confirm(intentId: string, session: ClaimSession): Promise<void>;
}

export function createProfileClaimFlow(
  intents: Pick<ReturnType<typeof createProfileClaimIntents>,
    "begin" | "read" | "startInstagram" | "consumeInstagram" | "verifyInstagram" | "readInstagram">,
  authority: ProfileClaimAuthority,
  instagram: ReturnType<typeof createInstagramLoginProvider>,
): ProfileClaimActions & { available(handle: string): Promise<boolean> } {
  async function currentTarget(intentId: string, session: ClaimSession | null): Promise<ClaimPublication | null> {
    const saved = await intents.read(intentId, session);
    if (!saved) return null;
    const target = await authority.findPublication(saved.publicationId);
    if (target?.accountId !== saved.accountId || target.revision !== saved.revision) return null;
    return target;
  }

  return {
    async available(handle) {
      return (await authority.findByHandle(handle)) !== null;
    },
    async start({ intentId, session }, handle) {
      const target = await authority.findByHandle(handle);
      if (!target) return false;
      await intents.begin(intentId, target, session);
      return true;
    },
    async read({ intentId, session }) {
      const published = await currentTarget(intentId, session);
      if (!published) return null;
      const target = { username: published.handle, displayName: published.displayName, photoUrl: published.photoUrl,
        expectedInstagramHandle: published.instagramHandle };
      if (!session) return { target, state: { kind: "signedOut" } };
      if (await authority.ownsProfile(session.userId)) return { target, state: { kind: "blocked", reason: "existingProfile" } };
      const verified = await intents.readInstagram(intentId, session);
      return { target, state: { kind: "signedIn", connectedInstagramHandle: verified?.username ?? null } };
    },
    async startInstagram({ intentId, session }) {
      if (!(await currentTarget(intentId, session)) || await authority.ownsProfile(session.userId)) throw Error("Claim is unavailable");
      const state = randomBytes(32).toString("base64url");
      const authorizationUrl = instagram.authorizationUrl(state);
      await intents.startInstagram(intentId, session, state);
      return authorizationUrl;
    },
    async finishInstagram({ intentId, session }, state, code) {
      const target = await currentTarget(intentId, session);
      if (!target) throw Error("Claim is unavailable");
      await intents.consumeInstagram(intentId, session, state);
      const verified = await instagram.resolveIdentity(code, target.instagramHandle);
      const username = normalizeInstagramHandle(verified.username);
      if (!username || !/^[1-9]\d{0,30}$/.test(verified.providerAccountId)) throw Error("Claim identity is unavailable");
      await intents.verifyInstagram(intentId, session, state, { providerAccountId: verified.providerAccountId, username });
    },
    async confirm({ intentId, session }) {
      const target = await currentTarget(intentId, session);
      const verified = await intents.readInstagram(intentId, session);
      if (!target || !verified || verified.username !== target.instagramHandle) throw Error("Claim identity does not match");
      await authority.confirm(intentId, session);
    },
  };
}
