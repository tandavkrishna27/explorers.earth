import { lazy, Suspense } from "react";
import { timelineEnabled, timelinePath } from "../features/Participation/timelineNavigation";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import useAuthStore from "../store/store";
import { useLogout } from "../hooks/useLogout";
import { BootSplash } from "./EarthLoader";
import OnboardingCheckError from "./OnboardingCheckError";
import { useCanonicalAccount } from "../features/Profile/api/useCanonicalAccount";
import { authClient } from "../lib/authClient";
import PrivateDashboard from "../features/Authentication/PrivateDashboard";
import { useSessionBootstrap } from "../lib/sessionBootstrap";

const Timeline = lazy(() => import("../features/Participation/Timeline"));

export default function ProtectedRoute() {
  const { status, isAuthenticated, accountId, generation } = useAuthStore();
  // This gate renders a loader for "loading", so it has to be the thing that ends it.
  useSessionBootstrap();
  const location = useLocation();
  const logout = useLogout();
  const active = isAuthenticated && (status === "active-incomplete" || status === "active-complete");
  const account = useCanonicalAccount({ skip: !active });
  if (status === "loading") return <BootSplash />;
  if (status === "error") return <OnboardingCheckError onRetry={() => { void authClient.refresh(); }} onLogout={logout} />;
  if (status === "terminal") return <Navigate to="/reactivate" replace />;
  if (status === "recovery-only") return <Navigate to="/reactivate-confirm" replace />;
  const wantsTimeline = timelineEnabled() && location.pathname === timelinePath;
  if (wantsTimeline && isAuthenticated && status === "viewer") return <Suspense fallback={<BootSplash />}><Timeline key={generation} /></Suspense>;
  if (isAuthenticated && (status === "viewer" || status === "claim-pending" || status === "restricted")) {
    return location.pathname === "/home" ? <PrivateDashboard key={generation} signOut={logout} /> : <Navigate to="/home" replace />;
  }
  if (!active) return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />;
  if (account.isLoading) return <BootSplash />;
  if (account.error || !account.data) return <OnboardingCheckError onRetry={() => { void account.refetch(); }} onLogout={logout} />;
  if (account.data.id !== accountId) return <OnboardingCheckError onRetry={() => { void authClient.refresh(); }} onLogout={logout} />;
  const complete = account.data.onboardingStatus === "complete";
  if (!complete && wantsTimeline) return <Suspense fallback={<BootSplash />}><Timeline key={generation} /></Suspense>;
  if (!complete && location.pathname === "/home") return <PrivateDashboard key={generation} signOut={logout} />;
  const allowedDuringOnboarding = ["/onboarding", "/music", "/recommendations/music", "/instagram"];
  if (allowedDuringOnboarding.includes(location.pathname)) {
    if (location.pathname === "/onboarding" && complete) return <Navigate to="/home" replace />;
    return <Outlet key={generation} />;
  }
  if (!complete) return <Navigate to="/onboarding" replace />;
  return <Outlet key={generation} />;
}
