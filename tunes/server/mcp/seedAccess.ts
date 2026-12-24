import { createHash } from "node:crypto";

export type SeedAudit = {
  clientId: string | null;
  tool: string;
  outcome: "denied" | "limited" | "attempt" | "success" | "error";
};

type Grant = {clientId:string; scopes:readonly string[]; expiresAt:number; revoked:boolean};
type Options = {
  lookup: (sha256Hex:string) => Promise<Grant|null>;
  audit: (event:SeedAudit) => Promise<void>;
  limitPerMinute:number;
  reserve?: (request:{digest:string;clientId:string;tool:string;scope?:string;limit:number}) =>
    Promise<readonly string[] | "denied" | "limited">;
};

export function seedCredentialDigest(token: string): string {
  return token && token.length <= 1024 ? createHash("sha256").update(token).digest("hex") : "";
}

export function createSeedAccess({lookup,audit,limitPerMinute,reserve}:Options) {
  if (!Number.isSafeInteger(limitPerMinute) || limitPerMinute < 1) throw Error("invalid limit");
  // In-memory fallback for single-instance transport tests only.
  const windows = new Map<string,{until:number; count:number}>();

  async function authenticate(digest:string,tool:string,boundId?:string) {
    const grant = digest ? await lookup(digest) : null;
    if (!grant?.clientId || grant.revoked !== false || !Number.isFinite(grant.expiresAt)
      || grant.expiresAt <= Date.now() || (boundId && grant.clientId !== boundId)) {
      await audit({clientId:boundId ?? grant?.clientId ?? null,tool,outcome:"denied"});
      throw Error("denied");
    }
    return grant;
  }

  return async (token:string) => {
    const digest = seedCredentialDigest(token);
    const {clientId} = await authenticate(digest,"connect");
    return {
      clientId,
      async authorize(tool:string,scope?:string) {
        if (reserve) {
          // Commit the audit event before throwing on denial.
          const decision = await reserve({digest,clientId,tool,scope,limit:limitPerMinute});
          if (typeof decision === "string") throw Error(decision);
          return decision;
        }
        const {scopes} = await authenticate(digest,tool,clientId);
        const now = Date.now();
        let window = windows.get(clientId);
        if (!window || now >= window.until) {
          window = {until:now+60000,count:0};
          windows.set(clientId,window);
        }
        const outcome = ++window.count > limitPerMinute ? "limited" :
          scope && !scopes.includes(scope) ? "denied" : "attempt";
        await audit({clientId,tool,outcome});
        if (outcome !== "attempt") throw Error(outcome);
        return scopes;
      },
      finish: (tool:string,ok:boolean) => audit({clientId,tool,outcome:ok?"success":"error"}),
    };
  };
}

export type SeedAccess = ReturnType<typeof createSeedAccess>;
