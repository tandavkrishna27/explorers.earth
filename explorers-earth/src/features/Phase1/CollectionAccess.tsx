import { SharePanel } from "./SharePanel";
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { audienceSchema } from "../../../../tunes/shared/phase1/access";
import useAuthStore from "../../store/store";
import { refreshOwnerCaches } from "../shared/samples/useSampleCommands";

const revision = z.number().int().positive();
const access = z.object({
  targetId: z.uuid(), revision, audience: audienceSchema, published: z.boolean(), publiclyVisible: z.boolean(),
});
const preview = access.extend({
  sharingEnabled:z.boolean().optional(), ownerId: z.uuid(), collectionId: z.uuid(),
  connections: z.array(z.object({
    targetId: z.uuid(), revision, title: z.string().trim().min(1), canChangeVisibility: z.boolean(), canRemove: z.boolean(),
  })),
});
type Preview = z.infer<typeof preview>;
type Choice = "keep" | "remove" | "change-visibility";
type Collection = { id: string; title: string; status?:"draft"|"public" };
export type Outcome = "cancelled" | "legacy" | "saved" | "limited";
export type CollectionReview = {
  next: "public" | "draft";
  list: Collection;
  finish: (result: Outcome) => void;
  writing: { current: boolean };
};
type AccessView=Pick<Preview,"audience"|"published"|"publiclyVisible">;
type Props = { list: Collection; children?: ReactNode|((access:AccessView)=>ReactNode); review?: CollectionReview; summaryOnly?:boolean; shareSubject?:"guide"; onRefreshed?:()=>void };

const baseUrl = "/api/explorers/v1/targets";
const options = { credentials: "include", cache: "no-store" } as const;

// Public pages never pass a collection. Keep previews local to the open owner
// surface and discard choices on navigation, sign-out and session changes.
export function CollectionAccess({ list, review, children,summaryOnly,shareSubject,onRefreshed }: Props) {
  const { accountId, generation } = useAuthStore();
  if (!accountId) return null;
  return <AccessPanel key={`${generation}:${accountId}:${list.id}`} ownerId={accountId} generation={generation}
    list={list} review={review} summaryOnly={summaryOnly} shareSubject={shareSubject} onRefreshed={onRefreshed}>{children}</AccessPanel>;
}

