export type TicketSource = "manual" | "contact" | "dashboard" | "observation" | "operation";
export type TicketStatus = "new" | "in_review" | "waiting" | "resolved";
export type TicketTopic = "account_access" | "broken_link_or_qr" | "incorrect_content" | "harmful_content" |
  "technical" | "appeal" | "privacy" | "verification" | "complaint" | "feedback" | "feature_request" | "other";

export type SupportContext = { signedIn:boolean; intent:string; expiresAt:string; intake:boolean; notices?:true; chat?:true; realtime?:true };
export type RequesterNotices = {
  items:{id:string;type:"profile"|"list"|"guide"|"recommendation";notice:"under_review";imposedAt:string}[];
  more:boolean;
};
export type TicketInput = {
  requestKey:string; topic:TicketTopic; subject:string; body:string; email?:string; name?:string;
  link?:string; sensitive?:boolean;
};
export type TicketReply = { requestKey:string; version:number; body:string; appeal?:boolean };
export type ChatState = "open" | "closed";
export type ChatMessage = { id:string; kind:"requester"|"reply"|"note"; at:string; body:string; edited:boolean; version:number };
export type SupportChat = { state:ChatState; messages:ChatMessage[]; more:boolean };
export type SupportChatSync = SupportChat & {
  cursor:string; snapshot:boolean; pending:boolean; retainedAfter:string; context?:SupportContext;
};
export type FounderChat = SupportChat & { id:string|null; version:number; anchor:string|null; openIssues:number };
export type FounderChatList = { chats:{id:string; name:string; activeAt:string}[]; more:boolean };
export type ChatReceipt = { ok:true; id:string; version:number };
export type TicketReceipt = { reference:string; receivedAt:string };
export type TicketSummary = {
  reference:string; subject:string|null; status:TicketStatus; unread:boolean; updatedAt:string; version:number;
};
export type TicketThread = TicketSummary & {
  messages:{ sender:"requester"|"founder"|"system"; at:string; body:string|null; sequence:number }[];
  next:string|null;
  acknowledgement:string;
};
export type RequesterTickets = { items:TicketSummary[]; next:string|null };
export type RequesterConversationPreview = {
  items:(TicketThread["messages"][number] & {id:string;ticketReference:string})[];
  tickets:TicketSummary[];
  next:string|null;
  unread:boolean;
  more:boolean;
  coverage:"complete"|"partial";
};
