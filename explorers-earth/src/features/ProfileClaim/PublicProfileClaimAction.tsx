import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CLAIM_CONTINUATION_PATH, readProfileClaimAvailability, startProfileClaim } from "./claimApi";

type ClaimActionState = "hidden" | "ready" | "starting" | "failed" | "unavailable";

export default function PublicProfileClaimAction({ handle, color }: { handle: string; color: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [state, setState] = useState<ClaimActionState>("hidden");
  const lifetime = useRef<AbortController | null>(null);
  const starting = useRef(false);

  // Cancel in-flight work in the same commit that replaces this keyed profile.
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readProfileClaimAvailability(handle, controller.signal).then(available => {
      if (available && !controller.signal.aborted) setState("ready");
    }).catch(() => {
      // This optional action stays hidden if availability cannot be verified.
    });
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [handle]);

  const start = async () => {
    const signal = lifetime.current?.signal;
    if (!signal || starting.current || (state !== "ready" && state !== "failed")) return;
    starting.current = true;
    setState("starting");
    try {
      const started = await startProfileClaim(handle, signal);
      if (signal.aborted) return;
      if (started) {
        void navigate(CLAIM_CONTINUATION_PATH);
        return;
      }
      setState("unavailable");
    } catch {
      if (!signal.aborted) setState("failed");
    } finally {
      starting.current = false;
    }
  };

  if (state === "hidden") return null;

  return (
    <div className="mt-2 text-sm" style={{ color }}>
      {state === "unavailable" ? (
        <p role="alert">{t("publicProfile.claim.unavailable", "This profile claim is no longer available.")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-center gap-x-3">
            <span>{t("publicProfile.claim.unclaimed", "Unclaimed")}</span>
            <button type="button"
              className="profile-presentation-focus min-h-11 rounded px-2 font-semibold underline underline-offset-4 aria-disabled:opacity-50"
              aria-disabled={state === "starting"}
              onClick={() => void start()}
            >
              {t("publicProfile.claim.action", "Claim profile")}
            </button>
          </div>
          {state === "starting" && <p role="status">{t("publicProfile.claim.starting", "Opening your claim…")}</p>}
          {state === "failed" && <p role="alert">{t("publicProfile.claim.startFailed", "Could not open this claim. Please try again.")}</p>}
        </>
      )}
    </div>
  );
}
