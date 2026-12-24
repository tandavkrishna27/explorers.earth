import { useEffect, useRef, useState } from "react";
import { Instagram } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import Button from "../../../components/ui/Button";
import { disconnectInstagram, openInstagramAuthorization, readInstagramConnection, startInstagramConnection } from "../api/instagramConnection";

type ConnectionState = Awaited<ReturnType<typeof readInstagramConnection>> | { kind: "loading" | "failed" };
type Notice = "connected" | "canceled" | "unsupported" | "error" | "startFailed" | "disconnectFailed" | "disconnected";

export default function InstagramConnectionSettings({ userId, isCurrent, visible }: { userId: string; isCurrent: () => boolean; visible: boolean }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [status, setStatus] = useState<ConnectionState>({ kind: "loading" });
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const action = useRef<AbortController | null>(null);
  const handledLocation = useRef<string>();
  const section = useRef<HTMLElement>(null);
  const shouldFocusSection = useRef(false);

  useEffect(() => {
    if (!isCurrent()) return;
    const controller = new AbortController();
    const canApply = () => !controller.signal.aborted && isCurrent();
    void readInstagramConnection(userId, controller.signal).then(
      (result) => { if (canApply()) setStatus(result); },
      () => { if (canApply()) setStatus({ kind: "failed" }); },
    );
    return () => {
      controller.abort();
      action.current?.abort();
    };
  }, [isCurrent, readAttempt, userId]);

  useEffect(() => {
    if (!isCurrent() || handledLocation.current === location.key) return;
    const params = new URLSearchParams(location.search);
    const result = params.get("instagram");
    if (result === null) return;
    handledLocation.current = location.key;
    if (result === "connected" || result === "canceled" || result === "unsupported" || result === "error") {
      setNotice(result);
      shouldFocusSection.current = true;
    }
    params.delete("instagram");
    const search = params.toString();
    void navigate({ pathname: location.pathname, search: search ? `?${search}` : "", hash: location.hash }, { replace: true, state: location.state });
  }, [isCurrent, location, navigate]);

  useEffect(() => {
    if (!shouldFocusSection.current || !visible || status.kind === "loading" || !section.current) return;
    shouldFocusSection.current = false;
    section.current.focus();
  }, [notice, status.kind, visible]);

  const updateConnection = async () => {
    if (status.kind !== "ready" || action.current || !isCurrent()) return;
    const controller = new AbortController();
    const canApply = () => !controller.signal.aborted && isCurrent();
    const disconnecting = status.connection !== null;
    action.current = controller;
    setBusy(true);
    setNotice(null);
    try {
      if (disconnecting) {
        await disconnectInstagram(userId, controller.signal);
        if (canApply()) {
          setStatus({ kind: "ready", connection: null });
          setNotice("disconnected");
        }
      } else {
        const url = await startInstagramConnection(userId, controller.signal);
        if (canApply()) openInstagramAuthorization(url);
      }
    } catch {
      if (canApply()) setNotice(disconnecting ? "disconnectFailed" : "startFailed");
    } finally {
      action.current = null;
      if (canApply()) setBusy(false);
    }
  };

  if (!visible || !isCurrent() || status.kind === "unavailable") return null;

  const connection = status.kind === "ready" ? status.connection : null;
  const callbackNotice = notice === "connected" && !connection ? "unconfirmed" : notice;

  return (
    <section ref={section} tabIndex={-1} aria-labelledby="connected-accounts-heading" className="mb-3 rounded-xl border border-dashboard bg-dashboard-sidebar p-4">
      <h2 id="connected-accounts-heading" className="text-sm font-semibold text-dashboard">{t("settings.connectedAccounts.heading")}</h2>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <Instagram aria-hidden="true" size={20} className="shrink-0 text-dashboard" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-dashboard">{t("settings.connectedAccounts.instagram")}</h3>
          <p className="mt-1 text-xs text-dashboard-muted">{t("settings.connectedAccounts.description")}</p>
          {status.kind === "failed" && (
            <p className="mt-2 text-sm text-dashboard-danger" role="alert">{t("settings.connectedAccounts.statusFailed")}</p>
          )}
          <div className="mt-2 text-sm text-dashboard" role="status">
            {status.kind === "loading" && t("settings.connectedAccounts.loading")}
            {status.kind === "ready" && (
              connection ? (
                <>
                  <p className="break-all">{t("settings.connectedAccounts.verified", { username: connection.username.replace(/^@/, "") })}</p>
                  <p className="mt-1 text-xs text-dashboard-muted">
                    {t("settings.connectedAccounts.verifiedOn", { date: new Date(connection.verifiedAt) })}
                  </p>
                </>
              ) : t("settings.connectedAccounts.notConnected")
            )}
            {busy && <p className="mt-1">{t(connection ? "settings.connectedAccounts.disconnecting" : "settings.connectedAccounts.starting")}</p>}
            {status.kind !== "loading" && callbackNotice && (
              <p className="mt-1">{t(`settings.connectedAccounts.notice.${callbackNotice}`)}</p>
            )}
          </div>
          {connection && <p className="mt-2 text-xs text-dashboard-muted">{t("settings.connectedAccounts.disconnectHelp")}</p>}
        </div>
        {status.kind === "ready" && (
          <Button type="button" variant={connection ? "secondary" : "primary"} size="small" aria-disabled={busy}
            className="aria-disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-dashboard-accent"
            btnText={t(connection ? "settings.connectedAccounts.disconnect" : "settings.connectedAccounts.connect")}
            onClickHandler={() => void updateConnection()} />
        )}
        {status.kind === "failed" && (
          <Button type="button" variant="secondary" size="small" btnText={t("settings.connectedAccounts.retry")}
            className="focus-visible:ring-2 focus-visible:ring-dashboard-accent"
            onClickHandler={() => {
              shouldFocusSection.current = true;
              setStatus({ kind: "loading" });
              setReadAttempt(attempt => attempt + 1);
            }} />
        )}
      </div>
    </section>
  );
}
