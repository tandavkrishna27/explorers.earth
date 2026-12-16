import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Bookmark, LayoutDashboard, LogOut, UserRound } from "lucide-react";
import { useLogout } from "../../hooks/useLogout";
import { authClient } from "../../lib/authClient";
import { useSessionBootstrap } from "../../lib/sessionBootstrap";
import useAuthStore from "../../store/store";

const trigger = "profile-presentation-focus pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 bg-black/80 text-sm font-semibold text-white shadow-sm hover:bg-black";

function AccountMenu() {
  const { t } = useTranslation();
  const logout = useLogout();
  const user = useAuthStore(state => state.user);
  const name = user?.displayName || user?.username || user?.email;
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  return <div ref={container} className="relative pointer-events-auto" onKeyDown={event => {
    if (event.key === "Escape" && open) {
      setOpen(false);
      button.current?.focus();
    }
  }}>
    <button ref={button} className={trigger} type="button" aria-label={t("visitor.account", "Your account")}
      aria-expanded={open} onClick={() => setOpen(!open)}>
      {name ? Array.from(name)[0].toUpperCase() : <UserRound aria-hidden="true" size={20} />}
    </button>
    {open && <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-white/20 bg-neutral-950 p-2 text-left text-sm text-white shadow-xl">
      {name && <p className="mx-2 mb-1 break-words border-b border-white/20 py-3 font-medium">{name}</p>}
      <Link to="/home" className="flex min-h-11 items-center gap-3 rounded-lg px-3 hover:bg-white/10">
        <LayoutDashboard aria-hidden="true" size={17} /> {t("visitor.dashboard", "Dashboard")}
      </Link>
      {import.meta.env.VITE_PHASE1_SAVED === "true" && <Link to="/recommendations/saved" className="flex min-h-11 items-center gap-3 rounded-lg px-3 hover:bg-white/10">
        <Bookmark aria-hidden="true" size={17} /> Saved
      </Link>}
      <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 hover:bg-white/10" onClick={() => void logout()}>
        <LogOut aria-hidden="true" size={17} /> {t("visitor.signOut", "Sign out")}
      </button>
    </div>}
  </div>;
}

/** Resolve the visitor independently. The public profile belongs to the page owner. */
export default function VisitorMenu() {
  const { t } = useTranslation();
  const { pathname, search, hash } = useLocation();
  useSessionBootstrap();
  const { status, isAuthenticated, logoutError } = useAuthStore();
  const [failed, setFailed] = useState(false);

  if (status === "loading") return null;
  if (isAuthenticated) return <AccountMenu key={pathname} />;
  if (logoutError) return <Link className={trigger + " px-4"} to="/login">{t("auth.loginPage.retrySignOut", "Retry sign-out")}</Link>;
  if (status === "terminal") return <Link className={trigger + " px-4"} to="/reactivate">{t("visitor.recover", "Recover account")}</Link>;
  const signIn = () => {
    setFailed(false);
    void authClient.startGoogleSignIn(false, { route: pathname + search + hash, action: "visit" })
      .catch(() => setFailed(true));
  };
  return <div className="relative">
    <button type="button" className={trigger + " px-4"} onClick={signIn}>{t("visitor.signIn", "Sign in")}</button>
    {failed && <p role="alert" className="absolute right-0 mt-2 w-56 rounded-xl bg-neutral-950 p-3 text-sm text-white">
      {t("auth.loginPage.googleUnavailable", "Google sign-in is unavailable. Please try again.")}
    </p>}
  </div>;
}
