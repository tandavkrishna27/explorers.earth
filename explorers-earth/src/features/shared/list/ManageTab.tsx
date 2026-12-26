import { ListConnections } from "./ConnectedRecommendations";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { slugProblem } from "./slugRules";
import type { ListPageAdapter } from "./listPageAdapter";
import { ManageLinkedLists } from "./OwnerListLinks";
import {tripPanel,workspaceLine} from "../../Guides/TripWorkspacePresentation";

type ManagedList = NonNullable<ListPageAdapter["list"]>;

export default function ManageTab({ adapter, showLinkedLists = true, guideLifecycle = false }: { adapter: ListPageAdapter; showLinkedLists?: boolean; guideLifecycle?: boolean }) {
  const { t } = useTranslation();
  const { list, loading, error, retry } = adapter;
  if (!list) return null;
  const ready = list.title?.trim() && (list.isSample || list.slug?.trim()) && list.description !== undefined;
  // A placeholder must never initialize the draft. Keep a populated draft mounted during refetch.
  return <>
    {(error || (!loading && !ready)) && <div role="alert" className="grid gap-2 text-dashboard">
      <p>{t("dashboard.wp3b.listLoadFailed", "This list didn't load.")}</p>
      <button type="button" onClick={retry} className="justify-self-start underline">{t("dashboard.wp3b.retry", "Try again")}</button>
    </div>}
    {ready && <fieldset className="min-w-0" disabled={loading || !!error} aria-busy={loading}>
      <ManageForm key={list.id} adapter={adapter} list={list} showLinkedLists={showLinkedLists} guideLifecycle={guideLifecycle} />
    </fieldset>}
  </>;
}

