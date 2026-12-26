import {Link} from "react-router-dom";
import {PublishPill} from "../shared/category/controls";

export const tripListingPath="/recommendations/guides/trips";
export const createTripPath=tripListingPath+"?new=1";

export function GuideTripDashboardActions({active,visibility,busy,onVisibility,onNewGuide}:{
  active:"guides"|"trips";visibility:"public"|"hidden";busy:boolean;
  onVisibility:(next:"public"|"hidden")=>void;onNewGuide:()=>void;
}){
  return <div className="grid gap-3" aria-label="Guide and Trip actions">
    <div className="flex flex-wrap items-center justify-end gap-2">
      <PublishPill kind="category" value={visibility} disabled={busy} onChange={onVisibility}/>
      <button type="button" onClick={onNewGuide} className="min-h-11 rounded-xl border border-dashboard px-3 text-gray-50">New Guide</button>
      <Link to={createTripPath} className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-3 text-white">Create Trip</Link>
    </div>
    <nav aria-label="Guides and Trips" className="flex justify-center gap-2 border-b border-dashboard">
      <Link to="/recommendations/guides" aria-current={active==="guides"?"page":undefined} className="inline-flex min-h-11 items-center border-b-2 border-transparent px-5 font-semibold text-gray-200 aria-[current=page]:border-blue-400 aria-[current=page]:text-blue-300">Guides</Link>
      <Link to={tripListingPath} aria-current={active==="trips"?"page":undefined} className="inline-flex min-h-11 items-center border-b-2 border-transparent px-5 font-semibold text-gray-200 aria-[current=page]:border-blue-400 aria-[current=page]:text-blue-300">Trips</Link>
    </nav>
  </div>;
}
