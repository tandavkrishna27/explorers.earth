import type {ReactNode} from "react";
import {createPortal} from "react-dom";
import DialogPanel from "../../components/ui/DialogPanel";

export const tripAction = "inline-flex min-h-11 items-center justify-center rounded-xl border border-dashboard-border px-3 py-2 text-sm font-medium text-[color:var(--dash-text,#F9FAFB)] hover:bg-[var(--dash-search-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
export const tripCoverAction = "inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-500/70 bg-[#131f31]/95 px-3 py-2 text-xs font-semibold text-white hover:bg-[#263950] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 sm:text-sm";
export const tripField = "block min-h-11 w-full rounded-lg border border-dashboard-border bg-[var(--dash-search-bg,#1a2432)] px-3 py-2 text-[color:var(--dash-text,#F9FAFB)]";
export const tripPanel = "rounded-2xl border border-dashboard-border bg-[color-mix(in_srgb,var(--dash-sidebar-bg)_94%,var(--dash-accent)_6%)]";

export function TripCard({title,action,children}:{title:string;action?:ReactNode;children:ReactNode}){
  return <section aria-label={title} className={"min-w-0 p-4 sm:p-5 "+tripPanel}>
    <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold sm:text-xl">{title}</h2>
      {action}
    </div>
    {children}
  </section>;
}

export function TripField({label,children}:{label:string;children:ReactNode}){
  return <div className="min-w-0 space-y-1 border-t border-dashboard-border py-3 text-sm">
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
