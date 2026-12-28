import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { authClient } from "../../lib/authClient";
import useAuthStore from "../../store/store";
import type { ExploreHistory } from "../Explore/exploreHistory";
import { request } from "../Phase1/shareEntry";
import { Roster } from "./Roster";
import { CommitmentControls } from "./CommitmentControls";
import { timelineEnabled, timelineTargetPath } from "./timelineNavigation";

const actionSchema = z.enum(["join", "request", "withdraw"]);
type Action = z.infer<typeof actionSchema>;
const revision = z.int().positive();
const statusSchema = z.object({
  targetId: z.uuid(),
  status: z.enum(["available", "manage", "unavailable", "requested", "confirmed", "withdrawn", "declined", "removed", "cancelled"]),
  nextActions: z.array(actionSchema),
  scheduleRevision: revision,
  accessRevision: revision,
  participationRevision: revision.optional(),
});
type Status = z.infer<typeof statusSchema>;
const logisticsSchema = z.object({
  targetId: z.uuid(),
  logistics: z.object({ meeting: z.string().nullish(), pickup: z.string().nullish(), joining: z.string().nullish() }),
});
const labels = { join: "Join", request: "Request to join", withdraw: "Withdraw" } as const;
const statusText: Partial<Record<Status["status"], string>> = {
  confirmed: "You’re going.", requested: "Your request is pending.", withdrawn: "You withdrew.",
  removed: "Your place is no longer available.", declined: "Your request was declined.",
  cancelled: "This date has been cancelled.", unavailable: "Registration is unavailable.",
};
const button = "min-h-11 rounded-xl border border-dashboard px-4 py-2 text-sm font-medium hover:bg-dashboard-muted disabled:opacity-50";
export type ParticipationContinuation = { targetId: string; action: "join" | "request"; scheduleRevision: number };
type ExploreDate = {
  returnTo: string;
  scheduleRevision: number;
  resume?: ParticipationContinuation;
  context?: ExploreHistory;
  onScheduleChanged: () => void;
};
type TripParticipationReturn = {returnTo:string;scheduleRevision:number;resume?:ParticipationContinuation};
type Props = { targetId: string; publicAction?: "join" | "request"; preview?: boolean; trip?: boolean;
  exploreDate?: ExploreDate;tripReturn?:TripParticipationReturn };

export function ParticipationPanel({ targetId, publicAction, preview, trip, exploreDate, tripReturn }: Props) {
  const generation = useAuthStore(state => state.generation);
  const signedIn = useAuthStore(state => state.isAuthenticated);
  const loading = useAuthStore(state => state.status === "loading");
  if (preview || !timelineEnabled()) return null;
  if (tripReturn && !signedIn && publicAction) {
    return <TripVisitorAction key={targetId + ":" + publicAction} targetId={targetId} action={publicAction}
      continuation={tripReturn} loading={loading}/>;
  }
  if (loading) return null;
  return <Panel key={targetId + ":" + generation + ":" + signedIn} targetId={targetId} publicAction={publicAction} trip={trip} signedIn={signedIn} exploreDate={exploreDate} tripReturn={tripReturn} />;
}

function TripVisitorAction({targetId,action,continuation,loading}: {
  targetId:string;action:"join"|"request";continuation:TripParticipationReturn;loading:boolean;
}) {
  const [step,setStep]=useState<"action"|"confirm"|"starting"|"failed">("action");
  async function start(){
    setStep("starting");
    try{
      await authClient.startGoogleSignIn(false,{route:continuation.returnTo,action,target:targetId,
        scheduleRevision:continuation.scheduleRevision});
    }catch{setStep("failed");}
  }
  if(step==="action")return loading?null:
    <button type="button" className={button} onClick={()=>setStep("confirm")}>{labels[action]}</button>;
  return <section aria-label="Sign in to continue" className="grid max-w-xs gap-2 p-2 text-sm">
    <p>Sign in to continue. You’ll return to this Trip to confirm.</p>
    {step==="failed"&&<p role="alert">Could not start Google sign-in. Try again.</p>}
    <button type="button" className={button} disabled={step==="starting"} onClick={()=>void start()}>
      {step==="starting"?"Starting sign-in…":step==="failed"?"Retry Google sign-in":"Sign in with Google"}
    </button>
    <button type="button" className="min-h-11 underline" disabled={step==="starting"} onClick={()=>setStep("action")}>Back</button>
  </section>;
}

