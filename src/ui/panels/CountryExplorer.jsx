import { useEffect, useState } from 'react';
import { loadData, parentCountry, subdivisionLabel } from '../../geo.js';
import { commit, getState, normalizeTimeline, set, useStore } from '../../store.js';
import { loadWorldBank } from '../../worldBankCache.js';
import { countryInsightIndex, countryObservation } from '../../countryInsights.js';
import { formatNumber } from '../../choropleth.js';
import { RegionPanel } from '../common/RegionPanel.jsx';
import { TrendChart } from './AtlasCharts.jsx';
import { AtlasPanel, AtlasCountryDetail } from './AtlasPanel.jsx';

let insightRequest, profileRequest;
const insights = () => insightRequest ||= loadWorldBank().then(countryInsightIndex).catch(error => { insightRequest = null; throw error; });
const profiles = () => profileRequest ||= loadData('country-profiles').catch(error => { profileRequest = null; throw error; });
function useResource(load) {
  const [state, update] = useState({ value: null, error: '' });
  useEffect(() => {
    let live = true;
    load().then(value => { if (live) update({ value, error: '' }); })
      .catch(error => { if (live) update({ value: null, error: error.message }); });
    return () => { live = false; };
  }, [load]);
  return state;
}

export function presentDayEarth() {
  if (getState().viewOnly) return;
  commit({ atlas: null, data: {}, timeline: normalizeTimeline(null), sources: { data: null, series: {} },
    choropleth: { ...getState().choropleth, field: '', kind: null }, points: [], derived: [], detail: 'countries',
    focus: null, shareMeta: null });
  set({ playing: false, frameIndex: 0 });
}
export function CountryExplorer({ readOnly, onNotice }) {
  const atlas = useStore(s => s.atlas);
  return <>
    <p className="atlas-intro">Select a country on the map, or search above, for its guide.</p>
    {/* A shared scene without an indicator has nothing to offer here. */}
    {(atlas || !readOnly) && <section className="panel-section">
      <h3>World Bank maps</h3>
      <AtlasPanel readOnly={readOnly} onNotice={onNotice} onClear={presentDayEarth} />
    </section>}
  </>;
}

export function CountryFacts({ region }) {
  const { value: bundle, error } = useResource(profiles);
  const profile = bundle?.profiles[region.key];
  const title = profile?.wikipediaTitle || region.feature?.properties?.ADMIN || region.name;
  return <section className="panel-section country-facts">
    <h3>About {region.name}</h3>
    <p>{profile?.description || (error ? 'Country guide unavailable.' : bundle ? 'No country guide in this snapshot.' : 'Loading country guide…')}</p>
    {profile?.capital && <p><strong>Capital:</strong> {profile.capital}</p>}
    <a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`} target="_blank" rel="noreferrer">Read on Wikipedia ↗</a>
    <h3>Top exports</h3>
    <p>{profile?.exports || (bundle || error ? 'Export information is not available in this snapshot.' : 'Loading exports…')}</p>
    {profile?.exportsNote && <p className="dim small">{profile.exportsNote}</p>}
    {profile?.sourceUrl && <p className="dim small"><a href={profile.sourceUrl} target="_blank" rel="noreferrer">World Factbook · archived country profile</a> · retrieved {bundle.retrievedAt.slice(0, 10)}. Dates in the export list are observation years.</p>}
  </section>;
}

export function CountryIndicators({ regionKey, compact = false }) {
  const { value: indicators, error } = useResource(insights);
  if (!indicators) return <p className="dim small">{error ? 'World Bank observations unavailable. Reopen the country to retry.' : 'Loading World Bank observations…'}</p>;
  return <div className={compact ? 'country-hover-data' : 'country-indicators'}>
    {!compact && <h3>World Bank indicators</h3>}
    {indicators.map(indicator => {
      const row = countryObservation(indicator, regionKey);
      return <section key={indicator.code} className={compact ? 'tt-field' : 'panel-section'}>
        <div className="country-metric"><span>{indicator.title}</span><strong>{row.value == null ? '—' : formatNumber(row.value)}</strong></div>
        <div className="dim small">{indicator.unit} {row.year && `· ${row.year} · rank ${row.rank} of ${row.total}`}</div>
        <TrendChart years={indicator.years} values={row.values} label={indicator.title} compact={compact} />
        {!compact && <details><summary>Observations & source</summary><p>{indicator.definition}</p><p><a href={indicator.url} target="_blank" rel="noreferrer">World Bank WDI · {indicator.code}</a> · {indicator.license} · retrieved {indicator.retrievedAt.slice(0, 10)}</p><p>{indicator.sourceOrganization}</p><div className="atlas-table"><table><thead><tr><th>Year</th><th>{indicator.unit}</th><th>Rank</th></tr></thead><tbody>{indicator.years.slice().reverse().map(year => <tr key={year}><th>{year}</th><td>{row.values[year] == null ? '—' : formatNumber(row.values[year])}</td><td>{indicator.ranks[year]?.[regionKey]?.rank ?? '—'}</td></tr>)}</tbody></table></div></details>}
      </section>;
    })}
    <p className="dim small">Ranks: highest value first, among mapped economies reporting in the same year. Missing observations excluded. World Bank WDI.</p>
    {compact && <p className="dim small">Click for country guide and all historical graphs.</p>}
  </div>;
}
// Map clicks resolve selection in the renderer, after distinguishing clicks
// from drags. Other outside clicks still use the shared panel dismissal.
const ignoreMapDismiss = target => !!target.closest('.view-canvas');
export function ExplorerCountryDetail({ region, onClose, onFocus, isFocus }) {
  const atlas = useStore(s => s.atlas);
  if (atlas) return <AtlasCountryDetail region={region} onClose={onClose} onFocus={onFocus} isFocus={isFocus} ignoreDismiss={ignoreMapDismiss}><CountryFacts region={region} /></AtlasCountryDetail>;
  // Guides and World Bank figures are national, so a subdivision shows its
  // country's, under the country's own name.
  const country = parentCountry(region) || region;
  return <RegionPanel region={region} onClose={onClose} onFocus={onFocus} isFocus={isFocus} ignoreDismiss={ignoreMapDismiss} readOnly>
    {country !== region && <p className="dim small">{subdivisionLabel(region)}. The guide and figures below are for the whole country.</p>}
    <CountryFacts region={country} />
    <CountryIndicators regionKey={country.key} />
  </RegionPanel>;
}
