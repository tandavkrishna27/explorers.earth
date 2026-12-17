import { useEffect, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { ComposableMap, Geographies, Geography, ZoomableGroup } from 'react-simple-maps';
import mapUrl from 'world-atlas/countries-110m.json?url';
import type { GeoReport, GeoRow } from '../../../../tunes/shared/admin/metrics';
import { countryCodeForGeography, getCountryName } from '../../features/Analytics/utils/countryMapping';
import { amount, share } from './format';
import { Stat } from './parts';

const names = {views:'Views', qr:'QR views', profiles:'Public profiles', places:'Public places'};
const description = {
  views:'Accepted view events by approximate country. Repeat visits count separately.',
  qr:'Tagged views only. Both QR source and medium are required. The denominator includes every view in this category and period.',
  profiles:'Each current public profile counts once. Country comes only from the explicitly public address.',
  places:'Distinct places with a guest-visible Places recommendation. Repeat endorsements count once per entity. Guide stops are excluded.',
};
const active = (row:GeoRow) => !['Other','Unknown'].includes(row.name);
const ramp = ['#cfdffd','#92b5ff','#4a82eb','#2454cf','#143681'];

type AtlasData = { topology: object; countries: Set<string> };

function useAtlas(enabled: boolean) {
  const [atlas,setAtlas] = useState<AtlasData | null>();
  useEffect(() => {
    if (!enabled || atlas !== undefined) return;
    const abort = new AbortController();
    fetch(mapUrl,{credentials:'same-origin',referrerPolicy:'no-referrer',signal:abort.signal,mode:'same-origin'})
      .then(async response => {
        if (!response.ok) throw new Error('Map unavailable');
        const topology = await response.json();
        const geometries = topology.objects?.countries?.geometries;
        if (topology.type !== 'Topology' || !Array.isArray(geometries)) throw new Error('Map unavailable');
        const countries = new Set<string>();
        for (const geography of geometries) {
          const code = countryCodeForGeography(geography);
          if (code) countries.add(code);
        }
        if (!abort.signal.aborted) setAtlas({topology,countries});
      })
      .catch(() => { if (!abort.signal.aborted) setAtlas(null); });
    return () => abort.abort();
  }, [enabled,atlas]);
  return atlas;
}

function mapGesture(event: SVGElement) {
  const input = event as unknown as Event;
  // Leave single-finger swipes to the page. A pinch can still zoom the map.
  return input.type !== 'wheel' &&
    (input.type !== 'touchstart' || (input as TouchEvent).touches.length > 1);
}

function Atlas({topology,rows,selected,select}:{
  topology:object; rows:GeoRow[]; selected?:GeoRow; select:(row?:GeoRow)=>void;
}) {
  const [position,set] = useState<{center:[number,number];zoom:number}>({center:[0,0],zoom:1});
  const countries = new Map(rows.map(row => [row.name,row]));
  const max = Math.max(1,...rows.map(row => row.count));
  return <div className="m-atlas">
    <div className="between">
      <div className="row"><small>Low</small><div className="m-ramp">{ramp.map(color =>
        <span key={color} style={{backgroundColor:color}}/>)}</div><small>High · {amount(max)}</small></div>
      <div className="row m-map-tools" role="group" aria-label="Map controls">
        <button className="icon" aria-label="Zoom out" disabled={position.zoom <= 1}
          onClick={() => set({...position,zoom:Math.max(1,position.zoom/1.5)})}><Minus size={16}/></button>
        <button className="icon" aria-label="Zoom in" disabled={position.zoom >= 5}
          onClick={() => set({...position,zoom:Math.min(5,position.zoom*1.5)})}><Plus size={16}/></button>
        <button onClick={() => { set({center:[0,0],zoom:1}); select(); }}><RotateCcw size={15}/>Reset</button>
      </div>
    </div>
    <ComposableMap aria-label="Country distribution" width={860} height={405} projection="geoEqualEarth" projectionConfig={{scale:154}}>
      <ZoomableGroup zoom={position.zoom} center={position.center} maxZoom={5}
        filterZoomEvent={mapGesture}
        onMoveEnd={({coordinates,zoom}) => set({center:coordinates,zoom})}>
        <Geographies geography={topology}>{({geographies}) => geographies.map(geo => {
          const code = countryCodeForGeography(geo);
          const row = code ? countries.get(code) : undefined;
          const chosen = !!row && selected === row;
          const color = row ? ramp[Math.min(4,Math.floor(row.count / max * 5))] : '#dfe5ee';
          return <Geography key={geo.rsmKey} geography={geo} fill={color}
            stroke={chosen ? '#0b214c' : '#fff'} strokeWidth={chosen ? 2 : 0.7}
            tabIndex={row ? 0 : -1} aria-hidden={!row} role={row ? 'button' : undefined}
            aria-label={row ? getCountryName(row.name) + ' · ' + amount(row.count) : undefined}
            aria-pressed={row ? chosen : undefined}
            style={{default:{cursor:row ? 'pointer' : 'default'}, hover:{fill:row ? '#007558' : color}}}
            onClick={() => { if (row) select(row); }}
            onKeyDown={e => { if (row && ['Enter',' '].includes(e.key)) { e.preventDefault(); select(row); } }}/>
        })}</Geographies>
      </ZoomableGroup>
    </ComposableMap>
    <small>Gray areas have no separately reportable count. Some codes appear only in the table.</small>
  </div>;
}

export default function GeographyReport({ report }: { report:GeoReport }) {
  const [country,setCountry] = useState<string>();
  const [order,sort] = useState<{column:'Country'|'Count'; ascending:boolean}>({column:'Count',ascending:false});
  const [tableOnly,setTable] = useState(false);
  const layer = report.filter.layer ?? 'views';
  const {rows,total,known} = report;
  const canLoadMap = total !== null && total > 0 && rows.some(active);
  const atlas = useAtlas(canLoadMap);
  const mapRows = atlas && canLoadMap ? rows.filter(row => atlas.countries.has(row.name)) : [];
  // Only the latest aggregate may supply counts, trends and eligible countries.
  const selected = rows.find(row => row.name === country && active(row));
  const select = (row?:GeoRow) => setCountry(row?.name);
  const sorted = rows.map((row,index) => ({row,rank:index+1})).sort((a,b) => {
    const difference = order.column === 'Count' ? a.row.count-b.row.count :
      getCountryName(a.row.name).localeCompare(getCountryName(b.row.name));
    return order.ascending ? difference : -difference;
  });
  function sortable(column: typeof order.column) {
    const current = order.column === column;
    const ascending = current ? !order.ascending : column === 'Country';
    return <th aria-sort={current ? order.ascending ? 'ascending' : 'descending' : undefined}>
      <button className="quiet" onClick={() => sort({column,ascending})}>
        {column}{current && <span aria-hidden="true">{order.ascending ? '↑' : '↓'}</span>}
      </button>
    </th>;
  }
  return <section className="panel stack">
    <div className="between">
      <h2>{names[layer]} by country</h2>
      {mapRows.length > 0 && <button aria-pressed={tableOnly} onClick={() => setTable(!tableOnly)}>Table only</button>}
    </div>
    <p className="muted">{description[layer]}</p>
    <div className="m-stats">
      <Stat name={'Worldwide · ' + names[layer]} value={total === null && report.protectedTraffic ? 'Withheld' : total}/>
      <Stat name="Known country" value={total ? share(known,total) : total === 0 ? 'No observations' : null}
        note={total ? amount(known) + ' of ' + amount(total) : undefined}/>
      {layer === 'qr' && <Stat name="QR share of views" value={report.comparable ? share(total,report.comparable) : total === 0 ? 'No views' : null}
        note={amount(report.comparable) + ' comparable views'}/>}
      {layer === 'places' && <><Stat name="Distinct authors" value={report.authors ?? null}/>
        <Stat name="Recommendations" value={report.recommendations ?? null}/></>}
    </div>
    {total === null ? <p role="status">Unavailable for this selection.</p> : total === 0 ?
      <p role="status">No observations for these filters.</p> : <>
      {canLoadMap && atlas === null && <p role="status">Map unavailable. Use the country table below.</p>}
      {canLoadMap && atlas === undefined && <p role="status">Loading map…</p>}
      {!tableOnly && atlas && mapRows.length > 0 &&
        <Atlas topology={atlas.topology} rows={mapRows} selected={selected} select={select}/>}
      {known === 0 && <p>Country data is missing for all observations.</p>}
      {report.protectedTraffic && !rows.length && <p>No country groups can be shown for these filters.</p>}
      <div aria-live="polite">
        {selected && <div className="m-selected stack tight">
          <div className="between"><h3>{getCountryName(selected.name)} · {amount(selected.count)} {names[layer].toLowerCase()}</h3>
            <button onClick={() => select(undefined)}>Close details</button></div>
          <p>{share(selected.count,total)} of {amount(total)} worldwide</p>
          {layer === 'places' && <p>{amount(selected.recommendations)} recommendations · {amount(selected.authors)} authors</p>}
          {report.period && (selected.trend ? <div className="row">{selected.trend.map(day =>
            <span className="badge" key={day.day}>{day.day} · {amount(day.count)}</span>)}</div> :
            <small>{report.protectedTraffic ? 'Daily country breakdowns are unavailable.' : 'Daily trend withheld because some days have fewer than five observations.'}</small>)}
        </div>}
      </div>
      <div className="m-table">
        <table>
          <thead><tr><th>#</th>
            {sortable('Country')}
            {sortable('Count')}
            <th>Share</th></tr></thead>
          <tbody>{sorted.map(({row,rank}) => <tr key={row.name}>
            <td>{rank}</td><th scope="row">{active(row) ?
              <button className="quiet" aria-pressed={selected===row} onClick={() => select(row)}>{getCountryName(row.name)}</button>
              : row.name}</th><td>{amount(row.count)}</td><td>{share(row.count,total)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    <small>{report.protectedTraffic ? 'Small groups may be withheld. Unknown indicates missing or ambiguous country data.' : 'Other combines countries under five observations and additional groups when needed. Unknown means the country is missing or ambiguous.'}</small>
  </section>;
}
