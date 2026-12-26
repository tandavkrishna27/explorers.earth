import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { request } from "../Phase1/shareEntry";
import DialogPanel from "../../components/ui/DialogPanel";
import {createPortal} from "react-dom";

const actionSchema = z.enum(["approve", "decline", "remove"]);
type Action = z.infer<typeof actionSchema>;
const pageSchema = z.object({
  items: z.array(z.object({
    rosterSubjectId: z.uuid(),
    status: z.enum(["requested", "confirmed", "withdrawn", "declined", "removed", "cancelled"]),
    displayName: z.string().nullable(),
    participationRevision: z.int().positive(),
    nextActions: z.array(actionSchema),
  })),
  nextCursor: z.uuid().nullable(),
  scheduleRevision: z.int().positive(),
  accessRevision: z.int().positive(),
});
const invitationPage = z.object({ invitations: z.array(z.object({
  id: z.uuid(), role: z.literal("participant"), email: z.string().nullable(), generation: z.int().positive(),
  expiresAt: z.string(), state: z.enum(["pending", "expired", "revoked", "declined", "accepted"]),
})) });
type Invitation = z.infer<typeof invitationPage>["invitations"][number];
type Page = z.infer<typeof pageSchema>;
type Person = Page["items"][number];
const button = "min-h-11 rounded-lg border border-dashboard px-3 py-2 text-sm disabled:opacity-50";

