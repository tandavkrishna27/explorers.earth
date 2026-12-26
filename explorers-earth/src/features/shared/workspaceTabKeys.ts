import type {KeyboardEvent} from "react";

export function moveWorkspaceTabFocus(event:KeyboardEvent<HTMLElement>){
  const current=event.target;
  if(!(current instanceof HTMLButtonElement)||current.getAttribute("role")!=="tab")return;
  const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'));
  const index=tabs.indexOf(current);
  if(index<0)return;
  const next=event.key==="ArrowRight"?tabs[(index+1)%tabs.length]
    :event.key==="ArrowLeft"?tabs[(index+tabs.length-1)%tabs.length]
    :event.key==="Home"?tabs[0]:event.key==="End"?tabs[tabs.length-1]:undefined;
  if(!next)return;
  event.preventDefault();
  next.focus();
  next.click();
}
