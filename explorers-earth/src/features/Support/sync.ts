import type { SupportChat, SupportChatSync } from "../../../../tunes/shared/admin/support";

export function mergeChatChanges(current:SupportChat|undefined,next:SupportChatSync):SupportChat {
  const cutoff=Date.parse(next.retainedAfter);
  const messages=new Map((next.snapshot?[]:current?.messages??[])
    .filter(message=>Date.parse(message.at)>cutoff).map(message=>[message.id,message]));
  for(const message of next.messages){
    const previous=messages.get(message.id);
    if(!previous||message.version>previous.version)messages.set(message.id,message);
  }
  const ordered=[...messages.values()].sort((left,right)=>
    Date.parse(left.at)-Date.parse(right.at)||left.at.localeCompare(right.at)||left.id.localeCompare(right.id));
  const count=256;
  return {state:next.state,messages:ordered.slice(-count),more:next.more||ordered.length>count};
}
