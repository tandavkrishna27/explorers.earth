import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";

type Choice = {
  id: string;
  kind: "recommendation" | "collection" | "entity" | "target";
  collectionId?: string;
  dishId?: string;
};
export const control = "inline-flex items-center justify-center rounded-xl min-h-11 border border-current px-4 py-2 text-sm font-medium disabled:opacity-50";

export function useSlow(busy: boolean) {
  const [slow, set] = useState(false);
  useEffect(() => {
    if (!busy) { set(false); return; }
    const timer = setTimeout(() => set(true), 3000);
    return () => clearTimeout(timer);
  }, [busy]);
  return slow;
}

// A return intent contains identifiers only. The callback never executes a write.
export function pendingChoice(target?: string): Choice | undefined {
  if (!target || !/^(collection|recommendation|entity|target)\.[\w-]+\.[\w-]*\.[\w-]*$/.test(target)) return;
  const [kind, id, collectionId, dishId] = target.split(".");
  return { kind: kind as Choice["kind"], id, collectionId: collectionId || undefined, dishId: dishId || undefined };
}

type SaveProps=Choice & {confirm?:boolean;onDone?:()=>void;returnTo?:"/explore"|"/explore?tab=lists"; list?:boolean;label?:string};

export function SaveAction(props:SaveProps) {
  if (import.meta.env.VITE_PHASE1_SAVED !== "true" || !props.id) return null;
  return <ScopedAction {...props} />;
}

function ScopedAction(props:SaveProps) {
  const generation = useAuthStore(state => state.generation);
  return <Action key={generation + JSON.stringify(props)} {...props} />;
}

function Action({id, kind, collectionId, dishId, confirm, onDone, returnTo, list,label:actionLabel}:SaveProps) {
  const { status, generation, isAuthenticated } = useAuthStore();
  useEffect(() => {
    if (status === "loading") void import("../../lib/sessionBootstrap").then(module => module.ensureSessionBootstrap());
  }, [status]);
  const [state, set] = useState("idle");
  const attempt = useRef<string>();
  const busy = state === "busy";
  const slow = useSlow(busy);
  const label = actionLabel ?? (dishId ? "Save dish" : kind === "recommendation" ? "Save tip" : (kind === "collection" || list) ? "Save list" : "Save item");
  async function save() {
    set("busy");
    try {
      if (!isAuthenticated) {
        const target = [kind,id,collectionId,dishId].join(".");
        if (!pendingChoice(target)) throw Error();
        const { authClient } = await import("../../lib/authClient");
        await authClient.startGoogleSignIn(false, {route:returnTo??"/recommendations/saved",action:"save",target});
        return;
      }
      attempt.current ??= crypto.randomUUID();
      await request("viewer/saved/" + encodeURIComponent(id), {kind, collectionId, dishId}, undefined, "PUT", attempt.current);
      if (generation !== useAuthStore.getState().generation) return;
      set("done");
      onDone?.();
    } catch (error) {
      set([403,404,410].includes((error as {status:number}).status) ? "removed" : "failed");
    }
  }
  if (state === "done") return <Link className={control} to="/recommendations/saved">View saved</Link>;
  if (state === "removed") return <span role="alert">This selection is unavailable.</span>;
  return <span className="inline-flex flex-wrap items-center gap-2 my-1 mr-2">
    {state === "failed" && <span role="alert">Couldn’t save.</span>}
    <button className={control} disabled={busy || status === "loading"} type="button"
      onClick={event => { event.stopPropagation(); void save(); }}>
      {busy ? slow ? "Still saving…" : "Saving…" : state === "failed" ? "Retry" : confirm ? "Confirm save" : label}
    </button>
  </span>;
}
