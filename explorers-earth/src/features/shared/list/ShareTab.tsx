import { useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import QrCardTagline from "../../../components/QrCardTagline";
import { exportElementPng, savePng } from "../../../utils/exportElementPng";
import { buildQrUrl } from "../../../utils/listShareUrls";
import type { ListPageAdapter } from "./listPageAdapter";
import { CollectionAccess } from "../../Phase1/CollectionAccess";
import {tripAction,tripPanel,workspaceLine} from "../../Guides/TripWorkspacePresentation";

export default function ShareTab({ adapter, active = true, guide = false, onVisibilityRefresh }: { adapter: ListPageAdapter; active?: boolean; guide?: boolean; onVisibilityRefresh?:()=>void }) {
  const { t } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  const list = adapter.list;
  if (!list || !active) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(list.publicUrl);
      toast.success(t("dashboard.wp3b.linkCopied", "Link copied"));
    } catch {
      toast.error(t("dashboard.wp3b.copyFailed", "Could not copy the link."));
    }
  };
  const download = async () => {
    try {
      savePng(await exportElementPng(card.current, {}), `${list.slug}-qr.png`);
    } catch {
      toast.error(t("dashboard.wp3b.qrDownloadFailed", "Could not create the QR image. Try again."));
    }
  };
  const share = async () => {
    if (navigator.share) await navigator.share({ title: list.title, url: list.publicUrl }).catch(() => undefined);
    else await copy();
  };

  const content = (isPublic:boolean) => (
    <div className="grid gap-4 pt-3">
      {!isPublic ? (
        <p className="rounded-xl border border-white/10 p-3 text-sm text-gray-300">
          {guide?"Publish this Guide to share it.":t("dashboard.wp3b.shareDraft", "Publish this list to share it. Only you can see drafts.")}
        </p>
      ) : <>
      <div className={guide?"grid min-w-0 gap-2 border-t pt-4 "+workspaceLine:"grid gap-2 rounded-2xl border border-white/10 bg-dashboard-sidebar p-4"}>
        {guide?<label htmlFor="guide-share-url" className="text-sm font-semibold">Guide URL</label>:
          <h2 className="text-sm font-semibold">{t("dashboard.wp3b.shareTitle", "Share this list")}</h2>}
        <div className="grid min-w-0 gap-2 sm:flex">
          <input
            id={guide?"guide-share-url":undefined}
            readOnly
            value={list.publicUrl}
            aria-label={guide?"Guide link":t("dashboard.wp3b.listLink", "List link")}
            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-dashboard-muted px-3 py-2 text-xs"
          />
          <button type="button" onClick={copy} className="min-h-11 rounded-xl bg-blue-700 px-4 text-white">
            {t("dashboard.wp3b.copyLink", "Copy link")}
          </button>
          {guide&&<a href={list.publicUrl} target="_blank" rel="noopener noreferrer" className={tripAction}>Open link</a>}
        </div>
        <button type="button" onClick={share} className="min-h-11 justify-self-start rounded-xl border border-white/10 px-4">
          {t("dashboard.wp3b.shareVia", "Share…")}
        </button>
      </div>
      <div className="grid justify-items-start gap-2">
        <div ref={card} data-testid="list-qr-card" className="grid w-[240px] max-w-full justify-items-center gap-2 rounded-2xl bg-gradient-to-b from-slate-900 to-blue-900 p-5 text-white">
          <QRCodeSVG value={buildQrUrl(list.publicUrl, true)} size={160} includeMargin bgColor="#ffffff" fgColor="#000000" />
          <b className="text-center text-sm">{list.title}</b>
          <QrCardTagline className="text-xs" category={adapter.category} />
        </div>
        <button type="button" onClick={download} className="min-h-11 rounded-xl bg-blue-400 px-4 text-white">
          {t("dashboard.wp3b.downloadQr", "Download QR")}
        </button>
      </div></>}
    </div>
  );
  const accessPanel=<CollectionAccess list={list} key={list.status} shareSubject={guide?'guide':undefined} onRefreshed={onVisibilityRefresh}>{access=>content(list.status==="public"&&access.audience==="public"&&access.published&&access.publiclyVisible)}</CollectionAccess>;
  return guide?<section className={tripPanel+" grid min-w-0 gap-3 p-4 sm:p-5"}>
    <h2 className="text-xl font-semibold">Share Guide</h2>
    {accessPanel}
  </section>:accessPanel;
}
