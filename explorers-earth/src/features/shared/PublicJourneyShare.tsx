import { useState } from "react";
import { createPortal } from "react-dom";
import { Share } from "lucide-react";
import DialogPanel from "../../components/ui/DialogPanel";
import { usePublicCategoryThemeStyles } from "../PublicHome/components/PublicCategoryThemeContext";
import { readerCoverActionClass } from "./PublicJourneyReader";

export function PublicJourneyShare({ label, url }: { label: string; url: string }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const theme = usePublicCategoryThemeStyles();

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied.");
    } catch {
      setMessage("Select and copy the page link.");
    }
  }

  return <>
    <button type="button" aria-label={label} aria-haspopup="dialog" className={readerCoverActionClass}
      onClick={()=>{setMessage("");setOpen(true);}}><Share size={18} aria-hidden="true" /></button>
    {open&&createPortal(<div style={theme??undefined} className="fixed inset-0 z-[170] grid place-items-center overflow-y-auto bg-black/60 p-4">
      <DialogPanel ariaLabel={label} onClose={()=>setOpen(false)}
        className="grid w-full max-w-md min-w-0 gap-4 rounded-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)] p-5 text-[var(--category-text,#F9FAFB)]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{label}</h2>
          <button type="button" onClick={()=>setOpen(false)} className="min-h-11 px-2 underline">Close</button>
        </div>
        <label className="grid min-w-0 gap-1 text-sm">Page link
          <input readOnly value={url} onFocus={event=>event.currentTarget.select()}
            className="min-h-11 min-w-0 rounded-lg border border-[var(--category-control-border,#374151)] bg-[var(--category-page,#111827)] px-3" />
        </label>
        <button type="button" className="min-h-11 justify-self-start underline" onClick={()=>void copy()}>Copy link</button>
        {message&&<p role="status" className="text-sm">{message}</p>}
      </DialogPanel>
    </div>,document.body)}
  </>;
}
