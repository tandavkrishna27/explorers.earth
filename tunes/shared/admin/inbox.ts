export type QueueStatus = "all" | "open" | "needs_review" | "new" | "in_review" | "waiting" | "resolved" | "appeals";
export type QueueQuery = {
  status?: QueueStatus;
  cursor?: string;
  accountId?: string;
  userId?: string;
};
export type Summary = {
  id: string;
  reference: string;
  subject: string;
  type: string;
  source: string;
  status: string;
  priority: string;
  receivedAt: string;
  updatedAt: string;
  version: string;
  nextReviewAt: string | null;
  firstReviewDueAt: string;
  needsReview: boolean;
  threadCount: number;
  name: string | null;
  email: string | null;
};
export type QueuePage = {
  items: Summary[];
  next: string | null;
  asOf: string;
  coverage: "complete" | "partial";
  needsReviewCount: number;
};
export type FounderThread = Summary & {
  userId: string | null;
  accountId: string | null;
  related: { id: string; subject: string }[];
  messages: { kind: "note" | "reply" | "requester" | "system"; body: string | null; at: string }[];
};
export type TicketChange = {
  version: string;
  key: string;
  operation: "acknowledge" | "note" | "reply" | "in_review" | "waiting" | "resolved" | "reopen" | "link" | "unlink";
  body?: string;
  nextReviewAt?: string;
  responsible?: "founder" | "requester";
  resolution?: "answered" | "duplicate" | "no_action" | "completed";
  primaryId?: string;
};

export type SupportConversationPreview = {
  tickets: { id:string; reference:string; subject:string|null; status:string; updatedAt:string }[];
  messages: { ticketId:string; id:string; body:string|null; kind:"note"|"reply"|"requester"|"system"; at:string }[];
  moreTickets: boolean;
  moreMessages: boolean;
  coverage: "partial" | "complete";
};