export function Roster({ targetId, accessRevision, readOnly, tripWorkspace=false, onRosterChange }: {
  targetId:string;accessRevision:number;readOnly?:boolean;tripWorkspace?:boolean;onRosterChange?:()=>void;
}) {
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [invitations, setInvitations] = useState<Invitation[]>();
  const [moreInvites, setMoreInvites] = useState(false);
  const [email, setEmail] = useState("");
  const [inviting,setInviting]=useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [confirmation, setConfirmation] = useState<{ person: Person; action: Action; key: string }>();
  const epoch = useRef(0);
  const inflight = useRef(false);
  const endpoint = "participation/" + targetId;

  useEffect(() => {
    const current = ++epoch.current;
    setPage(undefined);
    setConfirmation(undefined);
    request(endpoint + "/roster").then(pageSchema.parse).then(result => {
      if (epoch.current === current) setPage(result);
    }).catch(() => {
      if (epoch.current === current) setError("Participants are unavailable.");
    });
    return () => { epoch.current++; };
  }, [endpoint, refresh]);

  async function run(action: () => Promise<void>) {
    if (inflight.current) return;
    inflight.current = true;
    const current = epoch.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      if (epoch.current !== current) return;
      const status = (failure as { status?: number }).status;
      if (status === 409 || status === 403 || status === 404) {
        setError("The roster or access changed. Review the current details.");
        setRefresh(value => value + 1);
      } else {
        setError("Could not complete this action. Try again.");
      }
    } finally {
      inflight.current = false;
      if (epoch.current === current) setBusy(false);
    }
  }

  function loadMore() {
    if (!page?.nextCursor) return;
    const current = epoch.current;
    void run(async () => {
      const next = pageSchema.parse(await request(endpoint + "/roster?cursor=" + page.nextCursor));
      if (epoch.current !== current) return;
      if (page.scheduleRevision !== next.scheduleRevision || page.accessRevision !== next.accessRevision) {
        setRefresh(value => value + 1);
        return;
      }
      const seen = new Set(page.items.map(person => person.rosterSubjectId));
      setPage({ ...next, items: [...page.items, ...next.items.filter(person => !seen.has(person.rosterSubjectId))] });
    });
  }

  function confirm() {
    if (!confirmation || !page) return;
    const current = epoch.current;
    const { person, action, key } = confirmation;
    void run(async () => {
      await request(endpoint + "/decision", {
        action, rosterSubjectId: person.rosterSubjectId, expectedParticipationRevision: person.participationRevision,
        expectedScheduleRevision: page.scheduleRevision, expectedAccessRevision: page.accessRevision,
      }, undefined, "POST", key);
      if (epoch.current === current) {
        setNotice("Participation updated.");
        setRefresh(value => value + 1);
        onRosterChange?.();
      }
    });
  }

  const invitationPath = "targets/" + targetId + "/invitations";

  async function loadInvitations(append = false) {
    const current = epoch.current;
    const after = append && invitations?.length ? invitations[invitations.length - 1].id : undefined;
    const { invitations: rows } = invitationPage.parse(await request(invitationPath + (after ? "?after=" + after : "")));
    if (epoch.current !== current) return;
    setInvitations(previous => append ? [...previous ?? [], ...rows] : rows);
    setMoreInvites(rows.length === 50);
  }

  function manageInvitation(row: Invitation, action: "resend" | "revoke") {
    void run(async () => {
      if (action === "resend") {
        await request(invitationPath, {email:row.email, expectedRevision:page?.accessRevision ?? accessRevision,
          role:"participant", invitationId:row.id, generation:row.generation});
      } else {
        await request("invitations/" + row.id + "/decision", {action:"revoke"});
      }
      await loadInvitations();
    });
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = epoch.current;
    void run(async () => {
      await request(invitationPath, {
        email: email.trim(), expectedRevision: page?.accessRevision ?? accessRevision, role: "participant",
      });
      if (epoch.current === current) {
        setNotice("Invitation created.");
        setEmail("");
        setInviting(false);
        if(invitations) await loadInvitations();
      }
    });
  }

  const closeInvite=()=>{if(!busy){setInviting(false);setEmail("");setError("");}};
  const inviteForm=<form className="grid gap-3" onSubmit={invite}>
    <label className="grid gap-1">Invite by email
      <input type="email" autoComplete="off" data-autofocus required value={email} maxLength={254}
        onChange={event=>setEmail(event.target.value)} className="min-h-11 rounded-lg border border-dashboard bg-transparent px-3 py-2" />
    </label>
    {tripWorkspace&&error&&<p role="alert">{error}</p>}
    <div className={"flex flex-wrap gap-2 "+(tripWorkspace?"justify-end":"")}>
      {tripWorkspace&&<button type="button" className={button} disabled={busy} onClick={closeInvite}>Cancel</button>}
      <button className={button} disabled={busy||!email.trim()} type="submit">Invite participant</button>
    </div>
  </form>;
  return <section aria-label="Participant roster" className={tripWorkspace?"grid min-w-0 gap-3":"grid gap-3 rounded-xl border border-dashboard p-4"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{readOnly ? "Participant history" : tripWorkspace?"Roster":"Manage participants"}</h2>
      {tripWorkspace&&!readOnly&&<button type="button" className={button+" bg-blue-700 text-white"} onClick={()=>{setEmail("");setError("");setInviting(true);}}>Invite guest</button>}
    </div>
    {error && !inviting && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {page?.items.length === 0 && <p>No participants yet.</p>}
    {page && <ul className="grid gap-2">
      {page.items.map(person => <li key={person.rosterSubjectId} className="grid gap-2 border-b border-dashboard pb-3">
        <div><span className="font-medium">{person.displayName || "Participant"}</span> · <span>{person.status}</span></div>
        {!readOnly && <div className="flex flex-wrap gap-2">
          {person.nextActions.map(action => <button type="button" key={action} className={button} disabled={busy || !!confirmation}
            onClick={() => setConfirmation({ person, action, key: crypto.randomUUID() })}>{action[0].toUpperCase() + action.slice(1)}</button>)}
        </div>}
      </li>)}
    </ul>}
    {!readOnly && confirmation && <div className="grid gap-2">
      <p>Confirm {confirmation.action} for {confirmation.person.displayName || "this participant"}?</p>
      <button type="button" className={button} disabled={busy} onClick={confirm}>Confirm {confirmation.action}</button>
      <button type="button" className={button} disabled={busy} onClick={() => setConfirmation(undefined)}>Back</button>
    </div>}
    {page?.nextCursor && <button type="button" className={button} disabled={busy} onClick={loadMore}>Load more participants</button>}
    {!readOnly && <>
    {tripWorkspace?(inviting&&createPortal(<div className="dashboard-theme fixed inset-0 z-[150] flex items-end justify-center bg-dashboard-overlay p-3 sm:items-center sm:p-4">
      <DialogPanel ariaLabel="Invite guest" onClose={closeInvite}
        className="max-h-[90dvh] w-full max-w-md overflow-auto rounded-2xl border border-dashboard bg-dashboard-modal p-5 text-dashboard">
        <h3 className="mb-3 text-xl font-semibold">Invite guest</h3>
        {inviteForm}
      </DialogPanel>
    </div>,document.body)):inviteForm}
    {!invitations && <button type="button" className={button} disabled={busy} onClick={() => void run(loadInvitations)}>Manage invitations</button>}
    {invitations && <>
      {invitations.length===0 && <p>No invitations yet.</p>}
      <ul className="grid gap-3">{invitations.map(row => <li key={row.id} className="grid gap-2 border-b border-dashboard pb-2">
        <span className="break-words">{row.email ?? "Invitation"} · {row.state}</span>
        {row.state==="pending" && <div className="flex flex-wrap gap-2">
          {row.email && <button type="button" className={button} disabled={busy} onClick={() => manageInvitation(row,"resend")}>Resend</button>}
          <button type="button" className={button} disabled={busy} onClick={() => manageInvitation(row,"revoke")}>Revoke invitation</button>
        </div>}
      </li>)}</ul>
      {moreInvites && <button type="button" className={button} disabled={busy} onClick={() => void run(() => loadInvitations(true))}>
        Load more invitations
      </button>}
    </>}</>}
  </section>;
}
