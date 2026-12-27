import {Link} from "react-router-dom";
import {PublishPill} from "../shared/category/controls";
import {TripCreateLink,tripListingPath} from "./TripCreateLink";

export {createTripPath,tripListingPath} from "./TripCreateLink";

export function GuideTripDashboardActions({active,visibility,busy,onVisibility,onNewGuide}:{
  active:"guides"|"trips";visibility:"public"|"hidden";busy:boolean;
  onVisibility:(next:"public"|"hidden")=>void;onNewGuide:()=>void;
}){
  return <div className="grid gap-3" aria-label="Guide and Trip actions">
    <div className="flex flex-wrap items-center justify-end gap-2">
      <PublishPill kind="category" value={visibility} disabled={busy} onChange={onVisibility}
        className="[&>button]:!bg-[var(--dash-sidebar-bg)] [&>button]:!text-[var(--dash-text)]"/>
      <button type="button" onClick={onNewGuide} className="min-h-11 rounded-xl border border-dashboard px-3 text-dashboard">New Guide</button>
      <TripCreateLink origin={{kind:active}} className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-3 text-white">Create Trip</TripCreateLink>
    </div>
    <nav aria-label="Guides and Trips" className="flex justify-center gap-2 border-b border-dashboard">
      <Link to="/recommendations/guides" aria-current={active==="guides"?"page":undefined} className="inline-flex min-h-11 items-center border-b-2 border-transparent px-5 font-semibold text-dashboard aria-[current=page]:border-[var(--dash-accent)]">Guides</Link>
      <Link to={tripListingPath} aria-current={active==="trips"?"page":undefined} className="inline-flex min-h-11 items-center border-b-2 border-transparent px-5 font-semibold text-dashboard aria-[current=page]:border-[var(--dash-accent)]">Trips</Link>
    </nav>
  </div>;
}
