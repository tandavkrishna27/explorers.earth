import { useState } from "react";
import { createPortal } from "react-dom";
import type { TripLifecycleAction, TripLifecycleInput } from "../../../../tunes/shared/phase1/trips";
import DialogPanel from "../../components/ui/DialogPanel";
import { request } from "../Phase1/shareEntry";
import type { TripSummary } from "./PublicTrip";
import {tripAction} from "./TripWorkspacePresentation";

const actions = [
  { action: "complete", permitted: "canComplete", label: "Record completion",
    description: "Record that this Trip finished. The roster and participation history stay on the Trip." },
  { action: "archive", permitted: "canArchive", label: "Archive Trip",
    description: "Remove public access, revoke invitations and links, and close pending requests. Confirmed guests keep a private history entry in Timeline." },
  { action: "restore", permitted: "canRestore", label: "Restore Trip",
    description: "Restore as a private draft. Previous invitations and links stay revoked, and participation stays closed." },
  { action: "delete", permitted: "canDelete", label: "Delete Trip permanently",
    description: "Permanently delete this Trip and its itinerary." },
] as const;

type Pending = { option: typeof actions[number]; title: string; expectedRevision: number;
  expectedAccessRevision: number; key: string };

export default function TripLifecycleControls({ summary, onSaved, onConflict }: {
  summary: TripSummary; onSaved: (action: TripLifecycleAction) => void; onConflict: () => void;
}) {
  const [pending, setPending] = useState<Pending>();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!summary.owner) return null;
  const canSubmit = pending && !busy && (pending.option.action !== "delete" || typed === pending.title);

  function close() {
    if (!busy) setPending(undefined);
  }

  async function submit() {
    if (!canSubmit || !pending) return;
    const { option: { action }, expectedRevision, expectedAccessRevision, key } = pending;
    const base = { expectedRevision, expectedAccessRevision, confirm: true } as const;
    const body: TripLifecycleInput = action === "delete" ? { ...base, action, confirmation: typed } : { ...base, action };
    setBusy(true);
    setError("");
    try {
      await request("trips/targets/" + summary.targetId + "/lifecycle", body, undefined, "POST", key);
    } catch (failure) {
      const status = (failure as { status?: number } | null)?.status;
      if (status === 409 || status === 403 || status === 404) {
        setPending(undefined);
        setError("The Trip changed. Review the current options and try again.");
        onConflict();
      } else {
        setError("Couldn’t update this Trip. Try again.");
      }
      return;
    } finally {
      setBusy(false);
    }
    setPending(undefined);
    onSaved(action);
  }

  const available=actions.filter(option=>summary[option.permitted]);
  if(!available.length&&!pending&&!error)return null;
  return <div className="flex flex-wrap gap-2">
    {available.map(option =>
      <button key={option.action} type="button" className={tripAction} disabled={busy}
        onClick={() => {
          setError("");
          setTyped("");
          setPending({ option, title: summary.title, expectedRevision: summary.revision,
            expectedAccessRevision: summary.accessRevision, key: crypto.randomUUID() });
        }}>{option.label}</button>)}
    {error && !pending && <p role="alert">{error}</p>}
    {pending && createPortal(<>
      <div aria-hidden="true" className="fixed inset-0 z-[150] bg-black/60" />
      <DialogPanel ariaLabel={pending.option.label} onClose={close}
        className="fixed inset-x-4 top-1/2 z-[151] mx-auto max-h-[calc(100dvh-2rem)] max-w-md -translate-y-1/2 overflow-y-auto rounded-xl border border-dashboard bg-dashboard p-5 text-dashboard">
        <form onSubmit={event => { event.preventDefault(); void submit(); }} className="grid gap-4">
          <h3 className="font-semibold">{pending.option.label}?</h3>
          <p>{pending.option.description}</p>
          {pending.option.action === "delete" && <label className="grid gap-1">
            Type the Trip title exactly
            <span className="font-semibold">{pending.title}</span>
            <input aria-label="Type the Trip title exactly" className="rounded border border-dashboard bg-transparent p-2"
              autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)} disabled={busy} />
          </label>}
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap gap-4">
            <button data-autofocus type="button" className="min-h-11 underline" onClick={close} disabled={busy}>Cancel</button>
            <button type="submit" className="min-h-11 rounded border border-dashboard px-3 disabled:opacity-50"
              disabled={!canSubmit}>Confirm {pending.option.label}</button>
          </div>
        </form>
      </DialogPanel>
    </>, document.body)}
  </div>;
}
