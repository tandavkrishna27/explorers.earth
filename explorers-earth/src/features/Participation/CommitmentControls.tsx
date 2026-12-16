import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type { CommitmentChange } from "../../../../tunes/shared/phase1/commitments";
import { request } from "../Phase1/shareEntry";

const previewSchema = z.object({
  token: z.string().min(1),
  confirmed: z.int().nonnegative(),
  requested: z.int().nonnegative(),
  pendingInvitations: z.int().nonnegative(),
  conflicts: z.array(z.string()),
});
const button = "min-h-11 rounded-lg border border-dashboard px-3 py-2 text-sm disabled:opacity-50";
type Preview = z.infer<typeof previewSchema> & { change: CommitmentChange; key: string };

export function CommitmentControls({ targetId, onChanged }: { targetId: string; onChanged: () => void }) {
  const [capacity, setCapacity] = useState("");
  const [unlimited, setUnlimited] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inProgress = useRef(false);
  const path = "targets/" + targetId + "/change";

  async function run(work: () => Promise<void>) {
    if (inProgress.current) return;
    inProgress.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (status === 409 || status === 404 || status === 403) {
        setPreview(undefined);
        setError("The date or its participants changed. Review the change again.");
      } else {
        setError("Could not complete the change. Try again.");
      }
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  }

  function check(change: CommitmentChange) {
    setPreview(undefined);
    void run(async () => {
      const result = previewSchema.parse(await request(path + "-preview", { change }));
      setPreview({ ...result, change, key: crypto.randomUUID() });
    });
  }

  function checkCapacity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const limit = Number(capacity);
    if (!unlimited && (!Number.isInteger(limit) || limit < 1 || limit > 2147483647)) return;
    check({action:"capacity",capacity:unlimited ? null : limit});
  }

  function apply() {
    if (!preview || preview.conflicts.length) return;
    void run(async () => {
      await request(path, {change:preview.change,token:preview.token}, undefined, "POST", preview.key);
      setPreview(undefined);
      onChanged();
    });
  }

  return <details className="grid gap-3 rounded-lg border border-dashboard p-3">
    <summary className="min-h-11 cursor-pointer font-medium">Capacity and cancellation</summary>
    {error && <p role="alert">{error}</p>}
    {!preview && <div className="grid gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={checkCapacity}>
        <label className="grid gap-1">New capacity
          <input type="number" min={1} max={2147483647} value={capacity} disabled={unlimited || busy}
            onChange={event => setCapacity(event.target.value)} className="w-28 rounded-lg border border-dashboard bg-transparent p-2" />
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={unlimited} onChange={event => setUnlimited(event.target.checked)} disabled={busy} /> Unlimited
        </label>
        <button className={button} disabled={busy || (!unlimited && !capacity)}>Review capacity change</button>
      </form>
      <button className={button + " justify-self-start"} type="button" disabled={busy} onClick={() => check({action:"cancel"})}>
        Review cancellation
      </button>
    </div>}
    {preview && <div className="grid gap-3">
      <p>{preview.change.action==="cancel" ? "Cancel this date?" : "Change participant capacity?"}</p>
      <p>{preview.confirmed} confirmed · {preview.requested} pending requests · {preview.pendingInvitations} pending invitations</p>
      {preview.conflicts.length>0 && <p role="alert">{preview.conflicts.includes("BELOW_CONFIRMED_COUNT")
        ? "Capacity cannot be lower than the number of confirmed participants."
        : "This date cannot be changed in its current state."}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || preview.conflicts.length>0}
          onClick={apply}>{preview.change.action==="cancel" ? "Confirm cancellation" : "Confirm capacity change"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => setPreview(undefined)}>Back</button>
      </div>
    </div>}
  </details>;
}
