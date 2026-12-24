import { Bell } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";
import { timelineEnabled, timelineTargetPath } from "./timelineNavigation";

type Alert = { id: string; targetId: string; type: string; createdAt: string; readAt: string | null };
type AlertPage = { items: Alert[]; nextCursor: string | null };

export function NotificationBell() {
  const { generation, isAuthenticated, status } = useAuthStore();
  if (!timelineEnabled() || !isAuthenticated || !["viewer", "active-complete", "active-incomplete"].includes(status)) return null;
  return <BellMenu key={generation} />;
}

function BellMenu() {
  const { t } = useTranslation();
  const location = useLocation();
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Alert[]>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const recheck = () => { setItems(undefined); setRefresh(value => value + 1); };
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, []);

  useEffect(() => { setOpen(false); }, [location.key]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    request("viewer/notifications?limit=10").then((page: AlertPage) => {
      if (active) setItems(page.items);
    }).catch(() => { if (active) { setItems(undefined); setFailed(true); } });
    return () => { active = false; };
  }, [refresh, open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const labels: Record<string, string> = {
    invitation: t("timeline.invitation", "Invitation"),
    request: t("timeline.joinRequest", "Join request"),
    approval: t("timeline.participationUpdate", "Participation update"),
    cancellation: t("timeline.cancellation", "Cancellation or withdrawal"),
    schedule: t("timeline.scheduleChange", "Schedule changed"),
    ended_early: t("timeline.tripEndedEarly", "Trip ended early"),
    access: t("timeline.accessChange", "Access changed"),
  };

  return <div className="relative" ref={container} onKeyDown={event => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <button type="button" ref={trigger} aria-label={t("timeline.notifications", "Notifications")}
      aria-expanded={open} aria-controls={open ? id : undefined}
      className="relative grid h-11 w-11 place-items-center rounded-full text-dashboard hover:bg-dashboard-muted"
      onClick={() => setOpen(value => !value)}>
      <Bell size={20} aria-hidden />
      {items?.some(item => !item.readAt) && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-dashboard-accent"
        role="img" aria-label={t("timeline.unread", "Unread notifications")} />}
    </button>
    {open && <section id={id} aria-label={t("timeline.notifications", "Notifications")}
      className="absolute right-0 top-full z-[120] grid max-h-[min(65vh,32rem)] w-[min(20rem,calc(100vw-5rem))] gap-3 overflow-auto rounded-xl border border-dashboard bg-dashboard-sidebar p-4 text-dashboard shadow-dashboard-elevated">
      <h2 className="font-semibold">{t("timeline.notifications", "Notifications")}</h2>
      {failed ? <p role="alert">{t("timeline.notificationsUnavailable", "Notifications are unavailable.")}{" "}
        <button className="underline" onClick={() => setRefresh(value => value + 1)}>{t("timeline.retry", "Retry")}</button></p>
        : !items ? <p role="status">{t("timeline.loading", "Loading…")}</p>
        : !items.length ? <p>{t("timeline.noNotifications", "No notifications yet.")}</p>
        : <ul className="divide-y divide-dashboard">{items.map(item => <li key={item.id}>
          <Link className={"block min-h-11 rounded-lg px-2 py-2 hover:bg-dashboard-muted " + (!item.readAt ? "font-semibold" : "")}
            to={timelineTargetPath(item.targetId)} onClick={() => {
              if (!item.readAt) void request("viewer/notifications/" + encodeURIComponent(item.id) + "/read", {})
                .catch(() => undefined).finally(() => setRefresh(value => value + 1));
              setOpen(false);
            }}>
            {labels[item.type] ?? t("timeline.update", "Activity update")}
            <time dateTime={item.createdAt} className="block text-xs font-normal text-dashboard-muted">
              {new Date(item.createdAt).toLocaleString()}
            </time>
          </Link>
        </li>)}</ul>}
    </section>}
  </div>;
}
