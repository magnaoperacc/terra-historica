import { useStore, set, setDetail, getState, DEFAULT_RPM } from '../../store.js';
import { exportedMap } from '../../exportedMap.js';
import { SearchSelect } from '../common/SearchSelect.jsx';

// --- explore panel ---------------------------------------------------------------

export function ExplorePanel({ projections, hasFocus, onDraw, drawing, children }) {
  const { view, projection, detail, layers, rotationsPerMinute, destination, atlas, viewOnly } = useStore((s) => s);
  // An exported map is view-only too, but it was made to be looked at in every
  // projection and with any layers; only its map colors stay as they were sent.
  const locked = viewOnly && !exportedMap;
  const nationalOnly = destination === 'explore' && !!atlas;
  return (
    <>
      {locked && <p className="callout">The projection, colors and layers were chosen by the person who shared this map. Make an editable copy to change them.</p>}
      {!viewOnly && destination !== 'history' && <div className="panel-section">
        <h3>Detail</h3>
        <div className="btn-group wide">
          <button className={`btn ${detail === 'countries' ? 'active' : ''}`}
            aria-pressed={detail === 'countries'} onClick={() => setDetail('countries')}>National</button>
          <button className={`btn ${detail === 'provinces' ? 'active' : ''}`}
            aria-pressed={detail === 'provinces'} disabled={nationalOnly} onClick={() => setDetail('provinces')}>Subnational</button>
        </div>
        <div className="dim small">
          {detail === 'countries' ? '251 countries.' : '4,596 states, provinces, and other first-level subdivisions.'}
          {nationalOnly && ' World Bank indicators are national. Clear the indicator map to show subdivisions.'}
        </div>
      </div>}

      {(!locked || view === 'globe') && <div className="panel-section">
        <h3>{view === 'map' ? '2D map' : '3D globe'}</h3>
        {view === 'map' && (
          <SearchSelect label="Projection" value={projection} onChange={(value) => set({ projection: value })}
            options={Object.entries(projections).map(([k, v]) => ({ value: k, label: v.label }))} />
        )}
        {view === 'globe' && (
          <div className="rotate-controls">
            {/* A rate, not a switch: "off" is simply zero, so one control says
                both whether the globe turns and how fast. */}
            <label className="control-label">Rotations per minute
              <input
                type="number" min={0} max={60} step={0.1}
                value={rotationsPerMinute}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  set({ rotationsPerMinute: Number.isFinite(n) ? Math.max(0, Math.min(60, n)) : 0 });
                }}
              />
            </label>
            <div className="dim small" aria-live="polite">
              {rotationsPerMinute > 0
                ? `One turn every ${(60 / rotationsPerMinute).toFixed(0)} seconds.`
                : 'Still. Set a rate above zero to turn the globe.'}
            </div>
            {rotationsPerMinute === 0 && (
              <button className="btn subtle" onClick={() => set({ rotationsPerMinute: DEFAULT_RPM })}>
                Start turning
              </button>
            )}
          </div>
        )}
      </div>}

      {/* Appearance. Support promises it is locked on a view-only link; turning
          the globe and focusing an area are ways of looking, so those stay. */}
      {!viewOnly && children}

      {/* Only the way in. Once there is a focus, the bar over the map owns
          changing, refitting, redrawing and clearing it. */}
      {!hasFocus && <div className="panel-section">
        <h3>Area of focus</h3>
        <div className="dim small">Highlight one area and dim everything around it. Select a region on the map, or draw a rectangle.</div>
        <div className="inline-actions focus-actions">
          <button className={`btn ${drawing ? 'active' : ''}`} onClick={onDraw}>{drawing ? `Drag on the ${view === 'globe' ? 'globe' : 'map'}…` : 'Draw an area'}</button>
        </div>
      </div>}

      {!locked && <div className="panel-section">
        <h3>Layers</h3>
        {/* One set of layers for both views. The globe has drawn a graticule
            since it had one to draw (see `GlobeView`'s graticule effect); the
            switch was simply never offered there, so the setting could only be
            reached by going to the 2D map and back. It persists with the rest
            of `layers`. */}
        {['rivers', 'lakes', 'graticule'].map((l) => (
          <label className="check" key={l}>
            <input type="checkbox" checked={!!layers[l]}
              onChange={(e) => set({ layers: { ...getState().layers, [l]: e.target.checked } })} />
            {l[0].toUpperCase() + l.slice(1)}
          </label>
        ))}
      </div>}
    </>
  );
}
