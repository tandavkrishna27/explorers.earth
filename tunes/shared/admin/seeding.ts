/** Supplied by server authentication, never taken from a draft request. */
export type ClientContext = {
  clientId: string;
  environment: "test";
  scopes: readonly string[];
};

export type SeedRef = { draftId: string; revision: number };
export type SeedWrite = {
  requestKey: string;
  runId: string;
  externalKey: string;
  expectedRevision: number;
  payload: {
    accountType: "personal" | "creator" | "business";
    name: string;
    username?: string;
    bio?: string;
    sources: Array<{ field: string; url: string }>;
  };
};
