import { useLayoutEffect } from "react";
import { useApolloClient } from "@apollo/client";
import useAuthStore from "../store/store";
import { useCityStore } from "../store/useCityStore";
import useSetupStore from "../store/useSetupStore";
import { queryClient } from "../lib/queryClient";
import { useSessionLifecycle } from "../lib/sessionBootstrap";
import { clearReturnIntent } from "../features/Authentication/returnIntent";

/** Invalidate immediately, before a new generation can populate the same caches. */
export default function AccountGenerationCacheReset() {
  const apollo = useApolloClient();
  useSessionLifecycle();
  useLayoutEffect(() => useAuthStore.subscribe((current, previous) => {
    if (current.generation === previous.generation) return;
    if (current.status === "signed-out") clearReturnIntent();
    if (!previous.isAuthenticated && previous.generation === 0) return;
    useCityStore.getState().setSelectedCity(null);
    void queryClient.cancelQueries();
    queryClient.clear();
    void apollo.clearStore().catch(() => undefined);
    if (useSetupStore.getState().accountScope) {
      useSetupStore.setState({ accountScope: null, sessionGeneration: null, isProfileComplete: false, isRecommendationsComplete: false });
    }
    try {
      for (const key of ["explorers.publishNudge.v1", "recommendationStep", "recommendationCompletedSteps", "profileStep", "profileCompletedSteps"]) {
        sessionStorage.removeItem(key);
      }
    } catch { /* Site storage is unavailable. */ }
  }), [apollo]);
  return null;
}