function ManageForm({ adapter, list, showLinkedLists, guideLifecycle }: { adapter: ListPageAdapter; list: ManagedList; showLinkedLists: boolean; guideLifecycle:boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const guide = (adapter.category as string) === "guides";
  const [title, setTitle] = useState(list.title ?? "");
  const [description, setDescription] = useState(list.description ?? "");
  const [slug, setSlug] = useState(list.slug ?? "");
  const [confirming, setConfirming] = useState<null | "archive" | "delete">(null);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slugError = slug === list.slug ? null : slugProblem(slug);
  const run = async (work: () => Promise<void>, done: string, after?: () => void) => {
    setProblem(null);
    setBusy(true);
    try { await work(); toast.success(done); after?.(); }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const field = "w-full rounded-lg border border-dashboard-border bg-dashboard-muted px-3 py-2 text-sm";
  const backToCategory = () => navigate(`/recommendations/${adapter.category}`);
  return (
    <div className={guideLifecycle?tripPanel+" grid gap-4 p-4 text-dashboard sm:p-5":"grid gap-4 pt-3 text-dashboard"}>
      {guideLifecycle&&<h2 className="text-xl font-semibold">Manage Guide</h2>}
      {problem && <p role="alert" className="rounded-lg border border-red-400/40 p-3 text-sm text-red-300">{problem}</p>}
      {!guideLifecycle&&<section className="grid gap-3 rounded-2xl border border-dashboard-border bg-dashboard-sidebar p-4">
        <label className="grid gap-1 text-xs">{guide ? t("dashboard.wp3b.guideName", "Guide name") : t("dashboard.wp3b.listName", "List name")}
          <input className={field} maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="grid gap-1 text-xs">{t("dashboard.wp3b.description", "Description")}
          <textarea className={field} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <button type="button" disabled={busy || !title.trim()} onClick={() => run(() => adapter.rename({ title: title.trim(), description: description.trim() || null }), t("dashboard.wp3b.saved", "Saved"))}
          className="justify-self-start min-h-11 rounded-xl bg-blue-400 px-4 text-white disabled:opacity-50">{t("dashboard.wp3b.saveDetails", "Save details")}</button>
      </section>}
      {adapter.renderManageExtras?.()}
      {/* WP11: a sample has no public URL to rename until it is made yours. */}
      {!list.isSample && <section className={guideLifecycle?"grid gap-2 border-t pt-4 "+workspaceLine:"grid gap-2 rounded-2xl border border-dashboard-border bg-dashboard-sidebar p-4"}>
        <label className="grid gap-1 text-xs">{guideLifecycle?"Guide URL":t("dashboard.wp3b.listUrl", "List URL")}
          <input className={field} value={slug} onChange={(e) => setSlug(e.target.value.trim())} aria-invalid={!!slugError} /></label>
        {slugError ? <p className="text-xs text-red-300">{slugError}</p>
          : slug !== list.slug && <p className="text-xs text-gray-400">{t("dashboard.wp3b.slugKeepsWorking", "Old links and printed QR codes keep working.")}</p>}
        <button type="button" disabled={busy || slug === list.slug || !!slugError} onClick={() => run(() => adapter.rename({ slug }), t("dashboard.wp3b.urlSaved", "URL updated"))}
          className="justify-self-start min-h-11 rounded-xl border border-dashboard-border px-4 disabled:opacity-50">{t("dashboard.wp3b.saveUrl", "Save URL")}</button>
      </section>}
      <ListConnections key={list.id} collectionId={list.id} />
      {showLinkedLists && <ManageLinkedLists collectionId={list.id} rolesEnabled={(adapter.category as string) === "guides"} />}
      <section className={guideLifecycle?"grid gap-3 border-t pt-4 "+workspaceLine:"grid gap-3 rounded-2xl border border-red-400/30 p-4"}>
        {guideLifecycle&&<><h2 className="font-semibold">Guide lifecycle</h2><p className="text-sm">Archiving pauses sharing. Trips already copied from this Guide keep their own itinerary.</p></>}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setConfirming("archive")} className="min-h-11 rounded-xl border border-dashboard-border px-4">{guideLifecycle?"Archive Guide":t("dashboard.wp3b.archiveList", "Archive list")}</button>
          <button type="button" onClick={() => { setConfirming("delete"); setTyped(""); }} className="min-h-11 rounded-xl border border-red-400/40 px-4 text-red-300">{t("dashboard.wp3b.deleteList", "Delete permanently")}</button>
        </div>
        {confirming === "archive" && (
          <div className="grid gap-2 text-sm">
            <p>{t("dashboard.wp3b.archiveExplain", "Archived lists are hidden and free their URL. Restore them from Archived on the category page.")}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirming(null)} className="min-h-11 rounded-xl border border-dashboard-border px-4">{t("dashboard.wp3b.cancel", "Cancel")}</button>
              <button type="button" disabled={busy} onClick={() => run(adapter.archive, t("dashboard.wp3b.archived", "List archived"), backToCategory)} className="min-h-11 rounded-xl bg-blue-400 px-4 text-white disabled:opacity-50">{t("dashboard.wp3b.archive", "Archive")}</button>
            </div>
          </div>
        )}
        {confirming === "delete" && (
          <div className="grid gap-2 text-sm">
            <p>{t("dashboard.wp3b.deleteExplain", "This deletes the list and its link for good. It can't be undone.")}</p>
            <label className="grid gap-1 text-xs">{t("dashboard.wp3b.typeToConfirm", 'Type "{{name}}" to confirm', { name: list.title })}
              <input className={field} value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirming(null)} className="min-h-11 rounded-xl border border-dashboard-border px-4">{t("dashboard.wp3b.cancel", "Cancel")}</button>
              <button type="button" disabled={busy || typed !== list.title} onClick={() => run(adapter.purge, t("dashboard.wp3b.deleted", "List deleted"), backToCategory)}
                className="min-h-11 rounded-xl bg-red-500 px-4 text-white disabled:opacity-50">{t("dashboard.wp3b.deleteForever", "Delete forever")}</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