function AccessPanel({ list, review, children, ownerId, generation,summaryOnly,shareSubject,onRefreshed }: Props & { ownerId: string; generation: number }) {
  const { t } = useTranslation();
  const client = useContext(QueryClientContext);
  const fieldId = useId();
  const [data, setData] = useState<Preview | "legacy" | null>(null);
  const [failure, setFailure] = useState<"unavailable" | "conflict" | "uncertain" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [saving, setSaving] = useState(false);
  const shareWrite = useRef(false);
  const writing = review?.writing ?? shareWrite;
  const controller = useRef<AbortController | null>(null);
  const id = list.id;
  const finish = review?.finish;

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    const read = async () => {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
      const response = await fetch(`${baseUrl}/collection/${encodeURIComponent(id)}/access`, { ...options, signal });
      const body = await response.json();
      if (request.signal.aborted || useAuthStore.getState().generation !== generation) return;
      if (attempt === 0 && response.status === 404 && body?.error?.code === "ACCESS_DISABLED") {
        if (finish) finish("legacy");
        else setData("legacy");
        return;
      }
      const result = preview.safeParse(body);
      if (!response.ok || !result.success || result.data.ownerId !== ownerId || result.data.collectionId !== id ||
        new Set(result.data.connections.map(item => item.targetId)).size !== result.data.connections.length) {
        setFailure("unavailable");
        return;
      }
      setData(result.data);
    };
    void read().catch(() => { if (!request.signal.aborted) setFailure("unavailable"); });
    return () => request.abort();
  }, [attempt, id, ownerId, generation, finish]);

  const reload = () => {
    onRefreshed?.();
    setFailure(null);
    setData(null);
    setChoices({});
    setAttempt(n => n + 1);
  };
  if (data === "legacy") return <>{typeof children==="function"?children({audience:list.status==="public"?"public":"private",published:list.status==="public",publiclyVisible:list.status==="public"}):children}</>;
  if (failure) return (
    <div className="grid gap-3 p-5 text-sm">
      <p role="alert">{failure === "conflict"
        ? t("access.stale", "Access changed. Reload and review your choices again.")
        : failure === "uncertain"
          ? t("access.uncertain", "We couldn’t confirm the change. Reload to check the current visibility.")
          : t("access.unavailable", "Visibility is unavailable. Try again.")}</p>
      <button type="button" onClick={reload} className="min-h-11 justify-self-start rounded-xl border border-dashboard px-4">
        {t("access.reload", "Reload visibility")}
      </button>
    </div>
  );
  if (!data) return <p role="status" className="p-5 text-sm">{t("access.loading", "Checking visibility…")}</p>;

  if(summaryOnly)return <>{typeof children==="function"?children(data):children}</>;
  const isPublic = data.published && data.audience === "public";
  if (!review && (!isPublic || !data.publiclyVisible)) return <><p className="p-4 text-sm" role="status">
    {isPublic
      ? t("access.limited", "This collection has no public link. Check profile and category visibility.")
      : t("access.restricted", "This collection has no public link. Review visibility before sharing.")}
  </p>{data.sharingEnabled && <SharePanel data={data} reload={reload} subject={shareSubject}/>}</>;
  const content=typeof children==="function"?children(data):children;
  const share = data.sharingEnabled ? <SharePanel data={data} reload={reload} subject={shareSubject}>{content}</SharePanel> : content;
  if (!review && !data.connections.length) return share;

  const publishing = review?.next !== "draft";
  const connections = publishing ? data.connections.flatMap(item => {
    const action = choices[item.targetId];
    if (!action || action === "keep") return [];
    return [{ targetId: item.targetId, expectedRevision: item.revision, action }];
  }) : [];
  const save = async () => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || writing.current || useAuthStore.getState().generation !== generation) return;
    writing.current = true;
    setSaving(true);
    try {
      const audience = publishing ? "public" : "private";
      const response = await fetch(`${baseUrl}/${data.targetId}/access`, {
        ...options, method: "PATCH", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ expectedRevision: data.revision, audience,
          ...(!publishing && { published: false }), ...(connections.length && { connections }) }),
      });
      if (!response.ok) {
        if (!signal.aborted) setFailure(response.status === 409 ? "conflict" : response.status >= 500 ? "uncertain" : "unavailable");
        return;
      }
      const result = access.parse(await response.json());
      if (signal.aborted || useAuthStore.getState().generation !== generation) return;
      if (result.targetId !== data.targetId || result.audience !== audience || result.published !== publishing) {
        setFailure("uncertain");
        return;
      }
      // A removal or audience change can invalidate both sides across categories.
      await refreshOwnerCaches(client);
      if (signal.aborted || useAuthStore.getState().generation !== generation) return;
      if (!finish) reload();
      else if (publishing && !result.publiclyVisible) {
        toast.info(t("access.savedLimited", "Saved. Check profile and category visibility before sharing."));
        finish("limited");
      } else finish("saved");
    } catch {
      if (!signal.aborted) setFailure("uncertain");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };

  return <>
    <div className="grid gap-4 p-4 text-sm sm:p-6" aria-busy={saving}>
      <div>
        <h2 className="text-lg font-bold">{t("access.review", "Review visibility")}</h2>
        <p className="mt-1 break-words font-medium">{list.title}</p>
      </div>
      <p>{!publishing
        ? t("access.draft", "Make this collection a private draft. Connected items keep their current visibility.")
        : review
          ? t("access.publish", "Visitors can see this collection when your profile and category are public. Restricted items stay hidden unless you change their visibility.")
          : t("access.public", "These connections are hidden from the public. Only you can see this review.")}</p>
      {publishing && data.connections.map((item, index) => {
        const selected = choices[item.targetId] ?? "keep";
        const option = (choice: Choice, label: string) => (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-dashboard px-3 text-sm has-[:checked]:border-blue-400">
            <input type="radio" name={`${fieldId}-${index}`} checked={selected === choice} disabled={saving}
              onChange={() => setChoices(current => ({ ...current, [item.targetId]: choice }))} />
            {label}
          </label>
        );
        return <fieldset key={item.targetId} className="min-w-0 rounded-xl border border-dashboard p-3">
          <legend className="max-w-full break-words px-1 font-semibold">{item.title}</legend>
          <div className="flex flex-wrap gap-2">
            {option("keep", t("access.keep", "Keep hidden"))}
            {item.canRemove && option("remove", t("access.remove", "Remove connection"))}
            {item.canChangeVisibility && option("change-visibility", t("access.change", "Change visibility"))}
          </div>
          {selected === "change-visibility" && <p role="status" className="mt-2 text-amber-300">
            {t("access.widen", "Saving will make this item public anywhere it appears.")}
          </p>}
          {selected === "remove" && <p role="status" className="mt-2">
            {t("access.unlink", "Saving will remove this connection. The item will still exist.")}
          </p>}
        </fieldset>;
      })}
      <div className="flex flex-wrap gap-2">
        {finish && <button type="button" className="min-h-11 rounded-xl border border-dashboard px-4" disabled={saving}
          onClick={() => finish("cancelled")}>{t("access.cancel", "Cancel")}</button>}
        {(review || connections.length > 0) && <button type="button" disabled={saving} onClick={save}
          className="min-h-11 rounded-xl bg-blue-400 px-4 font-semibold text-slate-950 disabled:opacity-50">
          {saving ? t("access.saving", "Saving…") : !publishing ? t("access.makeDraft", "Make private draft")
            : review && !isPublic ? t("access.confirm", "Publish") : t("access.save", "Save changes")}
        </button>}
      </div>
    </div>
    {!review && !connections.length && share}
  </>;
}
