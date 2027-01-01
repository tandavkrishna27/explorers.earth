import { useEffect, useId, useRef, useState } from "react";
import Button from "../../components/ui/Button";
import type { ClaimState, ClaimTarget } from "./claimApi";

const blockedMessages: Record<Extract<ClaimState, { kind: "blocked" }>["reason"], string> = {
  alreadyClaimed: "This Explorers profile has already been claimed.",
  ambiguous: "More than one Explorers profile uses this Instagram handle.",
  existingProfile: "You already manage an Explorers profile. You can request help with this profile.",
};

type Action = "signIn" | "connect" | "confirm" | "help";
type ClaimAction = (signal: AbortSignal) => void | Promise<void>;

type ProfileClaimScreenProps = {
  target: ClaimTarget;
  /** The route supplies state from the authenticated session and claim service. */
  state: ClaimState;
  onSignIn: ClaimAction;
  onConnectInstagram: ClaimAction;
  /** Resolves after the claim service confirms ownership. */
  onConfirm: (signal: AbortSignal) => Promise<void>;
  /** Opens the help flow. A ticket is created by submitting that flow. */
  onRequestHelp: ClaimAction;
  onSuccess: () => void;
};

const actionErrors: Record<Action, string> = {
  signIn: "Could not start sign-in. Please try again.",
  connect: "Could not open Instagram. Please try again.",
  confirm: "Could not confirm your claim. Please try again.",
  help: "Could not open claim help. Please try again.",
};

const pendingMessages: Record<Action, string> = {
  signIn: "Starting sign-in…",
  connect: "Opening Instagram…",
  confirm: "Confirming your claim…",
  help: "Opening claim help…",
};

function displayHandle(handle: string | null): string | null {
  return handle?.trim().replace(/^@/, "") || null;
}

export default function ProfileClaimScreen({
  target, state, onSignIn, onConnectInstagram, onConfirm, onRequestHelp, onSuccess,
}: ProfileClaimScreenProps) {
  const heading = useId();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<Action | null>(null);
  const [complete, setComplete] = useState(false);
  const activeAction = useRef<AbortController | null>(null);

  useEffect(() => () => activeAction.current?.abort(), []);

  const expected = displayHandle(target.expectedInstagramHandle);
  const connected = state.kind === "signedIn" ? displayHandle(state.connectedInstagramHandle) : null;
  const matches = expected !== null && expected.toLowerCase() === connected?.toLowerCase();

  let instruction: string;
  let primaryAction: { kind: Action; label: string; run: ClaimAction } | undefined;
  if (state.kind === "blocked") {
    instruction = blockedMessages[state.reason];
  } else if (!expected) {
    instruction = "This Explorers profile is missing an Instagram handle. Request help to continue.";
  } else if (state.kind === "signedOut") {
    instruction = "Sign in to Explorers with Google, then connect the Instagram account shown above.";
    primaryAction = { kind: "signIn", label: "Sign in or create an account", run: onSignIn };
  } else if (matches) {
    instruction = "This Instagram account matches the profile. Confirm to claim it.";
    primaryAction = { kind: "confirm", label: "Confirm claim", run: onConfirm };
  } else {
    instruction = connected
      ? "This Instagram account doesn’t match the handle on the profile."
      : "Connect the Creator or Business Instagram account shown above to verify the profile.";
    primaryAction = {
      kind: "connect",
      label: connected ? "Connect another Instagram account" : "Connect Instagram",
      run: onConnectInstagram,
    };
  }

  const perform = async (action: Action, run: ClaimAction) => {
    if (activeAction.current) return;
    const controller = new AbortController();
    activeAction.current = controller;
    setPending(action);
    setError(null);
    try {
      await run(controller.signal);
    } catch {
      if (controller.signal.aborted) return;
      activeAction.current = null;
      setPending(null);
      setError(action);
      return;
    }
    if (controller.signal.aborted) return;
    setPending(null);
    if (action === "confirm") {
      setComplete(true);
      onSuccess();
    } else {
      activeAction.current = null;
    }
  };

  const buttonClass = "min-h-11 whitespace-normal aria-disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-dashboard-accent";

  return (
    <section aria-labelledby={heading} className="mx-auto w-full max-w-lg rounded-2xl border border-dashboard bg-dashboard-sidebar p-5 text-dashboard sm:p-8">
      <h1 id={heading} className="text-2xl font-semibold">Claim profile</h1>
      <div className="mt-5 flex items-center gap-4 rounded-xl border border-dashboard p-4">
        {target.photoUrl && (
          <img src={target.photoUrl} referrerPolicy="no-referrer" alt={`Profile photo of ${target.displayName}`} width={64} height={64} className="size-16 shrink-0 rounded-full object-cover" />
        )}
        <div className="min-w-0 break-words">
          <p className="font-semibold">{target.displayName}</p>
          <p className="text-sm text-dashboard-muted">Explorers @{target.username}</p>
          {expected && <p className="text-sm text-dashboard-muted">Expected Instagram @{expected}</p>}
        </div>
      </div>
      <div className="mt-5 space-y-2" role="status">
        {complete ? <p>Profile claimed.</p> : (
          <>
            {connected && <p className="break-words font-semibold">Connected Instagram @{connected}</p>}
            <p>{instruction}</p>
            {primaryAction?.kind === "connect" && (
              <p className="text-sm text-dashboard-muted">
                Explorers uses your Instagram account ID and username to verify this claim.
              </p>
            )}
            {pending && <p className="text-sm text-dashboard-muted">{pendingMessages[pending]}</p>}
          </>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-dashboard-danger">{actionErrors[error]}</p>}
      {!complete && (
        <div className="mt-5 flex flex-wrap gap-3">
          {primaryAction && (
            <Button
              btnText={primaryAction.label}
              aria-disabled={pending !== null}
              onClickHandler={() => void perform(primaryAction.kind, primaryAction.run)}
              className={buttonClass}
            />
          )}
          <Button
            btnText="Request help"
            variant={primaryAction ? "secondary" : "primary"}
            aria-disabled={pending !== null}
            onClickHandler={() => void perform("help", onRequestHelp)}
            className={buttonClass}
          />
        </div>
      )}
    </section>
  );
}