function Panel({ targetId, publicAction, signedIn, trip, exploreDate, tripReturn }: Props & { signedIn: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [logistics, setLogistics] = useState<z.infer<typeof logisticsSchema>["logistics"]>();
  const [pending, setPending] = useState<{ action: Action; snapshot: Status; key: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const lifecycle = useRef(0);
  const submitting = useRef(false);
  const resumed = useRef(false);
  const scheduleRevision = exploreDate?.scheduleRevision ?? tripReturn?.scheduleRevision;
  const resume = exploreDate?.resume ?? tripReturn?.resume;
  const path = "participation/" + targetId;

  useEffect(() => {
    const current = ++lifecycle.current;
    if (!signedIn) return;
    setStatus(undefined);
    setPending(undefined);
    setLogistics(undefined);
    const recheck = () => {
      setLogistics(undefined);
      if (submitting.current) return;
      lifecycle.current++;
      setStatus(undefined);
      setPending(undefined);
      setRefresh(value => value + 1);
    };
    window.addEventListener("focus", recheck);
    window.addEventListener("pagehide", recheck);
    request(path + "/status").then(statusSchema.parse).then(async result => {
      if (current !== lifecycle.current || result.targetId !== targetId) return;
      if (scheduleRevision !== undefined && scheduleRevision !== result.scheduleRevision) {
        setError("The schedule changed. Refresh this date to review the new time.");
        return;
      }
      setStatus(result);
      if (!resumed.current && resume?.targetId === targetId) {
        resumed.current = true;
        if (resume.scheduleRevision !== result.scheduleRevision) {
          setError("The schedule changed. Review the new time before continuing.");
        } else if (result.nextActions.includes(resume.action)) {
          setPending({action: resume.action, snapshot: result, key: crypto.randomUUID()});
        }
      }
      if (result.status !== "confirmed" && result.status !== "manage") return;
      const details = logisticsSchema.parse(await request(path + "/logistics"));
      if (current === lifecycle.current && details.targetId === targetId) setLogistics(details.logistics);
    }).catch(() => {
      if (current === lifecycle.current) setError(currentError => currentError || "Participation details are unavailable.");
    });
    return () => {
      lifecycle.current++;
      window.removeEventListener("focus", recheck);
      window.removeEventListener("pagehide", recheck);
    };
  }, [path, targetId, refresh, signedIn, scheduleRevision, resume]);

  async function signIn() {
    setBusy(true);
    try {
      const continuation=exploreDate??tripReturn;
      await authClient.startGoogleSignIn(false, continuation && publicAction ? {
        route: continuation.returnTo, action: publicAction, target: targetId, scheduleRevision: continuation.scheduleRevision,
        ...(exploreDate?.context&&{exploreContext:exploreDate.context}),
      } : { route: window.location.pathname + window.location.search, action: "visit", target: targetId });
    } catch {
      setError("Could not start Google sign-in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!pending || submitting.current || !status || status !== pending.snapshot) return;
    submitting.current = true;
    const epoch = lifecycle.current;
    const { action, snapshot, key } = pending;
    const { scheduleRevision, accessRevision, participationRevision } = snapshot;
    setBusy(true);
    setError("");
    setLogistics(undefined);
    try {
      await request(path + "/decision", {
        action, expectedScheduleRevision: scheduleRevision, expectedAccessRevision: accessRevision,
        ...(participationRevision === undefined ? {} : { expectedParticipationRevision: participationRevision }),
      }, undefined, "POST", key);
      if (epoch === lifecycle.current) setRefresh(value => value + 1);
    } catch (failure) {
      if (epoch !== lifecycle.current) return;
      const responseStatus = (failure as { status?: number }).status;
      if (responseStatus === 409) {
        setError("Availability or the schedule changed. Review the current options.");
        setRefresh(value => value + 1);
      } else if (responseStatus === 401 || responseStatus === 403 || responseStatus === 404) {
        setError("Participation access changed. Checking again.");
        setRefresh(value => value + 1);
      } else {
        setError("Could not confirm the change. Try again.");
      }
    } finally {
      submitting.current = false;
      if (epoch === lifecycle.current) setBusy(false);
    }
  }

  if (!signedIn) return publicAction ? <div className="grid gap-2">
    <button type="button" className={button} disabled={busy} onClick={signIn}>{exploreDate ? (publicAction === "join" ? "Join free" : labels.request) : "Sign in to " + labels[publicAction].toLowerCase()}</button>
    {error && <p role="alert">{error}</p>}
  </div> : null;

  return <section aria-label="Participation" className="grid gap-3">
    {error && <p role="alert">{error}{exploreDate&&!status&&<>
      {" "}<button type="button" className="underline" onClick={exploreDate.onScheduleChanged}>Refresh date</button>
    </>}</p>}
    {status && statusText[status.status] && <p role="status">{statusText[status.status]}</p>}
    {status?.status === "manage" && <>
      <Roster targetId={targetId} accessRevision={status.accessRevision} />
      {!trip&&<CommitmentControls targetId={targetId} onChanged={() => setRefresh(value => value + 1)} />}
    </>}
    {pending ? <div className="grid gap-2 rounded-xl border border-dashboard p-4">
      <p>{pending.action === "withdraw" ? "Withdraw from this date?" : pending.action === "request" ? "Send your request for this date?" : "Confirm your place on this date?"}</p>
      <button type="button" className={button} disabled={busy} onClick={submit}>Confirm {labels[pending.action].toLowerCase()}</button>
      <button type="button" className={button} disabled={busy} onClick={() => setPending(undefined)}>Back</button>
    </div> : status?.nextActions.map(action => <button type="button" key={action} className={button}
      disabled={busy} onClick={() => setPending({ action, snapshot: status, key: crypto.randomUUID() })}>{exploreDate && action === "join" ? "Join free" : labels[action]}</button>)}
    {logistics && <dl className="grid gap-2">
      {(["meeting", "pickup", "joining"] as const).map((key, index) => logistics[key] && <div key={key}>
        <dt className="text-sm font-medium">{["Meeting point", "Pickup", "Joining instructions"][index]}</dt>
        <dd className="whitespace-pre-wrap break-words">{logistics[key]}</dd>
      </div>)}
    </dl>}
    {(status?.status === "requested" || status?.status === "confirmed") &&
      <Link className="text-sm underline" to={timelineTargetPath(targetId)}>View in Timeline</Link>}
  </section>;
}
