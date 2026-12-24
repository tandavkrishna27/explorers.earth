import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isReservedHandle } from "../../../tunes/shared/explorersReservedHandles";
import { EarthLoader } from "../components/EarthLoader";
import { authClient } from "../lib/authClient";
import { clearReturnIntent, takeReturnIntent } from "../features/Authentication/returnIntent";
import useAuthStore, { broadcastSessionChange } from "../store/store";

/** Better Auth has already handled the provider callback and issued an HttpOnly session. */
export default function GoogleAuthRedirect() {
  const navigate = useNavigate();
  const { search } = useLocation();
  useEffect(() => {
    if (new URLSearchParams(search).has("error")) {
      clearReturnIntent();
      useAuthStore.getState().logout();
      navigate("/login?error=oauth_failed", { replace: true });
      return;
    }
    let live = true;
    const task = authClient.refresh();
    const generation = useAuthStore.getState().generation;
    // Another tab can settle a newer verification before our response even arrives.
    // Drop this tab's original navigation and let the normal route guard decide access.
    const unsubscribe = useAuthStore.subscribe(current => {
      if (!live || current.generation === generation || current.status === "loading") return;
      live = false;
      clearReturnIntent();
      navigate(current.status === "signed-out" ? "/login" : "/home", { replace: true });
    });
    void task.then(() => {
      if (!live || useAuthStore.getState().generation !== generation) return;
      const { status, isAuthenticated } = useAuthStore.getState();
      const intent = takeReturnIntent();
      if (isAuthenticated || status === "terminal") broadcastSessionChange();
      const resumeUrl = intent ? new URL(intent.route, window.location.origin) : undefined;
      const routeParts = resumeUrl?.pathname.split("/").filter(Boolean) ?? [];
      const resumeExploreDate = resumeUrl?.pathname === "/explore" && resumeUrl.searchParams.get("date") === intent?.target;
      const resumePublicTrip = routeParts.length === 4 && routeParts[1] === "guides" && routeParts[2] === "trips"
        && !isReservedHandle(decodeURIComponent(routeParts[0]))
        && decodeURIComponent(routeParts[3]) === intent?.target;
      const resumeParticipation = isAuthenticated && intent && (intent.action === "join" || intent.action === "request")
        && intent.target && intent.scheduleRevision && (resumeExploreDate || resumePublicTrip);
      const resumeGuideSave = isAuthenticated && status !== "restricted" && intent?.action === "save-guide" && intent.target && resumeUrl;
      navigate(isAuthenticated ? intent?.route ?? "/home"
        : status === "terminal" ? "/reactivate" : "/login?error=oauth_failed", { replace: true,
          ...(isAuthenticated && intent?.action === "save" && (intent.route === "/recommendations/saved" || intent.route === "/explore" || intent.route === "/explore?tab=lists") && { state: {save: intent.target} }),
          ...(resumeGuideSave && {state:{guideSave:{targetId:intent.target,path:resumeUrl.pathname,generation,expiresAt:intent.expiresAt}}}),
          ...(resumeParticipation && { state: { ...(resumeExploreDate && { explore: intent.exploreContext }), participation: {
            targetId: intent.target, action: intent.action, scheduleRevision: intent.scheduleRevision,
          } } }) });
    });
    return () => { live = false; unsubscribe(); };
  }, [navigate, search]);
  return <div className="bg-black"><EarthLoader context="login" statusMessage="Verifying your account..." /></div>;
}
