// The server has already ordered each window. Interleave the two windows
// without reordering events that have the same timestamp or were backfilled.
export function mergeSupportTimeline<TicketEntry extends {at:string},ChatEntry extends {at:string}>(
  tickets:readonly TicketEntry[],chat:readonly ChatEntry[],
): (TicketEntry|ChatEntry)[] {
  const timeline:(TicketEntry|ChatEntry)[]=[];
  let ticket=0;
  let message=0;
  while(ticket<tickets.length&&message<chat.length){
    if(Date.parse(tickets[ticket].at)<=Date.parse(chat[message].at))timeline.push(tickets[ticket++]);
    else timeline.push(chat[message++]);
  }
  return timeline.concat(tickets.slice(ticket),chat.slice(message));
}
