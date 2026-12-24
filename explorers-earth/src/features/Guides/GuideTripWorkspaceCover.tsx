import type {ReactNode} from "react";

type Props = {
  title: string;
  metadata?: ReactNode;
  media?: ReactNode;
  actions?: ReactNode;
  byline?: ReactNode;
  status?: ReactNode;
};

export default function GuideTripWorkspaceCover({title,metadata,media,actions,byline,status}:Props){
  return <header className="relative grid min-h-[16.5rem] content-between gap-8 rounded-2xl border border-dashboard-border text-white sm:min-h-[18.75rem]">
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] bg-[#182637] [&_img]:h-full [&_img]:w-full [&_img]:object-cover">
      {media}
      <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(0deg,#08111ef2_0%,#08111e99_54%,#08111e26_100%)]"/>
    </div>
    <div className="relative flex min-w-0 flex-wrap items-start justify-end gap-2 px-3 pt-3 sm:px-4 sm:pt-4">{actions}</div>
    <div className="relative min-w-0 space-y-2 px-4 pb-5 sm:px-8 sm:pb-8">
      {status}
      <h1 className="break-words text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
      {metadata&&<div className="break-words text-sm text-slate-100">{metadata}</div>}
      {byline}
    </div>
  </header>;
}
