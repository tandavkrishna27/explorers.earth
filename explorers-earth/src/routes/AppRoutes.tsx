import { lazy, useEffect, useState } from "react";
import { InvitationDecision } from "../features/Phase1/InvitationDecision";
import { Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import RouteFallback from "../components/RouteFallback";
import usePageTracking from "../hooks/usePageTracking";
import StatePreservingRedirect from "./StatePreservingRedirect";

// Import route modules
import AuthRoutes from "./AuthRoutes";
import PublicRoutes from "./PublicRoutes";
import ProtectedRoutes from "./ProtectedRoutes";
import ProtectedRoute from "../components/ProtectedRoute";

// Import NotFound page
import NotFound from "../pages/NotFound";

const ExplorePage = lazy(() => import("../features/Explore/ExplorePage"));
const SavedPage = lazy(() => import("../features/Saved/SavedPage"));

const AppRoutes = () => {
  usePageTracking();
  const [exploreAvailable,setExploreAvailable]=useState(false);
  useEffect(()=>{
    if(import.meta.env.VITE_PHASE1_EXPLORE!=="true")return;
    const controller=new AbortController();
    fetch("/api/explorers/v1/public/explore/availability",{cache:"no-store",signal:controller.signal})
      .then(response=>{if(response.ok)setExploreAvailable(true);}).catch(()=>{});
    return ()=>controller.abort();
  },[]);

  return (
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      {exploreAvailable && <Route path="/explore" element={<ExplorePage />} />}
      {import.meta.env.VITE_PHASE1_SAVED === "true" && <Route path="/recommendations/saved" element={<SavedPage />} />}
      <Route path="/recommendations/access/:id" element={<InvitationDecision />} />
      <Route path="/recommendations/invite" element={<InvitationDecision />} />
      {/* Legacy Redirect Routes (handled before PublicRoutes :username/* matching).
          StatePreservingRedirect forwards location.state to the target page.
          /music stays registered after Music's removal so it is not read as a
          profile named "music". */}
      <Route path="/guides" element={<StatePreservingRedirect to="/recommendations/guides" />} />
      <Route path="/music/*" element={<StatePreservingRedirect to="/recommendations" />} />
      <Route path="/hub" element={<StatePreservingRedirect to="/recommendations" />} />

      {/* Auth Routes */}
      {AuthRoutes}

      {/* Protected Routes */}
      {ProtectedRoutes()}
      
      {/* Test: Subscription Plans route directly in AppRoutes */}
      <Route element={<ProtectedRoute />}>
      </Route>

      {/* Public Routes */}
      {PublicRoutes}

      {/* Specific 404 route for redirects */}
      <Route path="/404" element={<NotFound />} />

      {/* Catch-all Not Found Route - this will handle any unmatched routes */}
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  );
};

export default AppRoutes;
