import { Link } from "react-router-dom";

/** Shared public cover byline. Callers supply the already authorized public handle. */
export function PublicJourneyHost({ handle }: { handle: string }) {
  const monogram = Array.from(handle.trim()).slice(0, 2).join("").toUpperCase();
  return (
    <Link
      aria-label={`Hosted by @${handle}`}
      className="inline-flex min-h-10 items-center gap-2 text-white underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      to={`/${encodeURIComponent(handle)}`}
    >
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full border-2 border-white/80 bg-white/15 text-xs font-semibold">{monogram}</span>
      <span>Hosted by @{handle}</span>
    </Link>
  );
}
