import {ScheduledStart} from "../shared/ScheduledStart";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { timelinePage, type TimelineItem, type TimelinePage } from "../../../../tunes/shared/phase1/timeline";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";
import { NotificationBell } from "./NotificationBell";
import { timelinePath } from "./timelineNavigation";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const button = "inline-flex min-h-11 items-center rounded-lg border border-dashboard px-3 py-2 text-sm font-medium hover:bg-dashboard-muted";
const protectedKeys = ["meeting", "pickup", "joining"] as const;

export default function Timeline() {
  const { generation, status } = useAuthStore();
  const viewerShell = status !== "active-complete";
  return <div className={viewerShell ? "dashboard-theme dashboard-theme-dark min-h-screen bg-dashboard-bg font-poppins text-dashboard" : ""}>
    {viewerShell && <header className="mx-auto flex max-w-3xl items-center justify-between border-b border-dashboard px-5 py-2">
      <Link className={button} to="/home">Dashboard</Link><NotificationBell />
    </header>}
    <TimelineContent key={generation} />
  </div>;
}

function TimelineContent() {
  const { t } = useTranslation();
  const [search] = useSearchParams();
  const focus = search.get("target");
  return <main className="mx-auto grid max-w-3xl gap-6 p-5 text-dashboard sm:p-8">
    <div>
      {focus && <Link to={timelinePath} className={button + " mb-4"}>{t("timeline.all", "Back to Timeline")}</Link>}
      <h1 className="text-3xl font-semibold">{t("timeline.title", "Timeline")}</h1>
      <p className="mt-1 text-sm text-dashboard-muted">{t("timeline.description", "Your dates, requests and invitations.")}</p>
    </div>
    {focus && !uuid.test(focus) ? <p role="alert">{t("timeline.unavailableDate", "This date is unavailable.")}</p> :
      <TimelineList key={focus ?? "all"} targetId={focus} />}
  </main>;
}

function TimelineList({ targetId }: { targetId: string | null }) {
  const { t } = useTranslation();
  const [page, setPage] = useState<TimelinePage>();
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const epoch = useRef(0);
  const endpoint = targetId ? "viewer/timeline?targetId=" + encodeURIComponent(targetId) : "viewer/timeline?limit=20";

  useEffect(() => {
    const current = ++epoch.current;
    const recheck = () => { ++epoch.current; setPage(undefined); setRefresh(n => n + 1); };
    window.addEventListener("focus", recheck);
    setError(false);
    setLoadingMore(false);
    request(endpoint).then(result => timelinePage.parse(result)).then(result => {
      if (current === epoch.current) setPage(result);
    }).catch(() => { if (current === epoch.current) { setPage(undefined); setError(true); } });
    return () => { ++epoch.current; window.removeEventListener("focus", recheck); };
  }, [endpoint, refresh]);

  async function loadMore() {
    if (loadingMore || !page?.nextCursor) return;
    const current = epoch.current;
    setLoadingMore(true);
    try {
      const result = timelinePage.parse(await request(endpoint + "&cursor=" + encodeURIComponent(page.nextCursor)));
      if (current === epoch.current) {
        const seen = new Set(page.items.map(item => item.targetId));
        setPage({ ...result, items: [...page.items, ...result.items.filter(item => !seen.has(item.targetId))] });
      }
    } catch {
      if (current === epoch.current) { setPage(undefined); setError(true); }
    } finally {
      if (current === epoch.current) setLoadingMore(false);
    }
  }

  if (error) return <p role="alert">{t("timeline.loadFailed", "Timeline couldn’t load.")}{" "}
    <button className={button} onClick={() => setRefresh(n => n + 1)}>{t("timeline.retry", "Retry")}</button></p>;
  if (!page) return <p role="status">{t("timeline.loading", "Loading…")}</p>;
  if (!page.items.length) return <p className="rounded-xl border border-dashboard p-5">
    {targetId ? t("timeline.unavailableDate", "This date is unavailable.") :
      t("timeline.empty", "Dates appear here when you host, request to join, or receive an invitation.")}
  </p>;
  return <>
    <ul className="grid gap-3">{page.items.map(item => <TimelineCard key={item.targetId} item={item} />)}</ul>
    {page.nextCursor && <button type="button" className={button + " justify-self-start"} disabled={loadingMore}
      onClick={() => void loadMore()}>{loadingMore ? t("timeline.loading", "Loading…") : t("timeline.loadMore", "Load more")}</button>}
  </>;
}

