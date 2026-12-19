import { useId } from 'react';
import type { GrowthActivation } from '../../../../tunes/shared/admin/metrics';
import { amount, rangeText, share } from './format';
import { Stat } from './parts';

const unavailable = 'Activation data is unavailable.';
const rateMessages = {
  available: unavailable,
  empty: 'No mature retained organic starters in the observed dates.',
  only_deleted: 'All mature starters in this cohort were deleted.',
  source_gap: 'The mature cohort has incomplete activation source evidence.',
  source_unavailable: 'Activation source evidence is unavailable.',
  before_coverage: 'The selected dates are before activation coverage began.',
  awaiting_maturity: 'The selected dates have not completed seven days of observation.',
} satisfies Record<GrowthActivation['rateStatus'], string>;

const coverageLabels = {
  complete: 'Complete cohort coverage',
  partial: 'Partial cohort coverage',
  unavailable: 'Cohort coverage unavailable',
};

function ActivationResult({ data, showFunnel }: { data: GrowthActivation; showFunnel: boolean }) {
  const { starters, activated, observedFrom, observedToExclusive, firstCoveredDay, matureThroughExclusive } = data;
  const hasRate = data.rateStatus === 'available' && starters !== null && starters > 0 &&
    activated !== null && activated >= 0 && activated <= starters;
  const exclusions = [
    ['Before coverage', data.excludedUncovered],
    ['Still within seven days', data.younger],
    ['Deleted accounts', data.excludedDeleted],
    ['Incomplete source evidence', data.excludedSourceGap],
  ] as const;

  return <>
    <div className="stack tight">
      <small>{coverageLabels[data.coverage]}</small>
      {observedFrom && observedToExclusive && <small>First ownership observed {rangeText(observedFrom, observedToExclusive)}</small>}
      {firstCoveredDay && (data.excludedUncovered > 0 || data.rateStatus === 'before_coverage') &&
        <small>First fully covered day {firstCoveredDay} UTC.</small>}
      {matureThroughExclusive && (data.younger > 0 || data.rateStatus === 'awaiting_maturity') &&
        <small>Starts before {matureThroughExclusive} UTC have reached seven days.</small>}
    </div>
    {hasRate ? <div className="m-stats">
      <Stat name="Activation rate" value={share(activated, starters)}
        note={amount(activated) + ' of ' + amount(starters) + ' mature retained starters activated.'}/>
    </div> : <p>{rateMessages[data.rateStatus]}</p>}
    {hasRate && showFunnel && (data.funnel ? <div className="m-table">
      <table aria-label="Seven-day activation funnel">
        <thead><tr><th scope="col">Milestone</th><th scope="col">Accounts</th><th scope="col">Share of starters</th></tr></thead>
        <tbody>{([
          ['Mature retained starters', starters],
          ['Completed setup', data.funnel.setupCompleted],
          ['Saved an original recommendation after setup', data.funnel.originalSaved],
          ['Published after the first original save', activated],
        ] as const).map(([step,count]) => <tr key={step}>
          <th scope="row">{step}</th><td>{amount(count)}</td><td>{share(count,starters)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p>Intermediate milestone counts are unavailable.</p>)}
    {exclusions.some(([, count]) => count > 0) && <dl className="m-activation-exclusions" aria-label="Excluded first-ownership accounts">
      {exclusions.map(([label, count]) => count > 0 && <div key={label}>
        <dt>{label}</dt><dd>{amount(count)}</dd>
      </div>)}
    </dl>}
  </>;
}

export function GrowthActivationCard({ data, today, loading, showFunnel = false }: {
  data?: GrowthActivation; today: boolean; loading: boolean; showFunnel?: boolean;
}) {
  const heading = useId();
  return <section className="panel stack" aria-labelledby={heading}>
    <h2 id={heading}>Seven-day activation</h2>
    <p>Retained organic first ownership</p>
    {today ? <p>Activation uses complete UTC days.</p> : data ? <ActivationResult data={data} showFunnel={showFunnel}/>
      : loading ? <p role="status">Loading activation…</p> : <p>{unavailable}</p>}
    <small>Activation means completing setup, saving a first original recommendation, and making a first guest publication in that order within seven days.</small>
  </section>;
}
