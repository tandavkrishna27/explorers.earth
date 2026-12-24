import {Link} from "react-router-dom";
import {PublishPill} from "../shared/category/controls";

export function GuideTripDashboardActions({active,visibility,busy,onVisibility,onNewGuide}:{
  active:"guides"|"trips";visibility:"public"|"hidden";busy:boolean;
  onVisibility:(next:"public"|"hidden")=>void;onNewGuide:()=>void;
}){
  return <div className="flex flex-wrap items-center justify-between gap-3" aria-label="Guide and Trip actions">
    <nav aria-label="Guides and Trips" className="flex gap-3">
      <Link to="/recommendations/guides" aria-current={active==="guides"?"page":undefined} className="min-h-11 px-2 py-2 underline">Guides</Link>
      <Link to="/recommendations/guides/trips" aria-current={active==="trips"?"page":undefined} className="min-h-11 px-2 py-2 underline">Trips</Link>
    </nav>
    <div className="flex flex-wrap items-center gap-2">
      <PublishPill kind="category" value={visibility} disabled={busy} onChange={onVisibility}/>
      <button type="button" onClick={onNewGuide} className="min-h-11 rounded-xl border border-dashboard px-3 underline">New Guide</button>
      <Link to="/recommendations/guides/trips" className="min-h-11 rounded-xl bg-blue-700 px-3 py-2 text-white">Create Trip</Link>
    </div>
  </div>;
}