function dateLabel(start: string, end: string | null, zone: string | null, locale: string) {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone ?? undefined });
  const first = format.format(new Date(start));
  return end ? first + " – " + format.format(new Date(end)) : first;
}

function TimelineCard({ item }: { item: TimelineItem }) {
  const { t, i18n } = useTranslation();
  const [logistics, setLogistics] = useState<Partial<Record<(typeof protectedKeys)[number], string>>>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const states = {
    scheduled: t("timeline.scheduled", "Scheduled"), invited: t("timeline.invited", "Invited"),
    requested: t("timeline.requested", "Request pending"), confirmed: t("timeline.confirmed", "You’re going"),
    withdrawn: t("timeline.withdrawn", "Withdrawn"), declined: t("timeline.declined", "Declined"),
    removed: t("timeline.removed", "Removed"), cancelled: t("timeline.cancelled", "Cancelled"),
  };
  const organizer = item.roles.includes("organizer");
  const statusLabel=item.historicalTrip&&item.status==="confirmed"
    ? t("timeline.previouslyConfirmed","Previously confirmed")
    : states[item.status];
  async function viewLogistics() {
    setBusy(true); setFailed(false); setLogistics(undefined);
    try {
      const result = await request("participation/" + encodeURIComponent(item.targetId) + "/logistics");
      setLogistics(result.logistics);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <li className="grid min-w-0 gap-3 rounded-2xl border border-dashboard bg-dashboard-sidebar p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <h2 className="break-words text-lg font-semibold">{item.title ?? t("timeline.date", "Activity date")}</h2>
      <span className="rounded-lg bg-dashboard-muted px-2 py-1 text-sm">{statusLabel}</span>
    </div>
    {item.endedEarly&&<p role="status" className="text-sm text-dashboard-muted">Trip ended early; participation history is retained.</p>}
    {item.startsAt && item.timeZone ? <div className="text-sm text-dashboard-muted">
      <ScheduledStart instant={item.startsAt} eventZone={item.timeZone}/>
      {item.endsAt&&<div>{t("timeline.ends","Ends")} · <time dateTime={item.endsAt}>
        {dateLabel(item.endsAt,null,item.timeZone,i18n.language)}
      </time></div>}
    </div> : item.startsAt && <time dateTime={item.startsAt} className="text-sm text-dashboard-muted">
      {dateLabel(item.startsAt, item.endsAt, item.timeZone, i18n.language)}{item.timeZone && " · " + item.timeZone}
    </time>}
    <div className="flex flex-wrap gap-2">
      {item.roles.includes("viewer") && <span className="text-sm text-dashboard-muted">{t("timeline.viewerRole", "Viewer")}</span>}
      {item.roles.includes("editor") && <span className="text-sm text-dashboard-muted">{t("timeline.editorRole", "Editor")}</span>}
      {organizer && item.tripId && <Link className={button} to={"/recommendations/guides/trips/"+item.tripId}>
        {t("timeline.manageTrip","Manage trip")}</Link>}
      {organizer && item.offeringId && <Link className={button} to={"/recommendations?host=" + encodeURIComponent(item.offeringId) + (item.runId ? "&run=" + encodeURIComponent(item.runId) : "")}>
        {t("timeline.manage", "Manage experience")}</Link>}
      {!item.historicalTrip&&(item.status === "confirmed" || (organizer && item.status === "scheduled")) &&
        <button type="button" className={button} disabled={busy} onClick={() => logistics ? setLogistics(undefined) : void viewLogistics()}>
          {logistics ? t("timeline.hideDetails", "Hide meeting details") : t("timeline.meetingDetails", "Meeting details")}
        </button>}
    </div>
    {item.status === "invited" && <p className="text-sm text-dashboard-muted">{t("timeline.invitationEmail", "Open the invitation in your email to respond.")}</p>}
    {failed && <p role="alert">{t("timeline.unavailableDetails", "Meeting details are unavailable.")}</p>}
    {logistics && (protectedKeys.some(key => logistics[key]) ?
      <div className="grid gap-2 whitespace-pre-wrap break-words rounded-xl bg-dashboard-muted p-3 text-sm">
        {protectedKeys.map(key => logistics[key] && <p key={key}>{logistics[key]}</p>)}
      </div> : <p>{t("timeline.noDetails", "Meeting details haven’t been added.")}</p>)}
  </li>;
}
