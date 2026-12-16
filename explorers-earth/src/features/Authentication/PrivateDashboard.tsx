import { NotificationBell } from "../Participation/NotificationBell";
import { timelineEnabled, timelinePath } from "../Participation/timelineNavigation";
import { PendingClaim } from "../Phase1/ClaimProfile";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, LockKeyhole, X } from "lucide-react";
import { LogoFull } from "../../assets/icons/EoeLogo";
import { authClient } from "../../lib/authClient";
import useAuthStore from "../../store/store";

export default function PrivateDashboard({ signOut }: { signOut: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, status } = useAuthStore();
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef<string>();
  const pending = status === "claim-pending";
  const restricted = status === "restricted";
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    attempt.current ??= crypto.randomUUID();
    try {
      if (await authClient.startPublishing(attempt.current)) navigate("/onboarding");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const button = "inline-flex min-h-11 items-center gap-2 rounded-xl bg-dashboard-accent px-5 py-3 text-sm font-semibold hover:opacity-90 disabled:opacity-60";

  return <div className="dashboard-theme dashboard-theme-dark min-h-screen bg-dashboard-bg text-dashboard font-poppins">
    <header className="border-b border-dashboard">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
        <LogoFull className="h-8 w-36" />
        <div className="flex items-center gap-2">
        <NotificationBell />
        <button type="button" className="min-h-11 text-sm font-medium hover:underline" onClick={() => signOut()}>
          {t("visitor.signOut", "Sign out")}
        </button>
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-3xl px-6 py-12 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        {restricted ? t("visitor.restricted", "Access restricted") : pending ? t("visitor.pending", "Claim pending") : t("visitor.dashboardTitle", "My dashboard")}
      </h1>
      <p className="mt-3 break-words text-sm text-dashboard-muted">
        {t("visitor.signedIn", "Signed in as {{name}}", { name: user?.email || user?.displayName || user?.username })}
      </p>
      {timelineEnabled() && !pending && !restricted && <Link className="mr-4 inline-block min-h-11 py-3 underline" to={timelinePath}>{t("timeline.title", "Timeline")}</Link>}
      {pending && <PendingClaim />}
      {import.meta.env.VITE_PHASE1_SAVED === "true" && <a className="inline-block min-h-11 py-3 underline" href="/recommendations/saved">Saved</a>}
      {restricted || pending ? <p className="mt-8 max-w-lg text-dashboard-muted">
        {pending ? t("visitor.pendingDetail", "Your profile claim is under review. You can continue browsing while you wait.")
          : t("visitor.restrictedDetail", "You can’t publish with this account. Sign out to use another Google account.")}
      </p> : <>
        <p className="mt-8 flex items-center gap-2 text-sm">
          <LockKeyhole aria-hidden="true" size={17} /> {t("visitor.private", "Only you can see this dashboard.")}
        </p>
        {dismissed ? <Link to="/onboarding" className="mt-6 inline-block text-sm text-dashboard-accent underline">
          {t("visitor.setup", "Set up profile")}
        </Link> : <section className="relative mt-6 rounded-2xl border border-dashboard bg-dashboard-sidebar p-6 sm:p-8">
          <h2 className="pr-8 text-xl font-semibold">{t("visitor.publishTitle", "Share your recommendations")}</h2>
          <p className="my-4 max-w-lg text-sm leading-6 text-dashboard-muted">
            {status === "viewer"
              ? t("visitor.publishDetail", "Create a private profile to start writing. You choose when to make it public.")
              : t("visitor.reminder", "Your profile is private. Finish setting it up when you’re ready to share.")}
          </p>
          {status === "viewer" ? <button type="button" disabled={busy} onClick={start} className={button}>
            {busy ? t("visitor.starting", "Creating your profile…") : t("visitor.start", "Start publishing")}
            <ArrowRight aria-hidden="true" size={16} />
          </button> : <>
            <Link to="/onboarding" className={button}>{t("visitor.continue", "Continue setup")}</Link>
            <button type="button" className="absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"
              aria-label={t("visitor.dismiss", "Dismiss setup reminder")} onClick={() => setDismissed(true)}>
              <X aria-hidden="true" size={18} />
            </button>
          </>}
          {failed && <p role="alert" className="mt-4 text-sm text-amber-300">
            {t("visitor.failed", "We couldn’t create your profile. Please try again.")}
          </p>}
        </section>}
      </>}
    </main>
  </div>;
}
