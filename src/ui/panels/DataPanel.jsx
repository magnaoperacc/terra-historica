import { useState } from 'react';



import { useStore, clearCurrentData } from '../../store.js';







// --- data import ---------------------------------------------------------------

/**
 * What is currently loaded, and how to unload it.
 *
 * Rows are derived from the data that actually exists rather than from a list
 * of past imports, so a share link or a restored project lists what it carries
 * even though nothing recorded where it came from. `sources` only supplies the
 * label. Deleting goes through the same state the importers write to, so the
 * map, the legend and the switcher all follow.
 */
export function LoadedData({ onDelete }) {
  const { data, timeline, sources, points, derived } = useStore((s) => s);
  const rows = [];
  if (derived.length) rows.push({ id: 'derived', label: 'Calculated data', detail: `${derived.length} calculations` });
  if (points.length) rows.push({ id: 'points', label: 'Point data', detail: `${points.length} points` });
  const regionCount = Object.keys(data || {}).length;
  if (regionCount) {
    const from = sources?.data;
    rows.push({
      id: 'data',
      label: from?.name ? `${from.name} loaded` : 'Data Loaded',
      detail: `${regionCount} ${regionCount === 1 ? 'region' : 'regions'}`
    });
  }
  for (const name of Object.keys(timeline.series || {})) {
    const from = sources?.series?.[name];
    rows.push({
      id: `series:${name}`,
      label: from?.name ? `${from.name} loaded` : 'Data Loaded',
      detail: `${name} · ${timeline.series[name].years.length} years`
    });
  }
  if (!rows.length) return null;

  return (
    <div className="panel-section">
      <h3>Loaded data</h3>
      <button className="btn" onClick={clearCurrentData}>Clear all current data</button>
      <p className="dim small">Removes this project’s values, colors, points, and time series. You can Undo.</p>
      <ul className="loaded-list">
        {rows.map((row) => (
          <li key={row.id} className="loaded-row">
            <span className="loaded-label">
              {row.label}
              <span className="dim small">{row.detail}</span>
            </span>
            <button
              className="icon-btn loaded-delete"
              onClick={() => onDelete(row.id)}
              title={`Remove ${row.label}`}
              aria-label={`Remove ${row.label}`}
            >✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DataPanel({
  draft, setDraft, onLoadJSON, onPickFile,
  onExample, exampleBusy, onDeleteLoaded, jsonError
}) {
  const [pasting, setPasting] = useState(false);
  const { sources } = useStore(s => s);
  const reports = [sources.data, ...Object.values(sources.series || {})].filter(source => source?.matching);


  return (
    <>
      <div className="panel-actions">
        <button className="btn primary" onClick={onPickFile}>Import CSV or JSON</button>
        <button className="btn" aria-expanded={pasting} onClick={() => setPasting((v) => !v)}>Paste data</button>
      </div>

      {pasting && (
        <div className="json-paste">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)}
            aria-label="CSV or JSON to load"
            aria-invalid={!!jsonError}
            placeholder={'{\n  "USA": { "fields": [{ "k": "GDP", "v": "$27.4T" }] }\n}'} />
          {/* Kept on screen when it fails: the point of pasting is to correct
              it, and clearing the box would throw away the thing being fixed. */}
          {jsonError && <div className="warning small" role="alert">{jsonError}</div>}
          <div className="panel-actions">
            <button className="btn primary" disabled={!draft.trim()}
              onClick={() => { if (onLoadJSON(draft)) setPasting(false); }}>Load</button>
            <button className="btn subtle" onClick={() => setPasting(false)}>Cancel</button>
          </div>
        </div>
      )}

      <LoadedData onDelete={onDeleteLoaded} />
      {!!reports.length && <section className="panel-section"><h3>Matching</h3>
        {reports.map((source, index) => <details key={index}><summary>{source.name || 'Pasted data'} · {source.matching.matched} matched · {source.matching.missed.length} unmatched</summary><p>{source.matching.years ? `${source.matching.years} observation years.` : 'Region fields matched against the current geography.'}</p><ul>{source.matching.missed.map((key, i) => <li key={i}>{key}</li>)}</ul></details>)}
      </section>}

      <div className="panel-section">
        <h3>CSV templates</h3>
        <div className="dim small">
          Every accepted region code, with empty columns to fill in.
        </div>
        <div className="example-grid">
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('countries', 'codes')}>National codes</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('provinces', 'codes')}>Subnational codes</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('countries', 'timeline')}>National · by year</button>
          <button className="btn" disabled={exampleBusy} onClick={() => onExample('provinces', 'timeline')}>Subnational · by year</button>
        </div>
        {exampleBusy && <div className="dim small">Building the file…</div>}
      </div>
    </>
  );
}
