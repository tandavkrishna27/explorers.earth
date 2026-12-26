import type {ReactNode} from "react";
import {createPortal} from "react-dom";
import DialogPanel from "../../components/ui/DialogPanel";

export const workspaceLine = "border-[color:color-mix(in_srgb,var(--dash-text,#F9FAFB)_8%,var(--dash-border,#27354a))]";
export const tripAction = "inline-flex min-h-11 items-center justify-center rounded-xl border px-3 py-2 text-sm font-medium text-[color:var(--dash-text,#F9FAFB)] hover:bg-[var(--dash-search-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 " + workspaceLine;
export const tripCoverAction = "inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-500/70 bg-[#131f31]/95 px-3 py-2 text-xs font-semibold text-white hover:bg-[#263950] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 sm:text-sm";
export const tripField = "block min-h-11 w-full rounded-lg border border-dashboard-border bg-[var(--dash-search-bg,#1a2432)] px-3 py-2 text-[color:var(--dash-text,#F9FAFB)]";
export const tripPanel = "rounded-2xl border bg-[color-mix(in_srgb,var(--dash-sidebar-bg,#131b28)_96%,var(--dash-accent,#2563eb)_4%)] " + workspaceLine;
export const dayHeader = "grid min-w-0 grid-cols-1 items-start gap-2 lg:grid-cols-[minmax(0,1fr)_auto]";

export function TripCard({title,action,children}:{title:string;action?:ReactNode;children:ReactNode}){
  return <section aria-label={title} className={"min-w-0 p-4 sm:p-5 "+tripPanel}>
    <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2.5">
      <h2 className="text-xl font-semibold leading-snug sm:text-[1.375rem]">{title}</h2>
      {action}
    </div>
    {children}
  </section>;
}

export function TripField({label,children}:{label:string;children:ReactNode}){
  return <div className={"grid min-w-0 gap-1 border-t py-4 text-sm "+workspaceLine}>
    <p className="font-semibold">{label}</p>
    <div className="break-words text-[color:color-mix(in_srgb,var(--dash-text)_78%,transparent)]">{children}</div>
  </div>;
}

export function WorkspaceEditorDialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
  return createPortal(<>
    <div aria-hidden="true" className="fixed inset-0 z-[150] bg-black/60"/>
    <DialogPanel ariaLabel={title} onClose={onClose}
      className={"fixed inset-x-0 bottom-0 z-[151] mx-auto max-h-[90dvh] max-w-xl space-y-4 overflow-y-auto p-5 text-[color:var(--dash-text,#F9FAFB)] sm:bottom-auto sm:top-[5dvh] "+tripPanel}>
      <h2 className="text-xl font-semibold">{title}</h2>
      {children}
    </DialogPanel>
  </>,document.body);
}

export {WorkspaceEditorDialog as TripEditorDialog};
