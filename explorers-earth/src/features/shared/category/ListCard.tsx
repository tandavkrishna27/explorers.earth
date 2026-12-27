import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Switch from "../../../components/ui/Switch";
import { CATEGORY_CONFIG, type CategoryKey } from "./categoryConfig";
import type { ListCardModel, ListStatus } from "./models";
import {listingCardClass,listingCompactHeaderClass,listingControlsClass,listingDraftClass,listingHeaderClass,listingPublicClass,listingStatusClass,listingTitleClass} from "./listingPresentation";
import ListingCardMenu,{listingMenuItemClass} from "./ListingCardMenu";
import { SampleBadge } from "../samples/SampleBadge";
import { MakeMineSheet, SampleDeleteDialog } from "../samples/SampleActions";
import { useSampleCommands } from "../samples/useSampleCommands";
import { toast } from "sonner";

export interface ListCardProps {
  category: CategoryKey;
  list: ListCardModel;
  busy?: boolean;
  dragging?: boolean;
  over?: boolean;
  picked?: boolean;
  onOpen: (id: string) => void;
  onSetStatus: (id: string, next: ListStatus) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  /** WP11: refetch after a sample is made mine or deleted. */
  onSampleChanged?: () => void;
  grip: {
    onKeyDown: (event: React.KeyboardEvent) => void;
    onDragStart: () => void;
    onDragOver: () => void;
    onDrop: () => void;
    onDragEnd: () => void;
  };
}

