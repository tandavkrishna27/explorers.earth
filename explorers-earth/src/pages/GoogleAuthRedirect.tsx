import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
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
    void task.then(() => {
      if (!live || useAuthStore.getState().generation !== generation) return;
      const { status, isAuthenticated } = useAuthStore.getState();
      const intent = takeReturnIntent();
      if (isAuthenticated || status === "terminal") broadcastSessionChange();
      navigate(isAuthenticated ? intent?.route ?? "/home"
        : status === "terminal" ? "/reactivate" : "/login?error=oauth_failed", { replace: true });
    });
    return () => { live = false; };
  }, [navigate, search]);
  return <div className="bg-black"><EarthLoader context="login" statusMessage="Verifying your account..." /></div>;
}
