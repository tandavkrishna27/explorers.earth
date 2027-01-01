import { useEffect, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Link, useNavigate } from "react-router-dom";
import Button from "../../components/ui/Button";
import ProfileClaimScreen from "./ProfileClaimScreen";
import {
  confirmProfileClaim,
  readClaimStatus,
  startClaimGoogleSignIn,
  startClaimInstagramConnection,
} from "./claimApi";

type ClaimPageState =
  | { kind: "loading" | "unavailable" | "failed" }
  | { kind: "ready"; claim: NonNullable<Awaited<ReturnType<typeof readClaimStatus>>> };

const linkClass = "inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";

function openAuthorization(start: (signal: AbortSignal) => Promise<string>) {
  return async (signal: AbortSignal) => {
    const url = await start(signal);
    if (!signal.aborted) window.location.assign(url);
  };
}

export default function ProfileClaimContinue() {
  const navigate = useNavigate();
  const [page, setPage] = useState<ClaimPageState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void readClaimStatus(controller.signal).then(
      claim => {
        if (!controller.signal.aborted) setPage(claim ? { kind: "ready", claim } : { kind: "unavailable" });
      },
      () => {
        if (!controller.signal.aborted) setPage({ kind: "failed" });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  return (
    <main className="dashboard-theme bg-dashboard-bg text-dashboard flex min-h-[100dvh] items-center px-4 py-8 sm:px-6">
      <Helmet>
        <title>Claim profile | Explorers</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <div className="mx-auto w-full max-w-lg">
        {page.kind === "ready" ? (
          <>
            <ProfileClaimScreen
              target={page.claim.target}
              state={page.claim.state}
              onSignIn={openAuthorization(startClaimGoogleSignIn)}
              onConnectInstagram={openAuthorization(startClaimInstagramConnection)}
              onConfirm={confirmProfileClaim}
              onRequestHelp={() => void navigate("/contact")}
              onSuccess={() => setComplete(true)}
            />
            {complete && (
              <Link className={`${linkClass} mt-2`} to={`/${page.claim.target.username}`}>View profile</Link>
            )}
          </>
        ) : (
          <section aria-labelledby="claim-page-title" className="rounded-2xl border border-dashboard bg-dashboard-sidebar p-5 sm:p-8">
            <h1 id="claim-page-title" className="text-2xl font-semibold">Claim profile</h1>
            {page.kind === "loading" && <p className="mt-4" role="status">Checking your claim…</p>}
            {page.kind === "unavailable" && (
              <p className="mt-4" role="status">This profile claim is unavailable. Start again from the profile or contact support.</p>
            )}
            {page.kind === "failed" && (
              <p className="mt-4" role="alert">Could not check your claim. Please try again.</p>
            )}
            {page.kind !== "loading" && (
              <div className="mt-5 flex flex-wrap items-center gap-4">
                {page.kind === "failed" && (
                  <Button type="button" btnText="Try again" className="min-h-11"
                    onClickHandler={() => {
                      setPage({ kind: "loading" });
                      setAttempt(previous => previous + 1);
                    }} />
                )}
                <Link className={linkClass} to="/contact">Contact support</Link>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