export default function ListCard({ category, list, busy, dragging, over, picked, onOpen, onSetStatus, onMove, onSampleChanged, grip }: ListCardProps) {
  const { t } = useTranslation();
  const shape = CATEGORY_CONFIG[category].coverShape;
  const coverClass = shape === "landscape" ? "w-[60px] h-10" : shape === "square" ? "w-10 h-10" : "w-[34px] h-12";
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const empty = !list.countPending && !(list.hasContent ?? list.itemCount > 0);
  const cannotPublish = empty || list.countPending;
  const sample = list.isSample === true;
  const commands = useSampleCommands(list.id, onSampleChanged);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [askMine, setAskMine] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  // The ref closes the gap before `sampleBusy` re-renders, so a double click sends one request.
  const sampleInFlight = useRef(false);
  const runSample = async (work: () => Promise<void>, done: string) => {
    if (sampleInFlight.current) return;
    sampleInFlight.current = true;
    setSampleBusy(true);
    try { await work(); toast.success(done); }
    catch { toast.error(t("samples.failed", "That didn't work. Try again.")); }
    finally { sampleInFlight.current = false; setSampleBusy(false); setConfirmDelete(false); setAskMine(false); }
  };
  return (
    <div
      data-testid="list-card"
      draggable
      onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; grip.onDragStart(); }}
      onDragOver={(event) => { event.preventDefault(); grip.onDragOver(); }}
      onDrop={(event) => { event.preventDefault(); grip.onDrop(); }}
      onDragEnd={grip.onDragEnd}
      className={`${listingCardClass} ${dragging ? "opacity-40" : ""} ${over || picked ? "outline-2 outline-dashed outline-blue-400" : ""} ${sample ? "border-dashed border-yellow-400/30" : "border-white/[.09]"}`}
    >
      <button type="button" aria-label={t("dashboard.wp3a.card.grip", { name: list.title })} aria-pressed={picked}
        onKeyDown={grip.onKeyDown} onClick={stop}
        className="absolute left-1/2 top-0.5 z-10 -translate-x-1/2 cursor-grab px-2 text-[10px] tracking-[2px] text-gray-600 min-h-[24px]">⋮⋮</button>
      <div className={category==="guides"?listingCompactHeaderClass:listingHeaderClass}>
        <div className={category==="guides"?"contents":"flex min-w-0 flex-1 items-start gap-2"}>
          <a role="link" href="#" title={list.title.length > 47 ? list.title : undefined}
            onClick={(event) => { event.preventDefault(); onOpen(list.id); }}
            className={listingTitleClass+(category==="guides"?" col-start-1 row-start-1":" flex-1")}>
            {list.title}
          </a>
          <div className={category==="guides"?listingControlsClass:"contents"}>
            {sample ? <SampleBadge className="relative z-10" /> : <>
              <span className={listingStatusClass+" "+(list.status === "public" ? listingPublicClass : listingDraftClass)}>
                {list.status === "public" ? t("dashboard.wp3a.card.public") : t("dashboard.wp3a.card.draft")}
              </span>
              <span className="relative z-10 hidden md:inline-flex" onClick={stop} title={empty ? t("dashboard.wp3a.card.emptyCantPublish") : undefined}>
                <Switch checked={list.status === "public"} disabled={(cannotPublish && list.status !== "public") || busy} loading={busy}
                  ariaLabel={t("dashboard.wp3a.card.publishSwitch", { name: list.title })}
                  onChange={() => onSetStatus(list.id, list.status === "public" ? "draft" : "public")} />
              </span>
            </>}
          </div>
        </div>
        <ListingCardMenu className={category==="guides"?"col-start-2 row-start-1":undefined} label={t("dashboard.wp3a.card.more", { name: list.title })}>{close=>sample ? <>
          <button role="menuitem" type="button" disabled={sampleBusy} className={listingMenuItemClass}
            onClick={() => { close(); setAskMine(true); }}>{t("samples.makeMine", "Make it mine")}</button>
          <button role="menuitem" type="button" className={listingMenuItemClass}
            onClick={() => { close(); onOpen(list.id); }}>{t("samples.open", "Open")}</button>
          <button role="menuitem" type="button" className={listingMenuItemClass+" text-red-300"}
            aria-label={t("samples.deleteSample", "Delete sample")}
            onClick={() => { close(); setConfirmDelete(true); }}>{t("samples.delete", "Delete")}</button>
        </> : <>
          <button role="menuitem" type="button" className={listingMenuItemClass+" md:hidden"}
            onClick={() => { close(); onSetStatus(list.id, "draft"); }}>{t("dashboard.wp3a.pill.draft")}</button>
          <button role="menuitem" type="button" disabled={cannotPublish} className={listingMenuItemClass+" md:hidden"}
            onClick={() => { close(); onSetStatus(list.id, "public"); }}>{t("dashboard.wp3a.pill.public")}</button>
          <button role="menuitem" type="button" className={listingMenuItemClass}
            onClick={() => { close(); onMove(list.id, -1); }}>{t("dashboard.wp3a.card.moveEarlier")}</button>
          <button role="menuitem" type="button" className={listingMenuItemClass}
            onClick={() => { close(); onMove(list.id, 1); }}>{t("dashboard.wp3a.card.moveLater")}</button>
        </>}</ListingCardMenu>
      </div>
      {list.covers.length > 0 ? (
        <div className="flex gap-1.5">{list.covers.slice(0, shape === "landscape" ? 3 : 4).map((src) => (
          <img key={src} src={src} alt="" loading="lazy" className={`${coverClass} rounded-[5px] object-cover bg-gradient-to-br from-slate-700 to-slate-900`} />
        ))}</div>
      ) : (
        // The empty state follows itemCount (the same source as the count line); items without covers get a blank strip.
        <div className="flex h-12 items-center justify-center rounded-lg border border-dashed border-white/10 text-[11px] text-gray-400">{empty ? t("dashboard.wp3a.card.noItems") : null}</div>
      )}
      <div className="flex items-center gap-2 text-[11px] text-gray-400">
        {list.countPending ? <span aria-busy="true">…</span> : <span>{t(`dashboard.wp3a.itemCount.${category}`, { count: list.itemCount })}</span>}
        {list.pinnedCount > 0 && <span className="text-yellow-500">{t("dashboard.wp3a.card.pinned", { count: list.pinnedCount })}</span>}
      </div>
      {sample && <div className="text-[11px] text-gray-500">{t("samples.onlyYou", "Only you can see this")}</div>}
      {confirmDelete && (
        <SampleDeleteDialog busy={sampleBusy} onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void runSample(commands.remove, t("samples.deletedToast", "Sample deleted"))} />
      )}
      {askMine && (
        <MakeMineSheet title={list.title} itemsLabel={t(`dashboard.wp3a.itemCount.${category}`, { count: list.itemCount })} busy={sampleBusy}
          onCancel={() => setAskMine(false)}
          onConfirm={(name) => void runSample(() => commands.makeMine(name, list.title), t("samples.madeMineToast", "It's yours now: a draft you can edit and publish"))} />
      )}
    </div>
  );
}
