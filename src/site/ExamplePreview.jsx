import { useEffect, useMemo, useRef, useState } from 'react';
import MapView from '../MapView.jsx';
import { loadLand } from '../geo.js';
import { loadAtlasPreview } from '../atlas/frames.js';
import { buildAtlasColorModel } from '../atlas/colors.js';
import { DEFAULT_ATLAS_VIEW, formatAtlasYear } from '../atlas/model.js';
import { getMapPalette } from '../palette.js';
import { useStore } from '../store.js';
import { Tooltip } from '../ui.jsx';

const NONE = [], NO_DATA = {}, NO_KEYS = new Map(), noColor = () => null;

/**
 * A real, inert instance of the 2D map for the landing page. It reuses the
 * workspace's own MapView, frames and colours — a separate mock would drift from
 * the product it is advertising — but it never writes to the store, so
 * hovering it cannot alter the visitor's saved workspace.
 */
export default function ExamplePreview() {
  const [atlas, setAtlas] = useState(null);
  const [land, setLand] = useState(null);
  const [year, setYear] = useState(1279);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hover, setHover] = useState(null);
  const { theme, mapColors } = useStore((s) => s);
  const api = useRef(null);

  useEffect(() => {
    let dead = false;
    setFailed(false);
    Promise.all([loadAtlasPreview(), loadLand()]).then(
      ([nextAtlas, nextLand]) => { if (!dead) { setAtlas(nextAtlas); setLand(nextLand); } },
      () => { if (!dead) setFailed(true); }
    );
    return () => { dead = true; };
  }, [attempt]);

  const frame = useMemo(() => atlas?.frame(year), [atlas, year]);
  const regions = frame?.regions || NONE;
  const colorModel = useMemo(
    () => (frame ? buildAtlasColorModel(frame, DEFAULT_ATLAS_VIEW, theme, getMapPalette(theme, mapColors)) : null),
    [frame, theme, mapColors]
  );

  const noop = useMemo(() => () => {}, []);

  return (
    <div className="example-live">
      {atlas && <div className="example-years" role="group" aria-label="Year">
        {Object.keys(atlas.meta.years).map(Number).map((y) => (
          <button key={y} type="button" className={`btn ${y === year ? 'active' : ''}`} aria-pressed={y === year} onClick={() => { setHover(null); setYear(y); }}>{formatAtlasYear(y)}</button>
        ))}
      </div>}
      <MapView
        regions={regions}
        frame={frame}
        land={land}
        rivers={null}
        lakes={null}
        onSelect={noop}
        onHover={setHover}
        colorForRegion={colorModel?.color || noColor}
        apiRef={api}
      />
      {!regions.length && (
        <div className="example-loading">
          {failed ? (
            <div role="alert">
              <p>The example map could not be loaded.</p>
              <button className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </div>
          ) : (
            <div role="status">
              <span className="example-spinner" aria-hidden="true" />
              <p>Loading the live map…</p>
            </div>
          )}
        </div>
      )}
      <Tooltip hover={hover} regionsByKey={frame?.byKey || NO_KEYS} data={NO_DATA} year={year} />
    </div>
  );
}
